import { DelayedError, Queue, Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { EntityManager } from '@mikro-orm/postgresql';
import { enterSystemScope, type PlatformLogger } from '@endora-commerce/platform/kernel';
import type { WebsiteRuleJobs } from '../services/website-rule.service.js';

/**
 * The website-rule queue (research R-11; Principle X).
 *
 * - `preview` / `apply` — one job per preview id (deduplicated by id): evaluate a preview, write
 *   a confirmed snapshot. The apply job deletes each batch's rows with its batch, so a retry
 *   continues where it stopped.
 * - `evaluate` — the steady state: marked products on every governed channel. Debounced by a
 *   fixed job id and a 30 s delay, and also polled every 30 s, so a lost request costs at most one
 *   period (R-11).
 * - `reconcile` — every governed channel against every product, hourly and at each window
 *   boundary of a designated book; it also finishes unapplied snapshots and sweeps expired
 *   previews.
 *
 * Attached with `ctx.worker`, so it stops with the module (Principle XVII): while off, jobs wait
 * and memberships stay as last computed (FR-073). Built only where the host consumes queues.
 *
 * `apply`, `evaluate` and `reconcile` write memberships from a diff computed outside the write
 * transaction, so two of them at once — in two worker processes — could land an older diff after a
 * newer one. They run one at a time across processes, under {@link WebsiteRulePassLock}. A pass
 * that finds the lock held does not wait: an `evaluate` is skipped (the 30 s poll runs it again),
 * an `apply` or a `reconcile` is put back on the queue for {@link WR_BUSY_RETRY_MS}, so a one-off
 * job (a confirmed snapshot, a window boundary) is not lost to a busy tick.
 */

export const WEBSITE_RULE_QUEUE = 'product_visibility_rules.website_rule';
export const WR_PREVIEW_JOB = 'preview';
export const WR_APPLY_JOB = 'apply';
export const WR_EVALUATE_JOB = 'evaluate';
export const WR_RECONCILE_JOB = 'reconcile';
export const WR_EVALUATE_DEBOUNCE_MS = 30_000;
export const WR_RECONCILE_PATTERN = '41 * * * *';
/** How long an `apply` or `reconcile` that found the pass lock held waits before it is tried again. */
export const WR_BUSY_RETRY_MS = 15_000;
/** The advisory-lock key the passes share (`pg_try_advisory_xact_lock(hashtextextended(key, 0))`). */
export const WEBSITE_RULE_PASS_LOCK_KEY = 'product_visibility_rules.website_rule:pass';
/** Bumped by every process that sees the module's presence change (see {@link recordPresenceTransitions}). */
const PRESENCE_EPOCH_KEY = 'product_visibility_rules.website_rule:presence-epoch';
/** The presence epoch the last reconcile-after-a-change ran at. */
const RECONCILED_EPOCH_KEY = 'product_visibility_rules.website_rule:reconciled-epoch';

const SCOPE_REASON = 'product_visibility_rules: website rule';

export interface WebsiteRuleWork {
  runPreview(previewId: string): Promise<void>;
  applyPreview(previewId: string): Promise<{ applied: number }>;
  evaluateMarked(): Promise<{ evaluated: number; changed: number }>;
  reconcileAll(): Promise<{ changed: number }>;
}

/**
 * Whether the module's presence changed since the last reconcile, across processes (R-15). While
 * off, the catalogue-event subscriber is silent in every process that sees it off, so changes made
 * meanwhile were never marked; each such process bumps the epoch, and the next evaluation poll
 * reconciles. A worker that merely stalled sees no new epoch.
 */
export interface PresenceEpochs {
  /** The current epoch; `'0'` before any process recorded a change. */
  presenceEpoch(): Promise<string>;
  /** The epoch the last reconcile after a change ran at; `null` = never (or no store). */
  reconciledEpoch(): Promise<string | null>;
  markReconciled(epoch: string): Promise<void>;
  bumpPresenceEpoch(): Promise<void>;
}

/** Presence epochs in Redis; without a connection there is no record, so every poll reconciles. */
export function createPresenceEpochs(redis: Redis | undefined): PresenceEpochs {
  return {
    async presenceEpoch() {
      return (await redis?.get(PRESENCE_EPOCH_KEY)) ?? '0';
    },
    async reconciledEpoch() {
      return (await redis?.get(RECONCILED_EPOCH_KEY)) ?? null;
    },
    async markReconciled(epoch) {
      await redis?.set(RECONCILED_EPOCH_KEY, epoch);
    },
    async bumpPresenceEpoch() {
      await redis?.incr(PRESENCE_EPOCH_KEY);
    },
  };
}

/**
 * One website-rule pass at a time across processes. `exclusive` runs `work` while this process holds
 * the lock and answers `{ ran: false }` without running it when another process holds it.
 */
export interface WebsiteRulePassLock {
  exclusive<T>(work: () => Promise<T>): Promise<{ readonly ran: true; readonly value: T } | { readonly ran: false }>;
}

/**
 * The pass lock as a Postgres transaction-scoped advisory lock, taken with `pg_try_advisory_xact_lock`
 * on a transaction of its own that holds nothing else: the pass's writes run on their own
 * transactions, batched as before, and the lock goes with the holding transaction — at its end, or
 * with its connection if the process dies mid-pass. The holding transaction reads no rows after the
 * lock, so while idle it keeps no snapshot back from vacuum.
 */
export function createWebsiteRulePassLock(emFactory: () => EntityManager, log: PlatformLogger): WebsiteRulePassLock {
  return {
    async exclusive<T>(work: () => Promise<T>) {
      const holder = emFactory().fork();
      await holder.begin();
      let outcome: { readonly ran: true; readonly value: T } | { readonly ran: false } | undefined;
      try {
        const [row] = await holder.execute<Array<{ locked: boolean }>>(
          'select pg_try_advisory_xact_lock(hashtextextended(?, 0)) as "locked"',
          [WEBSITE_RULE_PASS_LOCK_KEY],
        );
        outcome = row?.locked === true ? { ran: true, value: await work() } : { ran: false };
      } finally {
        try {
          await holder.rollback();
        } catch (err) {
          // The lock is released with the connection either way; the pass's own outcome stands.
          log.warn({ err }, 'product_visibility_rules: could not end the website rule pass lock transaction');
        }
      }
      return outcome;
    },
  };
}

export interface WebsiteRuleProducer extends WebsiteRuleJobs {
  close(): Promise<void>;
}

/**
 * Record, in this process, every change of the module's presence by bumping the shared epoch. A
 * gated subscriber drops work only in a process whose installed presence says absent, and this
 * listener sees every install into that same state, so a process that never installed "absent"
 * dropped nothing. Both directions bump: a process that comes back on after the worker already
 * reconciled may have dropped marks until then. A process that starts while the module is off
 * bumps at once. A failed bump stays owed and is retried on the next install (installs are
 * level-triggered). Answers the unsubscribe.
 */
export function recordPresenceTransitions(input: {
  readonly isPresent: () => boolean;
  readonly onPresenceInstalled: (listener: () => void) => () => void;
  readonly bump: () => Promise<void>;
  readonly log: PlatformLogger;
}): () => void {
  let last = input.isPresent();
  let owed = last ? 0 : 1;
  let writing = false;
  const flush = (): void => {
    if (owed === 0 || writing) return;
    const paying = owed;
    writing = true;
    input.bump().then(
      () => {
        owed -= paying;
        writing = false;
        flush();
      },
      (err: unknown) => {
        writing = false;
        input.log.warn({ err }, 'product_visibility_rules: could not record a presence change; retried on the next presence install');
      },
    );
  };
  const unsubscribe = input.onPresenceInstalled(() => {
    const present = input.isPresent();
    if (present !== last) owed += 1;
    last = present;
    flush();
  });
  flush();
  return unsubscribe;
}

function queueOf(redis: Redis): Queue {
  return new Queue(WEBSITE_RULE_QUEUE, {
    connection: redis,
    // Fixed job ids (`evaluate`, one per preview) must be free again once a job is done or failed,
    // or a failed one would swallow every later request under the same id.
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true, attempts: 5, backoff: { type: 'exponential', delay: 5_000 } },
  });
}

