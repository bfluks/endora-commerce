import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { Link } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import type {
  ProjectDetail,
  ProjectValueBasis,
  ProjectValueDetail,
} from '@endora-commerce/contracts';
import { setMobileViewport } from '../../setup';
import {
  LOSS_REASONS,
  PROJECT_ID,
  ROLES,
  core,
  detail,
  en,
  pl,
  renderProjects,
} from './projects-fixtures';

/**
 * The value in the header of a Project's screen (`specs/223-project-value-and-parties/` FR-010,
 * FR-014; `contracts/admin-surfaces.md` §4 — task T054).
 *
 * While automatic values are on the answer carries `valueBasis` and `valueDetail`, and the header
 * says the value in effect and where it comes from: from orders, from a quote — agreed as the
 * quote is — or entered by hand; the counting orders left out for their currency; and
 * *Unavailable* in words of its own, with a hint, never the *No value* of a Project without one.
 * Without them the header is what it always was.
 */

const getSpy = vi.fn();
const patchSpy = vi.fn();

vi.mock('echarts', () => {
  const chart = {
    setOption: (): void => {},
    resize: (): void => {},
    dispose: (): void => {},
    on: (): void => {},
    off: (): void => {},
  };
  return { init: () => chart, default: { init: () => chart } };
});

vi.mock('@endora-commerce/admin-kit/lib', async () => {
  const actual = await vi.importActual<typeof import('@endora-commerce/admin-kit/lib')>(
    '@endora-commerce/admin-kit/lib',
  );
  return {
    ...actual,
    apiClient: {
      get: (...args: unknown[]) => getSpy(...args),
      post: vi.fn(),
      put: vi.fn(),
      patch: (...args: unknown[]) => patchSpy(...args),
      delete: vi.fn(),
    },
  };
});

const { ProjectDetail: ProjectDetailPage } =
  await import('../../../../packages/modules/projects/src/admin/pages/ProjectDetail');
const { ApiError } = await import('@endora-commerce/admin-kit/lib');
const { valueLabel } = await import('../../../../packages/modules/projects/src/admin/lib/labels');

const DETAIL_PATH = `/api/v1/admin/projects/${PROJECT_ID}`;
const MANUAL = { amount: '12500.00', currency: 'PLN' };

let current: ProjectDetail;

beforeEach(() => {
  setMobileViewport(false);
  getSpy.mockReset();
  patchSpy.mockReset();
  getSpy.mockImplementation((path: string) => {
    if (path === DETAIL_PATH) return Promise.resolve({ data: current });
    if (path === '/api/v1/admin/projects/loss-reasons?active=true')
      return Promise.resolve({ data: LOSS_REASONS });
    if (path === '/api/v1/admin/projects/roles') return Promise.resolve({ data: ROLES });
    if (path === `${DETAIL_PATH}/stage-history`) return Promise.resolve({ data: [] });
    return Promise.reject(new Error(`unexpected GET ${path}`));
  });
});

/** A Project whose automatic value is `computed`, as the server answers it while the setting is on. */
function computedProject(
  computed: Partial<ProjectValueDetail['computed']>,
  options: { manual?: ProjectValueDetail['manual']; origin?: ProjectValueBasis['origin'] } = {},
): ProjectDetail {
  const full: ProjectValueDetail['computed'] = {
    value: null,
    source: null,
    agreement: null,
    unavailable: false,
    leftOut: [],
    ...computed,
  };
  const origin = options.origin ?? 'computed';
  const manual = options.manual ?? null;
  return detail({
    value: origin === 'manual' ? manual : full.value,
    valueBasis: {
      origin,
      source: full.source,
      agreement: full.agreement,
      unavailable: full.unavailable,
    },
    valueDetail: { manual, computed: full },
  });
}

async function renderHeader(project: ProjectDetail, language: 'en' | 'pl' = 'en'): Promise<void> {
  current = project;
  renderProjects(<ProjectDetailPage />, {
    path: `/projects/${PROJECT_ID}`,
    pattern: '/projects/:id',
    language,
  });
  await screen.findByRole('heading', { name: /Warehouse fit-out/ });
}

/** `count` counting orders left out for their currency, numbered from ORD-0001. */
function leftOutOrders(count: number): ProjectValueDetail['computed']['leftOut'] {
  return Array.from({ length: count }, (_, index) => {
    const n = String(index + 1).padStart(4, '0');
    return { recordId: `00000000-0000-4000-8000-00000000${n}`, number: `ORD-${n}`, amount: '1.00', currency: 'EUR' };
  });
}

