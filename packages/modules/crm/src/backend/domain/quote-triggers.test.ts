import { describe, expect, it } from 'vitest';
import { changeTriggerOwedBy, overtakes, triggerReason, triggersOf, triggersOwedBy, type TriggerQuoteFacts } from './quote-triggers.js';

const SHARED_AT = '2026-12-01T10:00:00.000Z';

/** An operator's quote, shared with the customer. */
const operatorShared: TriggerQuoteFacts = {
  sharedWithCustomer: true,
  sharedAt: SHARED_AT,
  canceledBy: null,
  cancellationReason: null,
};
/** A customer's request: with the customer from the start, never shared by an operator. */
const customerRequest: TriggerQuoteFacts = { ...operatorShared, sharedAt: null };
/** An operator's draft, never shown to the customer. */
const draft: TriggerQuoteFacts = { ...operatorShared, sharedWithCustomer: false, sharedAt: null };

const unfired = { sharedTriggerAt: null };
const fired = { sharedTriggerAt: SHARED_AT };

describe('superseded — specs/219-quote-base-document/ (FR-030 – FR-032, research R-09)', () => {
  it('rfq.superseded.v1 fires superseded, whatever the pair has fired', () => {
    expect(triggersOf('superseded', operatorShared, unfired)).toEqual(['superseded']);
    expect(triggersOf('superseded', operatorShared, fired)).toEqual(['superseded']);
    expect(triggersOf('superseded', draft, unfired)).toEqual(['superseded']);
  });

  it('a Superseded record owes shared when it was shared, then superseded', () => {
    expect(triggersOwedBy({ ...operatorShared, status: 'Superseded', payerFixedAt: null, approvedAt: null })).toEqual(['shared', 'superseded']);
  });

  it('a Superseded record accepted before it was closed owes shared, accepted, then superseded: it lands in the accepted stage first', () => {
    expect(
      triggersOwedBy({ ...operatorShared, status: 'Superseded', payerFixedAt: SHARED_AT, approvedAt: SHARED_AT }),
    ).toEqual(['shared', 'accepted', 'superseded']);
  });

  it('an operator draft closed unseen owes superseded only', () => {
    expect(triggersOwedBy({ ...draft, status: 'Superseded', payerFixedAt: null, approvedAt: null })).toEqual(['superseded']);
  });

  it('approvedAt is read only for a Superseded record: an Approved one owes accepted as before', () => {
    expect(triggersOwedBy({ ...operatorShared, status: 'Approved', payerFixedAt: null, approvedAt: SHARED_AT })).toEqual(['shared', 'accepted']);
  });
});

describe('triggersOf — research R-06', () => {
  it('shared: rfq.shared.v1 fires it once', () => {
    expect(triggersOf('shared', operatorShared, unfired)).toEqual(['shared']);
    expect(triggersOf('shared', operatorShared, fired)).toEqual([]);
  });

  it('shared: the first modify of a quote that started shared is its first response, once', () => {
    expect(triggersOf('modified', customerRequest, unfired)).toEqual(['shared']);
    expect(triggersOf('modified', customerRequest, fired)).toEqual([]);
  });

  it('an operator draft’s rfq.modified.v1 does not fire shared', () => {
    expect(triggersOf('modified', draft, unfired)).toEqual([]);
  });

  it('a modify of a quote an operator shared fires nothing: its shared came from rfq.shared.v1', () => {
    expect(triggersOf('modified', operatorShared, unfired)).toEqual([]);
  });

  it('accepted: rfq.approved.v1, after shared when it is the first response', () => {
    expect(triggersOf('approved', operatorShared, fired)).toEqual(['accepted']);
    expect(triggersOf('approved', customerRequest, unfired)).toEqual(['shared', 'accepted']);
    expect(triggersOf('approved', customerRequest, fired)).toEqual(['accepted']);
  });

  it('rejected: cancelled by the customer', () => {
    expect(triggersOf('canceled', { ...operatorShared, canceledBy: 'customer' }, fired)).toEqual(['rejected']);
  });

  it('canceled: cancelled by an operator while the customer has it', () => {
    expect(triggersOf('canceled', { ...operatorShared, canceledBy: 'admin' }, fired)).toEqual(['canceled']);
  });

  it('H-8 (AQ-2 = A): an unanswered customer request an operator cancels is canceled', () => {
    expect(triggersOf('canceled', { ...customerRequest, canceledBy: 'admin' }, unfired)).toEqual(['canceled']);
  });

  it('draft_discarded: an operator cancels a quote never shared', () => {
    expect(triggersOf('canceled', { ...draft, canceledBy: 'admin' }, unfired)).toEqual(['draft_discarded']);
  });

  it('expired and converted', () => {
    expect(triggersOf('expired', operatorShared, fired)).toEqual(['expired']);
    expect(triggersOf('converted', operatorShared, fired)).toEqual(['converted']);
  });
});

