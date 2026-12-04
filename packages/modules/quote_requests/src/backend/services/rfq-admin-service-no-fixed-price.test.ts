import { describe, expect, it, vi } from 'vitest';
import { QuoteRequest } from '../entities/quote-request.entity.js';
import { RfqAdminService } from './rfq-admin-service.js';

/**
 * `specs/193-product-visibility-rules/` T085b (FR-043, M7, OQ-12, SC-003) — every admin answer of
 * the full quote runs its lines through the visibility shell for the requesting administrator: a
 * line the shell marks gains `noFixedPrice: true`, the others are left as they are, and an answer
 * with nothing marked is the serializer's own object, untouched. Measured against the database in
 * `backend/test/contract/catalog/no-fixed-price-field.contract.test.ts`.
 */

const ADMIN_ID = '00000000-0000-4000-8000-0000000001b1';
const ADMIN = { adminUserId: ADMIN_ID, roleLabel: 'Sales' } as never;
const QUOTE_ID = '00000000-0000-4000-8000-0000000001b2';
const P1 = '00000000-0000-4000-8000-0000000001c1';
const P2 = '00000000-0000-4000-8000-0000000001c2';
const V2 = '00000000-0000-4000-8000-0000000001d2';

function service(marked: readonly boolean[]) {
  const quote = Object.assign(new QuoteRequest(), { id: QUOTE_ID, sharedWithCustomer: false });
  const dto = {
    id: QUOTE_ID,
    items: [
      { id: 'l1', productId: P1, variantId: null, agreedUnitPrice: null },
      { id: 'l2', productId: P2, variantId: V2, agreedUnitPrice: 12 },
    ],
  };
  const noFixedPriceLines = vi.fn(async () => marked);
  const svc = new RfqAdminService({
    emFactory: () => ({}),
    commandBus: { run: vi.fn(async () => quote) },
    rfqService: { serializeFull: vi.fn(async () => dto) },
    productVisibility: { assertLinesInCategory: vi.fn(), noFixedPriceLines },
  } as never);
  return { svc, dto, noFixedPriceLines };
}

describe('RfqAdminService — the no-fixed-price marker on an admin quote line (spec 193 T085b)', () => {
  it('marks only the lines the shell marks, whatever their agreed price, for the requesting administrator', async () => {
    const { svc, noFixedPriceLines } = service([false, true]);
    const answer = await svc.cancel(ADMIN, QUOTE_ID, null, undefined);
    expect(noFixedPriceLines).toHaveBeenCalledWith({ kind: 'admin', adminUserId: ADMIN_ID, roleLabel: 'Sales' }, [
      { productId: P1, variantId: null },
      { productId: P2, variantId: V2 },
    ]);
    expect(answer.items[0]).not.toHaveProperty('noFixedPrice');
    expect(answer.items[1]).toEqual({ id: 'l2', productId: P2, variantId: V2, agreedUnitPrice: 12, noFixedPrice: true });
  });

  it('nothing marked: the serializer’s answer itself, with no key added (SC-003)', async () => {
    const { svc, dto } = service([false, false]);
    const answer = await svc.cancel(ADMIN, QUOTE_ID, null, undefined);
    expect(answer).toBe(dto);
    expect(JSON.stringify(answer)).not.toContain('noFixedPrice');
  });

  it.each([
    ['approve', (svc: RfqAdminService) => svc.approve(ADMIN, QUOTE_ID, null, undefined)],
    ['assign', (svc: RfqAdminService) => svc.assign(ADMIN, QUOTE_ID, ADMIN_ID)],
    ['modify', (svc: RfqAdminService) => svc.modify(ADMIN, QUOTE_ID, null, {} as never)],
    ['createOnBehalf', (svc: RfqAdminService) => svc.createOnBehalf(ADMIN, {} as never)],
  ])('%s answers through the marker too', async (_name, write) => {
    const { svc, noFixedPriceLines } = service([true, false]);
    const answer = await write(svc);
    expect(noFixedPriceLines).toHaveBeenCalledTimes(1);
    expect(answer.items[0]).toHaveProperty('noFixedPrice', true);
  });
});