/** A text as the queries match it: money is formatted with non-breaking spaces, the DOM's text is normalised. */
const spaced = (text: string): string => text.replace(/\s+/g, ' ');

const ORIGINS = [
  'value.origin.orders',
  'value.origin.quote',
  'value.origin.manual',
  'value.unavailable',
] as const;

describe('ProjectDetail — the value in the header (223 T054)', () => {
  it.each([
    {
      case: 'computed from orders',
      project: computedProject({ value: { amount: '4200.50', currency: 'PLN' }, source: 'orders' }),
      shown: (): string[] => [
        valueLabel({ amount: '4200.50', currency: 'PLN' }),
        en('value.origin.orders'),
      ],
      absent: (): string[] => [
        en('links.partiallyAgreed'),
        en('value.unavailable'),
        en('detail.noValue'),
      ],
    },
    {
      case: 'from a quote partially agreed',
      project: computedProject({
        value: { amount: '900.00', currency: 'EUR' },
        source: 'quote',
        agreement: 'partial',
      }),
      shown: (): string[] => [
        valueLabel({ amount: '900.00', currency: 'EUR' }),
        en('value.origin.quote'),
        en('links.partiallyAgreed'),
      ],
      absent: (): string[] => [en('value.origin.orders')],
    },
    {
      case: 'from a quote not yet agreed',
      project: computedProject({
        value: { amount: '900.00', currency: 'EUR' },
        source: 'quote',
        agreement: 'none',
      }),
      shown: (): string[] => [en('links.notYetAgreed')],
      absent: (): string[] => [en('links.partiallyAgreed')],
    },
    {
      case: 'from a quote agreed, without a marker',
      project: computedProject({
        value: { amount: '900.00', currency: 'EUR' },
        source: 'quote',
        agreement: 'agreed',
      }),
      shown: (): string[] => [en('value.origin.quote')],
      absent: (): string[] => [en('links.partiallyAgreed'), en('links.notYetAgreed')],
    },
    {
      case: 'from orders with two left out for their currency',
      project: computedProject({
        value: { amount: '100.00', currency: 'PLN' },
        source: 'orders',
        leftOut: [
          {
            recordId: '00000000-0000-4000-8000-0000000000c7',
            number: 'ORD-0007',
            amount: '50.00',
            currency: 'EUR',
          },
          {
            recordId: '00000000-0000-4000-8000-0000000000c8',
            number: 'ORD-0008',
            amount: '70.00',
            currency: 'USD',
          },
        ],
      }),
      shown: (): string[] => [en('value.leftOut', { orders: 'ORD-0007 (EUR), ORD-0008 (USD)' })],
      absent: (): string[] => [],
    },
    {
      case: 'from orders with three left out: each is named',
      project: computedProject({ value: { amount: '100.00', currency: 'PLN' }, source: 'orders', leftOut: leftOutOrders(3) }),
      shown: (): string[] => [en('value.leftOut', { orders: 'ORD-0001 (EUR), ORD-0002 (EUR), ORD-0003 (EUR)' })],
      absent: (): string[] => [],
    },
    {
      case: 'from orders with twenty left out: three are named, then how many more',
      project: computedProject({ value: { amount: '100.00', currency: 'PLN' }, source: 'orders', leftOut: leftOutOrders(20) }),
      shown: (): string[] => [
        en('value.leftOutMore', { orders: 'ORD-0001 (EUR), ORD-0002 (EUR), ORD-0003 (EUR)', count: 17 }),
      ],
      absent: (): string[] => [en('value.leftOut', { orders: 'ORD-0001 (EUR), ORD-0002 (EUR), ORD-0003 (EUR)' })],
    },
    {
      case: 'without a value',
      project: computedProject({}),
      shown: (): string[] => [en('detail.noValue')],
      absent: (): string[] => [
        en('value.unavailable'),
        ...ORIGINS.slice(0, 3).map((key) => en(key)),
      ],
    },
    {
      case: 'entered by hand',
      project: computedProject(
        { value: { amount: '1.00', currency: 'PLN' }, source: 'orders' },
        { origin: 'manual', manual: MANUAL },
      ),
      shown: (): string[] => [valueLabel(MANUAL), en('value.origin.manual')],
      absent: (): string[] => [
        en('value.origin.orders'),
        en('value.manualKept', { value: valueLabel(MANUAL) }),
      ],
    },
    {
      case: 'computed, with a manual value kept but not in use',
      project: computedProject(
        { value: { amount: '4200.50', currency: 'PLN' }, source: 'orders' },
        { manual: MANUAL },
      ),
      shown: (): string[] => [en('value.manualKept', { value: valueLabel(MANUAL) })],
      absent: (): string[] => [],
    },
  ])('$case', async ({ project, shown, absent }) => {
    await renderHeader(project);
    // Money is formatted in the language the screen was rendered in, so the expectations are read after it.
    for (const text of shown()) expect(screen.getByText(spaced(text))).toBeInTheDocument();
    for (const text of absent()) expect(screen.queryByText(spaced(text))).toBeNull();
  });

  it('says in Polish how many more orders were left out, in a form that needs no plural', async () => {
    await renderHeader(
      computedProject({ value: { amount: '100.00', currency: 'PLN' }, source: 'orders', leftOut: leftOutOrders(20) }),
      'pl',
    );
    const expected = pl('value.leftOutMore')
      .replace('{orders}', 'ORD-0001 (EUR), ORD-0002 (EUR), ORD-0003 (EUR)')
      .replace('{count}', '17');
    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it('says Unavailable in words, unlike No value, with a hint a keyboard reaches, and no amount, source or order', async () => {
    await renderHeader(computedProject({ unavailable: true }, { manual: MANUAL }));
    expect(screen.getByText(en('value.unavailable'))).toBeInTheDocument();
    expect(screen.queryByText(en('detail.noValue'))).toBeNull();
    for (const key of ORIGINS.slice(0, 2)) expect(screen.queryByText(en(key))).toBeNull();
    expect(screen.queryByText(en('value.unavailableHint'))).toBeNull();
    const hint = screen.getByRole('button', { name: new RegExp(en('value.unavailable')) });
    hint.focus();
    await userEvent.keyboard('{Enter}');
    expect(hint).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(en('value.unavailableHint'))).toBeInTheDocument();
    // The kept manual value is a labelled fact of its own, never in place of the unavailable one.
    expect(
      screen.getByText(spaced(en('value.manualKept', { value: valueLabel(MANUAL) }))),
    ).toBeInTheDocument();
  });

  it('puts a computed value on a line of its own, outside the header’s one clamped line, and leaves it there while off', async () => {
    await renderHeader(computedProject({ value: { amount: '4200.50', currency: 'PLN' }, source: 'orders' }));
    expect(screen.getByText(en('value.origin.orders')).closest('header')).toBeNull();
    cleanup();
    await renderHeader(detail({ value: MANUAL }));
    expect(screen.getByText(spaced(valueLabel(MANUAL))).closest('header')).not.toBeNull();
  });

  it('says the same in Polish', async () => {
    await renderHeader(
      computedProject({
        value: { amount: '900.00', currency: 'EUR' },
        source: 'quote',
        agreement: 'partial',
      }),
      'pl',
    );
    expect(screen.getByText(pl('value.origin.quote'))).toBeInTheDocument();
    expect(screen.getByText(pl('links.partiallyAgreed'))).toBeInTheDocument();
  });

  it.each([
    { case: 'with a value', value: MANUAL, shown: (): string => valueLabel(MANUAL) },
    { case: 'without one', value: null, shown: (): string => en('detail.noValue') },
  ])(
    'while automatic values are off, shows the value as before, $case, and nothing new',
    async ({ value, shown }) => {
      await renderHeader(detail({ value }));
      expect(screen.getByText(spaced(shown()))).toBeInTheDocument();
      for (const key of ORIGINS) expect(screen.queryByText(en(key))).toBeNull();
      expect(
        screen.queryByRole('button', { name: new RegExp(en('value.unavailable')) }),
      ).toBeNull();
    },
  );
});

describe('ProjectDetail — overriding the value by hand (223 T083)', () => {
  const COMPUTED = { amount: '4200.50', currency: 'PLN' };
  const automatic = (): ProjectDetail =>
    computedProject({ value: COMPUTED, source: 'orders' }, { manual: MANUAL });
  const overridden = (computed: Partial<ProjectValueDetail['computed']> = { value: COMPUTED, source: 'orders' }): ProjectDetail =>
    computedProject(computed, { origin: 'manual', manual: MANUAL });
  const pencil = (): HTMLElement => screen.getByRole('button', { name: core('common.inlineEdit.edit', { field: en('field.valueAmount') }) });
  const mode = (key: 'automatic' | 'manual'): HTMLElement => screen.getByRole('radio', { name: new RegExp(en(`value.edit.mode.${key}`)) });

  it('keeps the hints of the two choices within 80 characters, in English and Polish (#3583)', () => {
    for (const key of ['value.edit.mode.automaticHint', 'value.edit.mode.manualHint']) {
      expect(en(key).length, key).toBeLessThanOrEqual(80);
      expect(pl(key).length, key).toBeLessThanOrEqual(80);
    }
  });

  it.each([
    {
      case: 'sets an override, prefilled with the amount kept, and says what will be in effect',
      project: automatic,
      act: async (): Promise<void> => {
        await userEvent.click(mode('manual'));
        expect(screen.getByLabelText(en('value.edit.amount'))).toHaveValue('12500.00');
        expect(screen.getByText(spaced(en('value.edit.preview.manual', { value: valueLabel(MANUAL) })))).toBeInTheDocument();
      },
      body: { valueOverride: true, value: MANUAL, version: 3 },
    },
    {
      case: 'changes the amount of an override',
      project: overridden,
      act: async (): Promise<void> => {
        expect(mode('manual')).toBeChecked();
        const amount = screen.getByLabelText(en('value.edit.amount'));
        await userEvent.clear(amount);
        await userEvent.type(amount, '9 000,5');
      },
      body: { valueOverride: true, value: { amount: '9000.50', currency: 'PLN' }, version: 3 },
    },
    {
      case: 'changes only the currency of an override',
      project: overridden,
      act: async (): Promise<void> => {
        const currency = screen.getByLabelText(en('field.valueCurrency'));
        await userEvent.clear(currency);
        await userEvent.type(currency, 'eur');
      },
      body: { valueOverride: true, value: { amount: '12500.00', currency: 'EUR' }, version: 3 },
    },
    {
      case: 'returns to automatic, saying the computed value it puts in effect and that the amount is kept',
      project: overridden,
      act: async (): Promise<void> => {
        await userEvent.click(mode('automatic'));
        expect(screen.getByText(spaced(en('value.edit.preview.computed', { value: valueLabel(COMPUTED) })))).toBeInTheDocument();
        expect(screen.getByText(spaced(en('value.edit.preview.manualKept', { value: valueLabel(MANUAL) })))).toBeInTheDocument();
        expect(screen.queryByLabelText(en('value.edit.amount'))).toBeNull();
      },
      body: { valueOverride: false, version: 3 },
    },
  ])('$case', async ({ project, act, body }) => {
    const before = project();
    patchSpy.mockResolvedValue({ data: before });
    await renderHeader(before);
    await userEvent.click(pencil());
    await act();
    await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
    expect(patchSpy).toHaveBeenCalledWith(DETAIL_PATH, body);
  });

  it.each([
    { case: 'available', computed: { value: COMPUTED, source: 'orders' as const }, shown: () => en('value.computedBeside', { value: valueLabel(COMPUTED) }) },
    { case: 'unavailable, with no amount or currency', computed: { unavailable: true }, shown: () => en('value.computedBesideUnavailable') },
    { case: 'absent', computed: {}, shown: () => en('value.computedBesideNone') },
  ])('shows the computed value beside an override: $case', async ({ computed, shown }) => {
    await renderHeader(overridden(computed));
    expect(screen.getByText(spaced(valueLabel(MANUAL)))).toBeInTheDocument();
    expect(screen.getByText(en('value.origin.manual'))).toBeInTheDocument();
    expect(screen.getByText(spaced(shown()))).toBeInTheDocument();
    if (computed.unavailable) expect(document.body).not.toHaveTextContent(spaced(valueLabel(COMPUTED)));
  });

  it.each([
    { case: 'a reader without projects:write', project: () => ({ ...overridden(), permissions: { canWrite: false, canConfigure: false } }) },
    { case: 'a merged project', project: () => ({ ...overridden(), mergedIntoProjectId: '00000000-0000-4000-8000-0000000000f2' }) },
    { case: 'automatic values off', project: () => detail({ value: MANUAL }) },
  ])('offers no control to $case', async ({ project }) => {
    getSpy.mockImplementation((path: string) => {
      if (path === DETAIL_PATH) return Promise.resolve({ data: current });
      return Promise.resolve({ data: [] });
    });
    await renderHeader(project());
    expect(screen.queryByRole('button', { name: core('common.inlineEdit.edit', { field: en('field.valueAmount') }) })).toBeNull();
  });

  it('refuses an override without an amount at the field, sending nothing', async () => {
    await renderHeader(computedProject({ value: COMPUTED, source: 'orders' }));
    await userEvent.click(pencil());
    await userEvent.click(mode('manual'));
    expect(screen.getByText(en('value.edit.preview.manualIncomplete'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en('create.error.value'));
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it.each([
    { case: 'unavailable: said so, never as none yet', computed: { unavailable: true }, said: 'value.edit.preview.computedUnavailable', unsaid: 'value.edit.preview.computedNone' },
    { case: 'absent: none yet', computed: {}, said: 'value.edit.preview.computedNone', unsaid: 'value.edit.preview.computedUnavailable' },
  ])('previews a computed value that is $case', async ({ computed, said, unsaid }) => {
    await renderHeader(overridden(computed));
    await userEvent.click(pencil());
    await userEvent.click(mode('automatic'));
    expect(screen.getByText(en(said))).toBeInTheDocument();
    expect(screen.queryByText(en(unsaid))).toBeNull();
    expect(document.body).not.toHaveTextContent(spaced(valueLabel(COMPUTED)));
  });

  it.each([
    { case: 'both wrong: the amount first', amount: '', currency: '', first: 'value.edit.amount', wrong: { 'value.edit.amount': 'create.error.value', 'field.valueCurrency': 'create.error.currency' } },
    { case: 'the currency alone', amount: '10', currency: 'PL', first: 'field.valueCurrency', wrong: { 'field.valueCurrency': 'create.error.currency' } },
  ])('an invalid override puts the focus on the first wrong field, each tied to what is wrong with it — $case', async ({ amount, currency, first, wrong }) => {
    await renderHeader(computedProject({ value: COMPUTED, source: 'orders' }));
    await userEvent.click(pencil());
    await userEvent.click(mode('manual'));
    if (amount) await userEvent.type(screen.getByLabelText(en('value.edit.amount')), amount);
    if (currency) await userEvent.type(screen.getByLabelText(en('field.valueCurrency')), currency);
    await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
    await waitFor(() => expect(screen.getByLabelText(en(first))).toHaveFocus());
    for (const label of ['value.edit.amount', 'field.valueCurrency']) {
      const field = screen.getByLabelText(en(label));
      const error = (wrong as Record<string, string>)[label];
      if (error) {
        expect(field).toHaveAttribute('aria-invalid', 'true');
        expect(field).toHaveAccessibleDescription(expect.stringContaining(en(error)));
      } else {
        expect(field).not.toHaveAttribute('aria-invalid', 'true');
        expect(field).not.toHaveAccessibleDescription(expect.stringContaining(en('create.error.value')));
      }
    }
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('ties each wrong field to its own message only, with both the amount and the currency wrong', async () => {
    await renderHeader(computedProject({ value: COMPUTED, source: 'orders' }));
    await userEvent.click(pencil());
    await userEvent.click(mode('manual'));
    await userEvent.type(screen.getByLabelText(en('value.edit.amount')), 'abc');
    await userEvent.type(screen.getByLabelText(en('field.valueCurrency')), 'P');
    await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
    await waitFor(() => expect(screen.getByLabelText(en('value.edit.amount'))).toHaveFocus());
    const amount = screen.getByLabelText(en('value.edit.amount'));
    const currency = screen.getByLabelText(en('field.valueCurrency'));
    expect(amount).toHaveAccessibleDescription(expect.stringContaining(en('create.error.value')));
    expect(amount).not.toHaveAccessibleDescription(expect.stringContaining(en('create.error.currency')));
    expect(currency).toHaveAccessibleDescription(expect.stringContaining(en('create.error.currency')));
    expect(currency).not.toHaveAccessibleDescription(expect.stringContaining(en('create.error.value')));
    expect(patchSpy).not.toHaveBeenCalled();
  });

  it('puts the focus on the sentence of a refused save, never on the page', async () => {
    patchSpy.mockRejectedValue(new ApiError(500, { error: { code: 'INTERNAL', message: 'Down.' } }));
    await renderHeader(automatic());
    await userEvent.click(pencil());
    await userEvent.click(mode('manual'));
    await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
    const said = await screen.findByRole('alert');
    expect(said).toHaveTextContent('Down.');
    await waitFor(() => expect(said).toHaveFocus());
  });

  it('reads the project again when automatic values were turned off meanwhile, and says so where the focus goes', async () => {
    patchSpy.mockRejectedValue(
      new ApiError(422, { error: { code: 'PROJECT_AUTOMATIC_VALUES_OFF', message: 'Automatic project values are turned off.' } }),
    );
    await renderHeader(automatic());
    current = { ...detail({ value: MANUAL }), version: 3 };
    await userEvent.click(pencil());
    await userEvent.click(mode('manual'));
    await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
    const said = await screen.findByText(en('value.edit.automaticValuesOff'));
    await waitFor(() => expect(screen.getByRole('group', { name: en('field.valueAmount') })).toHaveFocus());
    expect(screen.getByRole('group', { name: en('field.valueAmount') })).toContainElement(said);
    // The screen without automatic values: no choice, no second save to be refused.
    expect(screen.queryByRole('radio', { name: new RegExp(en('value.edit.mode.manual')) })).toBeNull();
    expect(screen.queryByRole('button', { name: core('common.inlineEdit.edit', { field: en('field.valueAmount') }) })).toBeNull();
    expect(screen.getAllByText(spaced(valueLabel(MANUAL))).length).toBeGreaterThan(0);
  });

  const OFF = (): InstanceType<typeof ApiError> =>
    new ApiError(422, { error: { code: 'PROJECT_AUTOMATIC_VALUES_OFF', message: 'Automatic project values are turned off.' } });
  const noticeGroup = (): HTMLElement | null => screen.queryByRole('group', { name: en('field.valueAmount') });
  /** Saves an override on the open project's value; the server answers it with `answer`. */
  const saveOverride = async (): Promise<void> => {
    await userEvent.click(pencil());
    await userEvent.click(mode('manual'));
    await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
  };
  const OTHER_ID = '00000000-0000-4000-8000-0000000000b2';
  const OTHER_PATH = `/api/v1/admin/projects/${OTHER_ID}`;

  it.each([
    { case: 'automatic values still on there', other: (): ProjectDetail => ({ ...automatic(), id: OTHER_ID, title: 'Office move' }) },
    { case: 'automatic values off there', other: (): ProjectDetail => ({ ...detail({ value: MANUAL }), id: OTHER_ID, title: 'Office move' }) },
  ])('does not carry the note that automatic values were turned off to the next project opened — $case', async ({ other }) => {
    patchSpy.mockRejectedValue(OFF());
    const otherProject = other();
    getSpy.mockImplementation((path: string) => {
      if (path === DETAIL_PATH) return Promise.resolve({ data: current });
      if (path === OTHER_PATH) return Promise.resolve({ data: otherProject });
      if (path === '/api/v1/admin/projects/roles') return Promise.resolve({ data: ROLES });
      if (path === '/api/v1/admin/projects/loss-reasons?active=true') return Promise.resolve({ data: LOSS_REASONS });
      return Promise.resolve({ data: [] });
    });
    current = automatic();
    renderProjects(
      <>
        <ProjectDetailPage />
        <Link to={`/projects/${OTHER_ID}`}>Open the other project</Link>
      </>,
      { path: `/projects/${PROJECT_ID}`, pattern: '/projects/:id' },
    );
    await screen.findByRole('heading', { name: /Warehouse fit-out/ });
    current = { ...detail({ value: MANUAL }), version: 3 };
    await saveOverride();
    expect(await screen.findByText(en('value.edit.automaticValuesOff'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Open the other project' }));
    await screen.findByRole('heading', { name: /Office move/ });
    expect(screen.queryByText(en('value.edit.automaticValuesOff'))).toBeNull();
  });

  it.each([
    { case: 'saved', answer: (): Promise<unknown> => Promise.resolve({ data: { ...overridden(), version: 4 } }) },
    { case: 'refused, automatic values off', answer: (): Promise<unknown> => Promise.reject(OFF()) },
  ])('keeps the project opened next on screen when the save on the one left is answered late — $case', async ({ answer }) => {
    let release = (): void => undefined;
    patchSpy.mockImplementation(() => new Promise((resolve) => (release = (): void => resolve(answer()))));
    const otherProject: ProjectDetail = { ...automatic(), id: OTHER_ID, title: 'Office move' };
    getSpy.mockImplementation((path: string) => {
      if (path === DETAIL_PATH) return Promise.resolve({ data: current });
      if (path === OTHER_PATH) return Promise.resolve({ data: otherProject });
      if (path === '/api/v1/admin/projects/roles') return Promise.resolve({ data: ROLES });
      if (path === '/api/v1/admin/projects/loss-reasons?active=true') return Promise.resolve({ data: LOSS_REASONS });
      return Promise.resolve({ data: [] });
    });
    current = automatic();
    renderProjects(
      <>
        <ProjectDetailPage />
        <Link to={`/projects/${OTHER_ID}`}>Open the other project</Link>
      </>,
      { path: `/projects/${PROJECT_ID}`, pattern: '/projects/:id' },
    );
    await screen.findByRole('heading', { name: /Warehouse fit-out/ });
    await saveOverride();
    await waitFor(() => expect(patchSpy).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('link', { name: 'Open the other project' }));
    await screen.findByRole('heading', { name: /Office move/ });
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.getByRole('heading', { name: /Office move/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Warehouse fit-out/ })).toBeNull();
    expect(screen.queryByText(en('value.edit.automaticValuesOff'))).toBeNull();
  });

  it('clears the note once computed values are back, and gives the focus to it again when they are turned off again', async () => {
    patchSpy.mockRejectedValueOnce(OFF());
    await renderHeader(automatic());
    current = { ...detail({ value: MANUAL }), version: 3 };
    await saveOverride();
    expect(await screen.findByText(en('value.edit.automaticValuesOff'))).toBeInTheDocument();
    // Turned on again: the next answer of the project carries its computed value.
    patchSpy.mockResolvedValueOnce({ data: { ...automatic(), version: 4, description: 'Second floor' } });
    const saveDescription = async (more: string): Promise<void> => {
      await userEvent.click(screen.getByRole('button', { name: core('common.inlineEdit.edit', { field: en('overview.description') }) }));
      await userEvent.type(screen.getByLabelText(en('overview.description')), more);
      await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
    };
    await saveDescription(' Second floor');
    await waitFor(() => expect(pencil()).toBeInTheDocument());
    expect(screen.queryByText(en('value.edit.automaticValuesOff'))).toBeNull();
    // Turned off again elsewhere, seen by another save: nothing was refused, so the old note stays away.
    patchSpy.mockResolvedValueOnce({ data: { ...detail({ value: MANUAL }), version: 5, description: 'Third floor' } });
    await saveDescription(' Third floor');
    await waitFor(() => expect(screen.queryByRole('button', { name: core('common.inlineEdit.edit', { field: en('field.valueAmount') }) })).toBeNull());
    expect(screen.queryByText(en('value.edit.automaticValuesOff'))).toBeNull();
    // On, and off again while the override is saved: the same note, said again where the focus goes.
    patchSpy.mockResolvedValueOnce({ data: { ...automatic(), version: 6 } });
    await saveDescription(' Fourth floor');
    await waitFor(() => expect(pencil()).toBeInTheDocument());
    patchSpy.mockRejectedValueOnce(OFF());
    current = { ...detail({ value: MANUAL }), version: 7 };
    pencil().focus();
    await saveOverride();
    await screen.findByText(en('value.edit.automaticValuesOff'));
    await waitFor(() => expect(noticeGroup()).toHaveFocus());
  });

  it('keeps the draft and shows the newer project when another editor saved first', async () => {
    patchSpy.mockRejectedValue(new ApiError(409, { error: { code: 'PROJECT_CHANGED', message: 'Changed.' } }));
    await renderHeader(automatic());
    current = { ...overridden(), version: 4 };
    await userEvent.click(pencil());
    await userEvent.click(mode('manual'));
    await userEvent.click(screen.getByRole('button', { name: core('common.action.save') }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en('inlineEdit.conflict'));
    expect(mode('manual')).toBeChecked();
    expect(screen.getByLabelText(en('value.edit.amount'))).toHaveValue('12500.00');
    // The newer version is on screen behind the draft: the next Save is made against it.
    expect(getSpy.mock.calls.filter(([path]) => String(path).startsWith(DETAIL_PATH) && !String(path).slice(DETAIL_PATH.length).startsWith('/'))).toHaveLength(2);
  });
});