/** Without a queue connection (a bare harness) nothing is enqueued; the hourly reconcile catches up. */
export function createWebsiteRuleProducer(redis: Redis | undefined): WebsiteRuleProducer {
  let queue: Queue | undefined;
  const q = (): Queue | undefined => (redis === undefined ? undefined : (queue ??= queueOf(redis)));
  return {
    async enqueuePreview(previewId) {
      await q()?.add(WR_PREVIEW_JOB, { previewId }, { jobId: `${WR_PREVIEW_JOB}-${previewId}` });
    },
    async enqueueApply(previewId) {
      await q()?.add(WR_APPLY_JOB, { previewId }, { jobId: `${WR_APPLY_JOB}-${previewId}` });
    },
    async enqueueEvaluate() {
      await q()?.add(WR_EVALUATE_JOB, {}, { jobId: WR_EVALUATE_JOB, delay: WR_EVALUATE_DEBOUNCE_MS });
    },
    async enqueueReconcileAt(at, key) {
      const delay = Math.max(0, at.getTime() - Date.now());
      await q()?.add(WR_RECONCILE_JOB, {}, { jobId: `window-${key.replace(/[^A-Za-z0-9_.-]/g, '_')}`, delay });
    },
    async close() {
      await queue?.close();
      queue = undefined;
    },
  };
}

/**
 * What one job did: `ran`; `skipped`, an `evaluate` that found the pass lock held (the next poll
 * runs it); `deferred`, an `apply` or `reconcile` that found it held and is to be tried again.
 */
export type WebsiteRuleJobOutcome = 'ran' | 'skipped' | 'deferred';

