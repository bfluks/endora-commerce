import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchIndexProductsSyncedEvent } from '@endora-commerce/contracts';
import type { PlatformLogger } from '@endora-commerce/platform/kernel';
import {
  createRedisSearchIndexSyncStore,
  runSearchIndexSyncPass,
  type SearchIndexSyncPassDeps,
  type SearchIndexSyncStore,
} from '../../../../packages/modules/search/src/backend/services/search-index-sync.js';
import { SearchIndexTaskFailed } from '../../../../packages/modules/search/src/backend/services/search-indexer.js';

/**
 * Spec 193, research R-22 (review checkpoint 4, QA's probe kept as a test) — the drain pass
 * against the **real** Redis store. `search-index-sync.test.ts` drives the pass over an in-memory
 * mirror of the store; this proves the mirror's claims hold for the Lua scripts and `ZADD … LT`
 * themselves: a re-mark while in flight, a crashed pass's in-flight ids and stale lease, a poison
 * product quarantined, an engine fault's put-back and back-off, a put-back that keeps the older
 * score beside a newer re-mark, and two drainers racing for one set.
 *
 * Redis only — no Postgres, no Meilisearch: `sync` is a stand-in. The keys are namespaced per run
 * and deleted after each case.
 */

const ID = (): string => randomUUID();