describe('triggersOwedBy — the sweep’s catch-up (research R-07)', () => {
  const record = (facts: TriggerQuoteFacts, status: string, payerFixedAt: string | null = null) => ({
    ...facts,
    status,
    payerFixedAt,
  });

  it('owes shared for an operator share, or a first response seen on a quote that started shared', () => {
    expect(triggersOwedBy(record(operatorShared, 'Open'))).toEqual(['shared']);
    expect(triggersOwedBy(record(customerRequest, 'Open', SHARED_AT))).toEqual(['shared']);
    expect(triggersOwedBy(record(customerRequest, 'Open'))).toEqual([]);
    expect(triggersOwedBy(record(draft, 'Open', SHARED_AT))).toEqual([]);
  });

  it('owes the trigger of its status', () => {
    expect(triggersOwedBy(record(operatorShared, 'Approved'))).toEqual(['shared', 'accepted']);
    expect(triggersOwedBy(record(operatorShared, 'Completed'))).toEqual(['shared', 'converted']);
    expect(triggersOwedBy(record(operatorShared, 'Expired'))).toEqual(['shared', 'expired']);
    expect(triggersOwedBy(record({ ...operatorShared, canceledBy: 'customer' }, 'Canceled'))).toEqual([
      'shared',
      'rejected',
    ]);
    expect(triggersOwedBy(record({ ...draft, canceledBy: 'admin' }, 'Canceled'))).toEqual(['draft_discarded']);
  });
});

describe('triggerReason — FR-044, SEC-1 = A', () => {
  const sentence = 'The customer rejected the quote.';

  it('a customer’s rejection keeps their words in CRM and publishes none', () => {
    const reason = triggerReason('rejected', { ...operatorShared, cancellationReason: ' Too expensive ' }, sentence);
    expect(reason).toEqual({ stored: 'Too expensive', storedSentence: false, published: null, kind: 'customer_rejection' });
  });

  it('a rejection without words stores the trigger’s sentence, and still publishes nothing', () => {
    const reason = triggerReason('rejected', { ...operatorShared, cancellationReason: '   ' }, sentence);
    expect(reason).toEqual({ stored: sentence, storedSentence: true, published: null, kind: 'customer_rejection' });
  });

  it('an operator’s cancellation text is stored and published', () => {
    const byAdmin = { ...operatorShared, canceledBy: 'admin' as const, cancellationReason: 'Duplicate' };
    const reason = triggerReason('canceled', byAdmin, sentence);
    expect(reason).toEqual({
      stored: 'Duplicate',
      storedSentence: false,
      published: 'Duplicate',
      kind: 'operator_cancellation',
    });
    expect(
      triggerReason('draft_discarded', { ...draft, canceledBy: 'admin', cancellationReason: 'Typo' }, sentence).kind,
    ).toBe('operator_cancellation');
  });

  it('a cancellation whose canceller is unknown is the customer’s: stored, never published (SEC-1)', () => {
    const unknown = { ...operatorShared, canceledBy: null, cancellationReason: 'Words of someone' };
    expect(triggerReason('canceled', unknown, sentence)).toEqual({
      stored: 'Words of someone',
      storedSentence: false,
      published: null,
      kind: 'customer_rejection',
    });
    expect(triggerReason('draft_discarded', { ...draft, canceledBy: null }, sentence)).toEqual({
      stored: sentence,
      storedSentence: true,
      published: null,
      kind: 'customer_rejection',
    });
  });

  it('any other move carries the trigger’s sentence', () => {
    expect(triggerReason('expired', operatorShared, sentence)).toEqual({
      stored: sentence,
      storedSentence: true,
      published: sentence,
      kind: 'trigger',
    });
    expect(triggerReason('canceled', { ...operatorShared, canceledBy: 'admin' }, sentence).kind).toBe('trigger');
  });

  // Manual test of 2026-12-10, B3 — the history words the trigger's own sentence in the reader's
  // language, and only that one: a sentence the quote's own text took the place of stays as typed.
  it('marks a stored reason as the trigger’s sentence only when it is one', () => {
    expect(triggerReason('expired', operatorShared, null)).toMatchObject({ stored: null, storedSentence: false });
    expect(
      triggerReason('canceled', { ...operatorShared, canceledBy: 'admin', cancellationReason: sentence }, sentence),
    ).toMatchObject({ stored: sentence, storedSentence: false });
  });
});

