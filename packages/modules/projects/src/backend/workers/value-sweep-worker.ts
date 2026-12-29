import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { enterSystemScope, rethrowIfModuleDisabled, type PlatformLogger } from '@endora-commerce/platform/kernel';
import type { ProjectValueService } from '../services/project-value-service.js';

/**
 * The clock of the value sweep (`specs/223-project-value-and-parties/` research
 * R-4, contracts/ports-and-events.md §4; Constitution X). The order-join worker
 * is the model (`order-join-worker.ts`).
 *
 * **BullMQ is the clock and nothing more.** One Job Scheduler fires every 20
 * seconds and its job carries no data: what is due is a counter on each
 * Project, so a flushed or unanswering Redis loses ticks and never a change.
 * One pass at a time per process (`concurrency: 1`); two processes ticking at
 * once do some work twice and cannot store a worse figure (research R-2).
 */

export const VALUE_SWEEP_QUEUE = 'projects-value-sweep';
export const VALUE_SWEEP_SCHEDULER_ID = 'projects-value-sweep';
/** Every twenty seconds: the list follows a change within about that plus the batch. */
export const VALUE_SWEEP_EVERY_MS = 20_000;

export type ValueSweepJobData = Record<string, never>;

export const VALUE_SWEEP_SCOPE_REASON = 'projects: compute the values of projects from their linked records';

export interface ValueSweepJobDeps {
  readonly values: Pick<ProjectValueService, 'hasWork' | 'pass'>;
  /** Whether this module is present — the platform's one answer, on both axes. */
  readonly isPresent: () => boolean;
  /** Whether automatic values are on: nothing is computed while they are off. */
  readonly automaticValues: () => Promise<boolean>;
  readonly log: Pick<PlatformLogger, 'info' | 'error'>;
  /** The clock; a test moves it. */
  readonly now?: () => Date;
}

/**
 * One tick. **Presence first**: a module that is off asks its tables nothing.
 * Then the setting — announced changes are counted while it is off, and taken
 * by the first tick after it is on. Then the probe, outside any scope: an idle
 * tick opens no system scope; a probe that cannot answer counts as yes. A
 * failed pass is logged with its full error and not re-thrown: the next tick
 * is the retry.
 */
export async function runValueSweepJob(deps: ValueSweepJobDeps): Promise<void> {
  if (!deps.isPresent()) return;
  try {
    if (!(await deps.automaticValues())) return;
  } catch (error) {
    rethrowIfModuleDisabled(error);
    deps.log.error({ err: error }, 'projects: the setting of automatic values could not be read; the next tick retries');
    return;
  }
  const now = deps.now?.() ?? new Date();
  let hasWork = true;
  try {
    hasWork = await deps.values.hasWork(now);
  } catch (error) {
    rethrowIfModuleDisabled(error);
  }
  if (!hasWork) return;
  const started = Date.now();
  try {
    // No request behind a tick, and the pass is platform-wide by design.
    const summary = await enterSystemScope(VALUE_SWEEP_SCOPE_REASON, () => deps.values.pass(now));
    deps.log.info({ ...summary, durationMs: Date.now() - started }, 'projects: a value sweep ran');
  } catch (error) {
    rethrowIfModuleDisabled(error);
    deps.log.error({ err: error }, 'projects: a value sweep failed; the next tick retries');
  }
}

export function createValueSweepQueue(redis: Redis): Queue<ValueSweepJobData> {
  return new Queue<ValueSweepJobData>(VALUE_SWEEP_QUEUE, {
    connection: redis,
    // A tick is worth nothing once it has run.
    defaultJobOptions: { removeOnComplete: { count: 20 }, removeOnFail: { count: 100 } },
  });
}

/** Install the module-wide schedule. Idempotent by scheduler id. */
export async function ensureValueSweepSchedule(
  queue: Pick<Queue<ValueSweepJobData>, 'upsertJobScheduler'>,
): Promise<void> {
  await queue.upsertJobScheduler(VALUE_SWEEP_SCHEDULER_ID, { every: VALUE_SWEEP_EVERY_MS }, { name: 'sweep', data: {} });
}

/**
 * Build and start the consumer where the host says this process runs one and
 * offers a connection. `attach` is `ctx.worker`, which stops it with the
 * module; `onClose` closes the queue. Answers whether a consumer was started.
 */
export async function startValueSweep(
  input: ValueSweepJobDeps & {
    readonly processRunsWorkers: boolean;
    readonly moduleQueueRedis: Redis | undefined;
    readonly attach: (worker: Worker<ValueSweepJobData>) => void;
    readonly onClose: (close: () => Promise<void>) => void;
  },
): Promise<boolean> {
  const { processRunsWorkers, moduleQueueRedis } = input;
  if (!processRunsWorkers || moduleQueueRedis === undefined) return false;
  const queue = createValueSweepQueue(moduleQueueRedis);
  input.onClose(async () => {
    await queue.close();
  });
  input.attach(
    new Worker<ValueSweepJobData>(VALUE_SWEEP_QUEUE, () => runValueSweepJob(input), {
      connection: moduleQueueRedis,
      concurrency: 1,
    }),
  );
  await ensureValueSweepSchedule(queue);
  return true;
}