describe('search index sync — the pass against the real Redis store [Redis]', () => {
  let redis: Redis;
  let store: SearchIndexSyncStore;
  const prefix = `search:index_sync:test:${randomUUID().slice(0, 8)}:pass:`;
  const events: SearchIndexProductsSyncedEvent[] = [];
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as PlatformLogger;

  const deps = (
    sync: SearchIndexSyncPassDeps['sync'],
    extra: Partial<SearchIndexSyncPassDeps> = {},
  ): SearchIndexSyncPassDeps => ({
    store,
    sync,
    emit: (event) => void events.push(event),
    log,
    enterScope: (_reason, run) => run(),
    heartbeat: () => () => undefined,
    ...extra,
  });

  const clean = async (): Promise<void> => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length > 0) await redis.del(keys);
    events.length = 0;
  };

  beforeAll(() => {
    redis = new Redis(process.env['REDIS_URL'] ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
    store = createRedisSearchIndexSyncStore(redis, { keyPrefix: prefix });
  });
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    redis.disconnect();
  });

  it('a re-mark while in flight survives the complete and is written by the next batch; no channel is announced early', async () => {
    const [a, b] = [ID(), ID()];
    await store.mark([a, b], 1_000, 'ch1');
    const seen: string[][] = [];
    let first = true;
    const result = await runSearchIndexSyncPass(
      deps(async (ids) => {
        seen.push([...ids]);
        if (first) {
          first = false;
          await store.mark([a], 2_000, 'ch2');
        }
      }),
    );
    expect(result.pending).toBe(0);
    expect(events).toHaveLength(1);
    expect([...events[0]!.channelIds].sort()).toEqual(['ch1', 'ch2']);
    expect(seen.map((batch) => [...batch].sort())).toEqual([[a, b].sort(), [a]]);
  });

  it('a crashed pass: its in-flight ids and its stale lease are recovered by the next holder', async () => {
    const [x, y] = [ID(), ID()];
    await store.mark([x, y], 1_000, 'chX');
    await store.acquireLease('dead', 150);
    await store.claim(10); // the pass died here
    expect(await store.backlog()).toEqual({ pending: 0, inflight: 2 });
    expect((await runSearchIndexSyncPass(deps(async () => undefined))).status).toBe('leased_elsewhere');
    await new Promise((resolve) => setTimeout(resolve, 250));
    const synced: string[][] = [];
    const result = await runSearchIndexSyncPass(deps(async (ids) => void synced.push([...ids])));
    expect(synced.flat().sort()).toEqual([x, y].sort());
    expect(result.pending).toBe(0);
    expect(events.map((e) => e.channelIds)).toEqual([['chX']]);
  });

  it('a refused document: only that product is quarantined, the others complete, nothing is left in flight', async () => {
    const good = [ID(), ID(), ID(), ID()];
    const bad = ID();
    await store.mark([good[0]!, good[1]!, bad, good[2]!, good[3]!], 1_000);
    const written: string[] = [];
    const result = await runSearchIndexSyncPass(
      deps(async (ids) => {
        if (ids.includes(bad)) {
          throw new SearchIndexTaskFailed({
            taskUid: 1,
            what: 'addDocuments',
            status: 'failed',
            meilisearchError: { type: 'invalid_request', code: 'invalid_document_fields', message: 'm', link: 'l' },
            indexUid: 'idx',
          });
        }
        written.push(...ids);
      }),
    );
    expect(written.sort()).toEqual([...good].sort());
    expect(result.poisoned).toBe(1);
    expect(await store.backlog()).toEqual({ pending: 0, inflight: 0 });
    expect(await redis.zrange(`${prefix}poison`, 0, -1)).toEqual([bad]);
  });

  it('an engine fault: every id back with its oldest score, the back-off doubles, nothing bisected', async () => {
    const [e1, e2] = [ID(), ID()];
    await store.mark([e1, e2], 1_000);
    const calls: string[][] = [];
    const sync = async (ids: readonly string[]): Promise<never> => {
      calls.push([...ids]);
      throw new Error('boom');
    };
    const t = 5_000_000;
    const result = await runSearchIndexSyncPass(deps(sync, { now: () => t }));
    expect(calls.map((batch) => [...batch].sort())).toEqual([[e1, e2].sort()]);
    expect(await store.backlog()).toEqual({ pending: 2, inflight: 0 });
    expect(await store.oldestPendingAt()).toBe(1_000);
    expect(await store.retryState()).toMatchObject({ attempt: 1, notBefore: t + 2_000, headFailures: 1 });
    expect((await runSearchIndexSyncPass(deps(sync, { now: () => t + 1 }))).status).toBe('backoff');
    await runSearchIndexSyncPass(deps(sync, { now: () => t + 2_001 }));
    expect((await store.retryState())!.attempt).toBe(2);
    expect(result.status).toBe('ran');
    expect(await redis.zcard(`${prefix}poison`)).toBe(0);
  });

  it('a put-back keeps the older score although the product was re-marked, later, while in flight', async () => {
    const [p, q] = [ID(), ID()];
    await store.mark([p, q], 1_000);
    const result = await runSearchIndexSyncPass(
      deps(async () => {
        // A write commits during the batch: the product is re-marked with a newer time …
        await store.mark([p], 9_000);
        // … and the batch fails on the engine.
        throw new Error('engine down');
      }),
    );
    expect(result).toMatchObject({ status: 'ran', drained: 0, pending: 2 });
    // `ZADD … LT`: the first-mark time survives, so the lag the pending set shows is the true one.
    expect(await redis.zrange(`${prefix}pending`, 0, -1, 'WITHSCORES')).toEqual(
      [p, q].sort().flatMap((id) => [id, '1000']),
    );
    expect(await store.backlog()).toEqual({ pending: 2, inflight: 0 });
  });

  it('two drainers racing for one set: one drains, the other stands aside, every id is written exactly once', async () => {
    const ids = Array.from({ length: 1_200 }, ID);
    await store.mark(ids, 1_000);
    const writes = new Map<string, number>();
    const sync = async (batch: readonly string[]): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      for (const id of batch) writes.set(id, (writes.get(id) ?? 0) + 1);
    };
    const [one, two] = await Promise.all([runSearchIndexSyncPass(deps(sync)), runSearchIndexSyncPass(deps(sync))]);
    expect([one.status, two.status].sort()).toEqual(['leased_elsewhere', 'ran']);
    expect(writes.size).toBe(ids.length);
    expect([...writes.values()].every((n) => n === 1)).toBe(true);
    expect(await store.backlog()).toEqual({ pending: 0, inflight: 0 });
    expect(await redis.get(`${prefix}lease`)).toBeNull();
  });
});
