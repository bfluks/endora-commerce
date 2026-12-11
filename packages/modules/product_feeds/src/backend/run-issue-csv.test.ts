import type { EntityManager } from '@mikro-orm/postgresql';
import { describe, expect, it, vi } from 'vitest';
import type { FeedRunIssue } from './entities/feed-run-issue.entity.js';
import { streamIssueCsv } from './routes.admin.js';

/** A run's recorded issues as one page, then nothing. */
function emWith(issues: Array<Record<string, unknown>>): EntityManager {
  let served = false;
  return {
    find: async () => {
      if (served) return [];
      served = true;
      return issues;
    },
    clear: () => undefined,
  } as unknown as EntityManager;
}

/** A run's recorded issues served in keyset pages of `limit`, as the export reads them. */
function emPaging(issues: Array<Record<string, unknown>>) {
  const find = vi.fn(async (_entity: unknown, where: { id?: { $gt: string } }, options: { limit: number }) => {
    const after = where.id?.$gt;
    return issues.filter((issue) => after === undefined || String(issue['id']) > after).slice(0, options.limit);
  });
  return { em: { find, clear: () => undefined } as unknown as EntityManager, find };
}

async function drain(stream: AsyncGenerator<string>): Promise<string> {
  let out = '';
  for await (const chunk of stream) out += chunk;
  return out;
}

async function csvOf(issues: Array<Record<string, unknown>>): Promise<string> {
  return drain(streamIssueCsv(emWith(issues), 'run-1', null));
}

const HEADER = 'severity,reason,sku,productId,variantId,outputName,detail';

const issue = (id: string, productId: string | null) => ({
  id,
  severity: 'skip',
  reason: 'missing_price',
  sku: `SKU-${id}`,
  productId,
  variantId: null,
  outputName: null,
  detail: null,
});

describe('run issues CSV — cells a spreadsheet would read as a formula', () => {
  it('prefixes an SKU or a detail starting with =, +, - or @ with an apostrophe', async () => {
    const csv = await csvOf([
      {
        id: 'i1',
        severity: 'error',
        reason: 'missing_required',
        sku: '=cmd|x',
        productId: null,
        variantId: null,
        outputName: 'title',
        detail: '@SUM(A1)',
      },
    ]);
    expect(csv.split('\n')[1]).toBe(`error,missing_required,'=cmd|x,,,title,'@SUM(A1)`);
  });
});

/** `specs/202-product-visibility-rules/` T152 (FR-107, US5-37) — the export narrowed per keyset page. */
describe('run issues CSV — narrowed for a restricted administrator (spec 202 FR-107)', () => {
  const rows = [issue('i01', 'p-visible'), issue('i02', 'p-hidden'), issue('i03', null), issue('i04', 'p-hidden')];

  it('null ⇒ today’s bytes (pin)', async () => {
    const csv = await drain(streamIssueCsv(emWith(rows), 'run-1', null));
    expect(csv).toBe(
      [
        HEADER,
        'skip,missing_price,SKU-i01,p-visible,,,',
        'skip,missing_price,SKU-i02,p-hidden,,,',
        'skip,missing_price,SKU-i03,,,,',
        'skip,missing_price,SKU-i04,p-hidden,,,',
      ].join('\n') + '\n',
    );
  });

  it('a narrow function ⇒ only the kept rows, header unchanged', async () => {
    const narrow = vi.fn(async (page: FeedRunIssue[]) => page.filter((r) => r.productId !== 'p-hidden'));
    const csv = await drain(streamIssueCsv(emWith(rows), 'run-1', narrow));
    expect(csv).toBe([HEADER, 'skip,missing_price,SKU-i01,p-visible,,,', 'skip,missing_price,SKU-i03,,,,'].join('\n') + '\n');
    expect(narrow).toHaveBeenCalledTimes(1);
  });

  it('a page the narrow function empties does not end the export: the cursor follows the rows read', async () => {
    // 500 hidden rows fill the first keyset page; the visible one is on the second.
    const many = Array.from({ length: 500 }, (_, i) => issue(`h${String(i).padStart(4, '0')}`, 'p-hidden'));
    many.push(issue('v0001', 'p-visible'));
    const { em, find } = emPaging(many);
    const narrow = async (page: FeedRunIssue[]) => page.filter((r) => r.productId !== 'p-hidden');
    const csv = await drain(streamIssueCsv(em, 'run-1', narrow));
    expect(csv).toBe([HEADER, 'skip,missing_price,SKU-v0001,p-visible,,,'].join('\n') + '\n');
    expect(find).toHaveBeenCalledTimes(2);
    expect(find.mock.calls[1]![1]).toEqual({ feedRunId: 'run-1', id: { $gt: 'h0499' } });
  });
});