describe('change triggers — specs/225-quote-decline-reasons/ research R-13', () => {
  const open = { status: 'Pending', beingChanged: false, changeRequestNumber: 0, awaitingCustomerRevisionAcceptance: true };

  it.each([
    ['being changed, request 2', { ...open, beingChanged: true, changeRequestNumber: 2, awaitingCustomerRevisionAcceptance: false }, { trigger: 'change_requested', occurrence: 2 }],
    ['answered, awaiting the customer again', { ...open, changeRequestNumber: 2 }, { trigger: 'change_answered', occurrence: 2 }],
    ['an operator’s quote being changed', { ...open, status: 'Created from admin', beingChanged: true, changeRequestNumber: 1 }, { trigger: 'change_requested', occurrence: 1 }],
    ['never asked', open, null],
    ['answered, then no longer awaiting', { ...open, changeRequestNumber: 1, awaitingCustomerRevisionAcceptance: false }, null],
    ['closed since', { ...open, status: 'Canceled', changeRequestNumber: 3 }, null],
    ['accepted since', { ...open, status: 'Approved', changeRequestNumber: 1 }, null],
    ['a closed quote whose moment is still set', { ...open, status: 'Expired', beingChanged: true, changeRequestNumber: 1 }, null],
  ] as const)('the record owes: %s', (_name, record, owed) => {
    expect(changeTriggerOwedBy(record)).toEqual(owed);
  });

  it.each([
    ['change_requested', 2, 'change_answered', 2, true],
    ['change_requested', 2, 'change_answered', 1, false],
    ['change_requested', 2, 'change_requested', 3, true],
    ['change_requested', 2, 'change_requested', 1, false],
    ['change_answered', 2, 'change_requested', 3, true],
    ['change_answered', 2, 'change_requested', 2, false],
    ['change_answered', 2, 'change_answered', 3, true],
    ['change_requested', 1, 'rejected', null, true],
    ['change_answered', 1, 'superseded', null, true],
    ['change_requested', 1, 'shared', null, false],
  ] as const)('%s %i is overtaken by a settled %s %s: %s', (trigger, occurrence, settled, settledOccurrence, expected) => {
    expect(overtakes({ trigger, occurrence }, { triggerCode: settled, occurrence: settledOccurrence })).toBe(expected);
  });
});

describe('triggerReason with a decline reason — specs/225-quote-decline-reasons/ FR-052, research R-14', () => {
  const sentence = 'An operator canceled the quote.';
  const reason = { code: 'too_expensive', defaultName: 'Too expensive', name: { en: 'Too expensive', pl: 'Za drogo' } };
  const byAdmin = { ...operatorShared, canceledBy: 'admin' as const };

  it.each([
    ['name and comment', reason, 'Budget cut', 'Za drogo – Budget cut'],
    ['name only', reason, null, 'Za drogo'],
    ['comment only', null, 'Budget cut', 'Budget cut'],
  ] as const)('an operator’s cancel with %s stores and publishes the same text, in the default language', (_name, declineReason, comment, text) => {
    expect(triggerReason('canceled', { ...byAdmin, declineReason, cancellationReason: comment }, sentence, 'pl')).toEqual({
      stored: text,
      storedSentence: false,
      published: text,
      kind: 'operator_cancellation',
    });
  });

  it('an operator’s cancel with neither carries the trigger’s sentence', () => {
    expect(triggerReason('canceled', { ...byAdmin, declineReason: null, cancellationReason: null }, sentence, 'pl')).toEqual({
      stored: sentence,
      storedSentence: true,
      published: sentence,
      kind: 'trigger',
    });
  });

  it('a reason without a name in the default language reads its default name', () => {
    const unnamed = { ...reason, name: { en: 'Too expensive' } };
    expect(triggerReason('canceled', { ...byAdmin, declineReason: unnamed }, sentence, 'de').stored).toBe('Too expensive');
    expect(triggerReason('canceled', { ...byAdmin, declineReason: { ...reason, name: { pl: '  ' } } }, sentence, 'pl').stored).toBe('Too expensive');
  });

  it('a customer’s decline keeps name and comment in CRM and publishes nothing', () => {
    const declined = { ...operatorShared, canceledBy: 'customer' as const, declineReason: reason, cancellationReason: 'Found cheaper' };
    expect(triggerReason('rejected', declined, sentence, 'en')).toEqual({
      stored: 'Too expensive – Found cheaper',
      storedSentence: false,
      published: null,
      kind: 'customer_rejection',
    });
  });

  it('a quote whose closer is not recorded publishes nothing', () => {
    const unknown = { ...operatorShared, canceledBy: null, declineReason: reason, cancellationReason: 'Words' };
    expect(triggerReason('canceled', unknown, sentence, 'en')).toMatchObject({ published: null, kind: 'customer_rejection' });
  });

  it('over 2000 characters the text is cut to 2000 with an ellipsis, in both places, never inside a surrogate pair', () => {
    const comment = 'x'.repeat(1990) + '😀'.repeat(10);
    const cut = triggerReason('canceled', { ...byAdmin, declineReason: reason, cancellationReason: comment }, sentence, 'en');
    expect(cut.stored).toHaveLength(2000);
    expect(cut.stored!.endsWith('…')).toBe(true);
    expect(cut.published).toBe(cut.stored);
    expect(cut.stored).toBe(`Too expensive – ${comment}`.slice(0, 1999) + '…');

    // 1998 code units, then a pair that would be split at 1999: the half is dropped, not kept.
    const split = triggerReason('canceled', { ...byAdmin, declineReason: null, cancellationReason: 'y'.repeat(1998) + '😀😀' }, sentence, 'en');
    expect(split.stored).toBe('y'.repeat(1998) + '…');
    const exact = 'z'.repeat(2000);
    expect(triggerReason('canceled', { ...byAdmin, declineReason: null, cancellationReason: exact }, sentence, 'en').stored).toBe(exact);
  });
});
