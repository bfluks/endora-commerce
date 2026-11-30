import { describe, expect, it } from 'vitest';
import type { EntityManager } from '@mikro-orm/postgresql';
import type { Command, CommandContext } from '@endora-commerce/platform/commands';
import { withProductStatusHookData } from './product-status-hook-data.js';

/**
 * Spec 193 T049 after merging `specs/193-admin-form-extensions/` — `product.update` and the two
 * scoped writes are hooked by both specs, and an action has one `hookData`. The wrapper keeps the
 * Command's own data and adds `products` beside it.
 */
const P = '00000000-0000-4000-8000-000000000001';

function fakeEm(): EntityManager {
  const execute = async (sql: string) =>
    sql.includes('from "products"') ? [{ id: P, status: 'active', archived: false, deleted: false }] : [];
  return { execute, flush: async () => undefined } as unknown as EntityManager;
}

function command(hookData?: Command<string>['hookData']): Command<string> {
  return {
    action: 'product.update',
    objectType: 'product',
    objectId: P,
    run: async () => ({ result: 'ok', before: null, after: null }),
    ...(hookData ? { hookData } : {}),
  };
}

async function runAndHookData(cmd: Command<string>): Promise<unknown> {
  const wrapped = withProductStatusHookData(cmd, [P]);
  const outcome = await wrapped.run({ em: fakeEm() } as unknown as CommandContext);
  return wrapped.hookData!(outcome.result);
}

describe('withProductStatusHookData', () => {
  it('supplies the status changes alone for a Command without hook data', async () => {
    expect(await runAndHookData(command())).toEqual({
      products: [
        {
          productId: P,
          before: { status: 'active', archived: false, deleted: false },
          after: { status: 'active', archived: false, deleted: false },
          channelStatuses: [],
        },
      ],
    });
  });

  it("keeps the Command's own hook data, with products beside its keys", async () => {
    const data = (await runAndHookData(command((result) => ({ productId: P, changedFields: ['name'], result })))) as Record<string, unknown>;
    expect(data).toMatchObject({ productId: P, changedFields: ['name'], result: 'ok' });
    expect(data.products).toHaveLength(1);
  });
});
