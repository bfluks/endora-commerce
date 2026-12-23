import { z } from 'zod';

/**
 * The reasons a close names (`specs/223-project-value-and-parties/` FR-037 –
 * FR-040, research R-8).
 *
 * "At least one loss reason" is not on `CloseProjectBodySchema`, whose options
 * `projectCommandPort` derives with `.omit`, which a refined schema refuses.
 * It is this one check, asked by the route and by the port: a lost close that
 * names none is parsed with {@link LOSS_REASON_REQUIRED}, so the refusal is
 * the one a body without `lossReasonId` always had — the route's `400
 * VALIDATION_FAILED` at `lossReasonId`, the port's `422` at the same path.
 */
export const LOSS_REASON_REQUIRED = z.object({ lossReasonId: z.string().uuid() });

/** Whether a close is lost and names no loss reason by either key. */
export function namesNoLossReason(body: {
  readonly outcome: string;
  readonly lossReasonId?: string | undefined;
  readonly lossReasonIds?: readonly string[] | undefined;
}): boolean {
  return body.outcome === 'lost' && !body.lossReasonId && (body.lossReasonIds?.length ?? 0) === 0;
}

/**
 * The ids a close names, lowered where they enter the service — ids arrive in
 * either case — and each once, in the order given: `lossReasonId` and
 * `lossReasonIds` are united.
 */
export function closeReasonIds(...lists: ReadonlyArray<readonly (string | undefined)[] | undefined>): string[] {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const id of list ?? []) if (id) seen.add(id.toLowerCase());
  }
  return [...seen];
}