/** What one job does, by its name — exported for the tests, which run it without a queue. */
export async function runWebsiteRuleJob(
  name: string,
  data: { previewId?: string },
  work: WebsiteRuleWork,
  log: PlatformLogger,
  epochs: PresenceEpochs,
  lock: WebsiteRulePassLock,
): Promise<WebsiteRuleJobOutcome> {
  return enterSystemScope(SCOPE_REASON, async (): Promise<WebsiteRuleJobOutcome> => {
    if (name === WR_PREVIEW_JOB && data.previewId) {
      // A preview writes its own preview rows only, never a membership: no pass lock.
      await work.runPreview(data.previewId);
      return 'ran';
    }
    if (name === WR_APPLY_JOB && data.previewId) {
      const previewId = data.previewId;
      const pass = await lock.exclusive(() => work.applyPreview(previewId));
      if (!pass.ran) {
        log.info({ job: name, previewId, retryInMs: WR_BUSY_RETRY_MS }, 'product_visibility_rules: another website rule pass is running; the snapshot apply waits for it');
        return 'deferred';
      }
      log.info({ previewId, applied: pass.value.applied }, 'product_visibility_rules: website rule snapshot applied');
      return 'ran';
    }
    if (name === WR_EVALUATE_JOB) {
      const pass = await lock.exclusive(async () => {
        // Read before the reconcile and stored after it: a change recorded meanwhile moves the
        // epoch past the stored one, and a failed reconcile stores nothing, so the next poll retries.
        const epoch = await epochs.presenceEpoch();
        if ((await epochs.reconciledEpoch()) !== epoch) {
          const reconciled = await work.reconcileAll();
          await epochs.markReconciled(epoch);
          log.info({ presenceEpoch: epoch, ...reconciled }, 'product_visibility_rules: website rule reconciled after the module was switched off or on');
        }
        const result = await work.evaluateMarked();
        if (result.changed > 0) log.info(result, 'product_visibility_rules: website rule re-evaluated marked products');
      });
      if (!pass.ran) {
        log.info({ job: name }, 'product_visibility_rules: another website rule pass is running; this evaluation is skipped until the next poll');
        return 'skipped';
      }
      return 'ran';
    }
    if (name === WR_RECONCILE_JOB) {
      const pass = await lock.exclusive(() => work.reconcileAll());
      if (!pass.ran) {
        log.info({ job: name, retryInMs: WR_BUSY_RETRY_MS }, 'product_visibility_rules: another website rule pass is running; the reconcile waits for it');
        return 'deferred';
      }
      if (pass.value.changed > 0) log.info(pass.value, 'product_visibility_rules: website rule reconcile changed memberships');
      return 'ran';
    }
    return 'ran';
  });
}

/**
 * The queue's processor around {@link runWebsiteRuleJob}: a `deferred` job is moved back to the
 * delayed set for {@link WR_BUSY_RETRY_MS} — the same job, no attempt spent and no failure reported
 * (BullMQ's `DelayedError`). Exported for the tests, which drive it with a stand-in job.
 */
export function websiteRuleProcessor(
  run: (name: string, data: { previewId?: string }) => Promise<WebsiteRuleJobOutcome>,
  now: () => number = Date.now,
): (job: Pick<Job<{ previewId?: string }>, 'name' | 'data' | 'moveToDelayed'>, token?: string) => Promise<void> {
  return async (job, token) => {
    const outcome = await run(job.name, job.data ?? {});
    if (outcome === 'deferred') {
      await job.moveToDelayed(now() + WR_BUSY_RETRY_MS, token);
      throw new DelayedError();
    }
  };
}

export async function startWebsiteRuleWorker(input: {
  readonly processRunsWorkers: boolean;
  readonly moduleQueueRedis: Redis | undefined;
  readonly work: WebsiteRuleWork;
  readonly epochs: PresenceEpochs;
  readonly lock: WebsiteRulePassLock;
  readonly log: PlatformLogger;
  readonly attach: (worker: Worker) => void;
  readonly onClose: (close: () => Promise<void>) => void;
}): Promise<boolean> {
  if (!input.processRunsWorkers || input.moduleQueueRedis === undefined) return false;
  // The processor is an inline callback, not the call that builds it: `check:entry-scope` reads
  // only a function or a bound identifier as the callback, and finds the system scope one hop
  // down, in `runWebsiteRuleJob`.
  const worker = new Worker(
    WEBSITE_RULE_QUEUE,
    (job: Job<{ previewId?: string }>, token?: string) =>
      websiteRuleProcessor((name, data) => runWebsiteRuleJob(name, data, input.work, input.log, input.epochs, input.lock))(job, token),
    { connection: input.moduleQueueRedis, concurrency: 1 },
  );
  worker.on('failed', (job, err) => {
    input.log.error(
      { err, job: job?.name, jobId: job?.id, attemptsMade: job?.attemptsMade },
      'product_visibility_rules: website rule job failed; the hourly reconcile catches up',
    );
  });
  input.attach(worker);
  const schedules = queueOf(input.moduleQueueRedis);
  input.onClose(() => schedules.close());
  await schedules.upsertJobScheduler('evaluate-poll', { every: WR_EVALUATE_DEBOUNCE_MS }, { name: WR_EVALUATE_JOB, data: {} });
  await schedules.upsertJobScheduler('hourly-reconcile', { pattern: WR_RECONCILE_PATTERN }, { name: WR_RECONCILE_JOB, data: {} });
  return true;
}
