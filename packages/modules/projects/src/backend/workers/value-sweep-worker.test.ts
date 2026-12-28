import { describe, expect, it, vi } from 'vitest';
import {
  VALUE_SWEEP_EVERY_MS,
  VALUE_SWEEP_QUEUE,
  VALUE_SWEEP_SCHEDULER_ID,
  startValueSweep,
} from './value-sweep-worker.js';

/**
 * BullMQ, stood in for, as in `order-join-worker.test.ts`: what is held here is
 * what this module hands it — the queue, the schedule, the one-at-a-time
 * consumer (`specs/223-project-value-and-parties/` research R-4). Without the
 * consumer or the schedule no value would ever be computed, and the integration
 * tests, which drive the composed tick by hand, would not see it.
 */
const bull = vi.hoisted(() => ({
  queues: [] as Array<{ name: string; upsertJobScheduler: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }>,
  workers: [] as Array<{ name: string; processor: () => Promise<unknown>; options: Record<string, unknown> }>,
}));
vi.mock('bullmq', () => ({
  Queue: class {
    readonly upsertJobScheduler = vi.fn(async () => undefined);
    readonly close = vi.fn(async () => undefined);
    constructor(readonly name: string) {
      bull.queues.push(this);
    }
  },
  Worker: class {
    constructor(
      readonly name: string,
      readonly processor: () => Promise<unknown>,
      readonly options: Record<string, unknown>,
    ) {
      bull.workers.push(this);
    }
  },
}));

const log = { info: vi.fn(), error: vi.fn() };

describe('projects value-sweep worker', () => {
  it.each([
    ['the process runs none', { processRunsWorkers: false, moduleQueueRedis: {} as never }],
    ['the composition offers no connection', { processRunsWorkers: true, moduleQueueRedis: undefined }],
  ])('builds no consumer and installs no schedule where %s', async (_where, host) => {
    bull.queues.length = 0;
    bull.workers.length = 0;
    const attach = vi.fn();
    const onClose = vi.fn();
    const started = await startValueSweep({
      values: { hasWork: async () => true, pass: vi.fn() },
      automaticValues: async () => true,
      isPresent: () => true,
      log,
      attach,
      onClose,
      ...host,
    });
    expect(started).toBe(false);
    expect(attach).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect([bull.queues, bull.workers]).toEqual([[], []]);
  });

  it('where the process consumes queues: one consumer, one tick at a time, a pass per due tick, and the 20-second schedule', async () => {
    bull.queues.length = 0;
    bull.workers.length = 0;
    const attach = vi.fn();
    const closers: Array<() => Promise<void>> = [];
    const pass = vi.fn(async () => ({ batches: 1, stored: 0, skipped: 0, putOff: 0 }));
    const redis = {} as never;

    const started = await startValueSweep({
      values: { hasWork: async () => true, pass },
      automaticValues: async () => true,
      isPresent: () => true,
      log,
      processRunsWorkers: true,
      moduleQueueRedis: redis,
      attach,
      onClose: (close) => closers.push(close),
    });

    expect(started).toBe(true);
    expect(bull.queues.map((queue) => queue.name)).toEqual([VALUE_SWEEP_QUEUE]);
    expect(bull.workers.map((worker) => worker.name)).toEqual([VALUE_SWEEP_QUEUE]);
    expect(VALUE_SWEEP_QUEUE).not.toContain(':');
    // Through the platform's worker seam, which stops it with the module.
    expect(attach).toHaveBeenCalledTimes(1);
    expect(attach).toHaveBeenCalledWith(bull.workers[0]);
    expect(bull.workers[0]?.options).toMatchObject({ connection: redis, concurrency: 1 });
    expect(bull.queues[0]?.upsertJobScheduler).toHaveBeenCalledTimes(1);
    expect(bull.queues[0]?.upsertJobScheduler).toHaveBeenCalledWith(
      VALUE_SWEEP_SCHEDULER_ID,
      { every: VALUE_SWEEP_EVERY_MS },
      { name: 'sweep', data: {} },
    );
    expect(VALUE_SWEEP_EVERY_MS).toBe(20_000);
    // What BullMQ invokes is the job: a due tick runs one pass.
    await bull.workers[0]?.processor();
    expect(pass).toHaveBeenCalledTimes(1);
    expect(closers).toHaveLength(1);
    await closers[0]?.();
    expect(bull.queues[0]?.close).toHaveBeenCalledTimes(1);
  });
});
