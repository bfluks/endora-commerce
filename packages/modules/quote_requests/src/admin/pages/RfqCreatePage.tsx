import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, EyeOff, Plus, RotateCw, Trash2 } from 'lucide-react';
import {
  ApiError,
  apiClient,
  cn,
  productVisibilityLineRefusalOf,
  readReturnTo,
  refusedLineKeys,
  useAdminName,
  useAuth,
  withReturnTo,
} from '@endora-commerce/admin-kit/lib';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Combobox,
  FormField,
  Input,
  Label,
  PageHeader,
  TableCell,
  TableHead,
  TableRow,
  Textarea,
  DecimalInput,
} from '@endora-commerce/admin-kit/ui';
import {
  CustomFieldValuesPanel,
  customFieldErrorsOf,
  LineGroupsEditor,
  ProductBrowserDialog,
  ProductBrowserTrigger,
  NoFixedPriceMarker,
  ProductPicker,
  parsePositiveInt,
  productDisplayName,
  StickyFormActions,
  useConfirmDialog,
  type LineGroupsEditorLineSlots,
  type ProductBrowserItem,
  type ProductBrowserPick,
  type ProductBrowserRules,
} from '@endora-commerce/admin-kit/components';
import { sameMembers, useStableValue } from '../lines/use-stable-value.js';
import { useTranslation, useTranslationContext } from '@endora-commerce/admin-kit/i18n';
import { AdminZone } from '@endora-commerce/admin-kit/zones';
import { createPricePrefillQueue, type PricePrefillQueue } from '../lib/price-prefill-queue';
import { resolveCustomerPriceChunk } from '../reference-view.js';
import { SectionSummary, sectionTotals, useQuoteLineGroupLabels, useSectionSummaryText } from '../line-groups.js';
import { quoteNet } from '../quote-totals.js';
import { useRfqNumberFormat } from '../number-format.js';
import { createValidity } from '../validity.js';
import { SHARE_FAILED_CODE, shareRefusalOf, type ShareRefusal } from '../share-refusal.js';
import { baseQuoteShareSentence, shareConfirmMessage, shareCustomerName } from '../share-confirm.js';
import { StickyFormActionsRoom } from '../components/StickyFormActionsRoom.js';
import { BaseQuoteChoice } from '../components/BaseQuoteChoice.js';
import { LINK_MARK, LinkedSentence } from '../components/linked-sentence.js';
import { rfqStatusLabels } from '../lib/labels.js';
import type { RfqDetailArrival } from './rfq-page-notice.js';
import { contactChoosable } from '../parties.js';
import { LineCatalogStatus, LineTableScroll } from '../lines/QuoteLinesReadTable.js';
import { LineIdentityCell, LineMoveControls } from '../lines/LineIdentityCell.js';
import { LineAttributeCells, LineAttributeHeads } from '../lines/LineAttributeCells.js';
import { LineDescriptionField } from '../lines/LineDescriptionField.js';
import { LineTexts } from '../lines/LineTexts.js';
import { SeparatorRow, useSeparatorMoveLabels } from '../lines/SeparatorRow.js';
import { KindSummary } from '../lines/KindSummary.js';
import { AccessorySuggestions, type AccessoryAddition } from '../lines/AccessorySuggestions.js';
import { useAccessorySuggestions } from '../lines/useAccessorySuggestions.js';
import { useLineCatalog } from '../lines/useLineCatalog.js';
import {
  arrangedLike,
  draftToBody,
  insertSeparator,
  isSeparatorDraft,
  placeSeparators,
  renameSeparator,
  separatorTitleError,
  type EditorRow,
  type SeparatorDraft,
} from '../lines/separators.js';
import {
  FOCUS_CLEARS_STICKY_BARS,
  LINE_NUMBER_FIELD,
  STICKY_ACTIONS_CELL,
  STICKY_DETAIL_CONTENT,
  STICKY_END_BEFORE_ACTIONS_CELL,
  STICKY_SPAN_EDIT_CONTENT,
  STICKY_START_CELL,
} from '../lines/sticky-columns.js';
import { focusFirstInvalidField, lineRefusalsOf } from '../lines/line-refusals.js';
import { usePartyCandidates } from '../party-candidates.js';
import { BranchPicker, ContactSelect, PayerSelect, PayerSummary, type ChosenBranch } from '../components/PartyFields.js';
import {
  ERROR_CODES,
  lineAmountHalfUp,
  QUOTE_VALIDITY_DAYS_MAX,
  unitPriceDisplayText,
  adminQuoteRequestCreateDefaultsSchema,
  adminQuoteRequestDerivationDraftSchema,
  type AdminQuoteRequestCreateDefaults,
  type AdminQuoteRequestDerivationDraft,
  type BaseQuoteOnShare,
  type AdminQuoteRequestWarning,
  type OrganizationSalesChannelOption,
  type OrganizationSalesChannelsResponse,
  isUuidShape,
  OPEN_QUOTE_REQUEST_STATUSES,
  QUOTE_LINE_DESCRIPTION_MAX,
} from '@endora-commerce/contracts';

/** Whether a base quote is still open (Created from admin, Pending or Approved). */
const baseIsOpen = (status: string): boolean => (OPEN_QUOTE_REQUEST_STATUSES as readonly string[]).includes(status);

/**
 * Admin "create a Quote Request on behalf of a customer" (feature 008 US4).
 *
 * The backend endpoint `POST /api/v1/admin/quote-requests` already exists and
 * validates the org/customer/products; this page is the missing admin UI for
 * it. `specs/199-quote-request-parties/` T044: the customer is chosen branch
 * first — a branch search (`branch-search`) naming each match with its head
 * office — then the contact and the payer from the branch's party candidates.
 * Opened with `customerAccountId`, the customer's Organization is the branch
 * and the customer the contact.
 */

interface AdminCustomerListItem {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  organizationId: string | null;
  organizationName: string | null;
}

/**
 * One quote-request line (feature 145, FR-030). Keyed by its own `key`: one
 * product may be on several lines — in different groups, or twice in one
 * (feature 159, research N-31) — so the picker and the quick search offer a
 * product already a line again. `quantityInput` is kept as typed so an
 * invalid entry stays on screen, marked. `priceSource` says where the agreed
 * price came from: `manual` once the operator has typed in the field, after
 * which no prefill ever overwrites it (FR-033).
 */
interface LineRow {
  /** The line's identity — the grouping editor's, the price prefill's and the row's DOM ids. */
  key: string;
  /** Feature 159 — the group (a group draft's key) the line is in; `null` = ungrouped. */
  groupKey: string | null;
  productId: string;
  sku: string;
  name: string;
  quantityInput: string;
  agreedUnitPrice: string;
  /**
   * `copied` (`specs/219-quote-base-document/`): the agreed price carried from the base quote. Like a
   * typed one it is never prefilled over, until a channel of another currency clears it.
   */
  priceSource: 'resolved' | 'manual' | 'none' | 'copied';
  /**
   * `specs/202-product-visibility-rules/` (FR-043) — the product came with `noFixedPrice`: the
   * line shows the "no fixed price" marker while it has no agreed price above 0 (Q3).
   */
  noFixedPrice: boolean;
  /**
   * `specs/208-quote-line-editing/` (FR-001) — the representative's description of the line, as
   * typed; trimmed in the body, and left out when blank. A line carried from a base quote starts
   * with the base line's description and edits it like any other (`specs/219-quote-base-document/`
   * research R-13).
   */
  lineDescription: string;
  /**
   * `specs/219-quote-base-document/` (FR-004) — a line carried from the base quote: the line it
   * came from, and what the screen shows of it read-only and sends back unchanged. The server
   * copies the variant and the packaging from that line, so neither is sent.
   */
  carried?: CarriedLine;
}

interface CarriedLine {
  readonly baseLineId: string;
  /** The base line's variant: the line catalogue answers for it rather than for the product. */
  readonly variantId: string | null;
  readonly variantLabel: string | null;
  readonly packagingUnitName: string | null;
  readonly packagingUnitBaseQuantity: number | null;
  readonly lineNote: string | null;
}

/** The read of the base quote's derivation draft, when the screen was opened with one. */
type BaseDraftState =
  | { readonly status: 'none' }
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | { readonly status: 'notFound' }
  | { readonly status: 'ready'; readonly draft: AdminQuoteRequestDerivationDraft };

/** The editor's rows: the product lines and, among them, the separators (FR-020 – FR-022). */
type Row = EditorRow<LineRow>;

const isLine = (row: Row): row is LineRow => !isSeparatorDraft(row);

/**
 * Issue #3700 — a line as the editor is handed it: its price question's state on the line object
 * itself, so a price asked or answered redraws that line's row alone (the editor's rows are memoised
 * on the line). The same object while neither mark changes; the marks never reach the saved draft.
 */
type ShownLine = LineRow & { readonly priceResolving?: true; readonly priceFailed?: true };
type ShownRow = EditorRow<ShownLine>;

/** A line's typed quantity and price, parsed (FR-034). */
function parsedLineOf(row: LineRow): { row: LineRow; quantity: number | null; price: number | null; priceInvalid: boolean } {
  const price = parsePrice(row.agreedUnitPrice);
  return {
    row,
    quantity: parsePositiveInt(row.quantityInput),
    price,
    priceInvalid: row.agreedUnitPrice.trim() !== '' && price === null,
  };
}

/** `fn` applied to every product line of `rows`; separators kept as they are. */
function mapLines(rows: readonly Row[], fn: (row: LineRow) => LineRow): Row[] {
  return rows.map((row) => (isSeparatorDraft(row) ? row : fn(row)));
}

/** `map` without `key`; the same map when it has none. */
function withoutKey(map: ReadonlyMap<string, string>, key: string): ReadonlyMap<string, string> {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
}



/**
 * What another screen may hand this one in the query string when it opens it
 * (feature 143, US10) — all of it optional, and none of it interpreted:
 *
 * - `originType` + `originId`: where the request is being created from. Sent
 *   on the create request as `origin` and otherwise unread. A pair that is not
 *   well-formed is dropped rather than sent, because the request would be
 *   refused for it.
 * - `organizationId`, `customerAccountId`: what to preselect. The organization
 *   narrows the customer search; the customer arrives chosen.
 * - `returnTo`: a path inside this application to go back to — from the Back
 *   link, and after the request is created, when the id of the new request is
 *   handed over in the navigation state as `createdDocument`.
 */
interface OpenedWith {
  origin: { type: string; id: string } | null;
  /** `specs/219-quote-base-document/` — the quote this one is based on (`?baseQuoteId=`); `''` = none. */
  baseQuoteId: string;
  organizationId: string;
  customerAccountId: string;
  returnTo: string | null;
}

const ORIGIN_TYPE = /^[a-z][a-z0-9_]{0,63}$/;

function readOpenedWith(params: URLSearchParams): OpenedWith {
  const type = params.get('originType') ?? '';
  const id = params.get('originId') ?? '';
  return {
    origin: ORIGIN_TYPE.test(type) && isUuidShape(id) ? { type, id } : null,
    baseQuoteId: isUuidShape(params.get('baseQuoteId') ?? '') ? (params.get('baseQuoteId') ?? '') : '',
    organizationId: params.get('organizationId') ?? '',
    customerAccountId: params.get('customerAccountId') ?? '',
    // A path of this application only, by the kit's one rule (`readReturnTo`).
    returnTo: readReturnTo(params),
  };
}

/**
 * Feature 163 (FR-018, T155 §1.5c, security review M1) — the channels an
 * operator may raise the customer's request on: exactly the set the API accepts
 * (`createOnBehalf` refuses anything else with `422 RFQ_SALES_CHANNEL_NOT_ALLOWED`),
 * the Organization's own active channels. Never another active channel, nor the
 * system default: an Organization with no active channel of its own gets an
 * empty list, and the screen says so and sends nothing. The preselection is the
 * only choice when there is one, else none — the operator chooses.
 */
function channelChoices(
  assignment: Pick<OrganizationSalesChannelsResponse['data'], 'assignedSalesChannelIds' | 'options'>,
): { options: OrganizationSalesChannelOption[]; preselected: string } {
  const assigned = new Set(assignment.assignedSalesChannelIds);
  const options = assignment.options.filter((c) => c.active && assigned.has(c.id));
  return { options, preselected: options.length === 1 ? options[0]!.id : '' };
}

/**
 * The quote request's selectability rules for the picker and the quick search (Clarifications).
 * An archived product cannot be quoted (feature 163, owner decision P-3 → A): the browser offers
 * no Archived tab, and the quick search lists archived products refused with the reason, as the
 * order's does (owner decision RFQ-c → B).
 */
const RFQ_PRODUCT_RULES: ProductBrowserRules = {
  initialStatus: 'active',
  blockedTypes: ['grouped', 'bundle'],
  blockArchived: true,
};

/**
 * The create table's own columns: product, description, quantity, agreed price, actions. The
 * description has a column of its own: in the product cell, which is narrow and sticky below `md`,
 * a 390 px phone left it about 90 px.
 */
const BASE_COLUMN_COUNT = 5;

/** An agreed unit price of 0 or more with up to four decimal places, or `null` when the field holds none. */
function parsePrice(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  // As the price field reads it: digits and a decimal sign. `1e3` and `+5`, which `Number` takes, are
  // refused by the field and so by the save.
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && !/\.\d{4}\d*[1-9]/.test(trimmed) ? n : null;
}

/** A new line of `item` (a listed product, or a suggested accessory), at `quantity`. */
function productLine(
  item: Pick<ProductBrowserItem, 'id' | 'sku' | 'slug' | 'name' | 'noFixedPrice'>,
  groupKey: string | null,
  key: string,
  quantity = 1,
): LineRow {
  return {
    key,
    groupKey,
    productId: item.id,
    sku: item.sku,
    name: productDisplayName(item),
    quantityInput: String(quantity),
    agreedUnitPrice: '',
    priceSource: 'none',
    noFixedPrice: item.noFixedPrice === true,
    lineDescription: '',
  };
}

/** `specs/219-quote-base-document/` — a line of the derivation draft as a row of this screen. */
function carriedLine(line: AdminQuoteRequestDerivationDraft['lines'][number]): LineRow {
  return {
    key: `base-${line.baseLineId}`,
    groupKey: line.groupKey,
    productId: line.productId,
    sku: '',
    name: line.productName,
    quantityInput: String(line.quantity),
    agreedUnitPrice: line.agreedUnitPrice === null ? '' : String(line.agreedUnitPrice),
    priceSource: line.agreedUnitPrice === null ? 'none' : 'copied',
    noFixedPrice: false,
    // `specs/219-quote-base-document/` research R-13 — 208's description field holds it: edited,
    // trimmed and left out when blank, as on any line.
    lineDescription: line.lineDescription ?? '',
    carried: {
      baseLineId: line.baseLineId,
      variantId: line.variantId,
      variantLabel: line.variantLabel,
      packagingUnitName: line.packagingUnitName,
      packagingUnitBaseQuantity: line.packagingUnitBaseQuantity,
      lineNote: line.lineNote,
    },
  };
}

/**
 * `specs/219-quote-base-document/` research R-13 — the draft's lines with its separators among them,
 * each an ordinary separator draft of the editor, at the place the base had it (`lineIndex` counts
 * the lines of its section, as the server's placement does). A carried separator is a new one on
 * this quote, so it has no stored `id`.
 */
function carriedRows(draft: AdminQuoteRequestDerivationDraft, lines: readonly LineRow[]): Row[] {
  const placed = placeSeparators(
    lines,
    draft.separators.map((separator, index) => ({
      id: String(index),
      title: separator.title,
      groupId: separator.groupKey,
      lineIndex: separator.lineIndex,
      ordinal: index,
    })),
    (groupKey) => groupKey,
  );
  return placed.map((row): Row => {
    if (!isSeparatorDraft(row)) return row;
    const draftRow: SeparatorDraft = { kind: 'separator', key: `base-separator-${row.id}`, groupKey: row.groupKey, title: row.title };
    return draftRow;
  });
}

/**
 * `specs/202-product-visibility-rules/` Q3 — a marked line shows the marker only while it has no
 * agreed price above 0: none yet, 0, or a value that is not a price. Never anything else: the
 * marker decides no action (the share is `allPriced`'s alone).
 */
function showsNoFixedPrice(row: Pick<LineRow, 'noFixedPrice'>, price: number | null): boolean {
  return row.noFixedPrice && !(price !== null && price > 0);
}

/** The panel's starting bag: a new quote request has none. */
const EMPTY_VALUES: Record<string, unknown> = {};

export function RfqCreatePage(): ReactNode {
  const t = useTranslation('core');
  const { language, tPlural } = useTranslationContext();
  // The channel's name in the admin language, picked as every admin surface picks a name map (#2597).
  const adminName = useAdminName();
  const format = useRfqNumberFormat();
  // Feature 175 (FR-019, FR-039) — the request's custom fields, embedded in the
  // form: their bag travels as `customFieldValues` in the create and a refusal
  // is said at the field it names. Their definitions are `custom_fields:read`'s,
  // so without that code the panel is not shown and the create carries none.
  const { hasPermission } = useAuth();
  const canSeeCustomFields = hasPermission('custom_fields:read');
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, unknown>>({});
  const [customFieldErrors, setCustomFieldErrors] = useState<Record<string, string>>({});
  const tGroups = useTranslation('quote_requests');
  const separatorMoveLabels = useSeparatorMoveLabels<Row>();
  const groupLabels = useQuoteLineGroupLabels();
  const summaryText = useSectionSummaryText();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Read once: what the page was opened with does not change under the form.
  const [openedWith] = useState(() => readOpenedWith(searchParams));
  // `specs/219-quote-base-document/` (FR-002, FR-004) — opened with a base quote: its derivation
  // draft prefills the form. Nothing is stored until the operator saves.
  const [baseDraft, setBaseDraft] = useState<BaseDraftState>(() =>
    openedWith.baseQuoteId !== '' ? { status: 'loading' } : { status: 'none' },
  );
  const [baseAttempt, setBaseAttempt] = useState(0);
  const draftReady = baseDraft.status === 'ready' ? baseDraft.draft : null;
  /** What the share of the new quote does to the base; `null` while no choice is offered. */
  const [baseChoice, setBaseChoice] = useState<BaseQuoteOnShare | null>(null);
  /** A channel of another currency cleared the copied prices: said once, in a status line. */
  const [pricesCleared, setPricesCleared] = useState(false);

  /** The origin handed on to `quote_request.create.origin`, where the module that owns it names the record. */
  const originZoneProps = useMemo(
    () => (openedWith.origin ? { originType: openedWith.origin.type, originId: openedWith.origin.id } : null),
    [openedWith.origin],
  );

  // `specs/199-quote-request-parties/` T044 (FR-001, FR-003, FR-004) — the branch first, found by
  // name or tax ID with its head office (branch search); then its contact and its payer, read
  // together from the branch's party candidates. The branch decides everything below it, so it is
  // the first choice (Tesler: the payer and the contacts are derived, not typed).
  const [branch, setBranch] = useState<ChosenBranch | null>(() =>
    isUuidShape(openedWith.organizationId)
      ? { organizationId: openedWith.organizationId, name: '', taxId: null, rootName: null }
      : null,
  );
  const [contactId, setContactId] = useState('');
  const [payerId, setPayerId] = useState('');
  /** Opened with a customer who belongs to no Organization: said, and nothing can be sent. */
  const [openedWithoutOrg, setOpenedWithoutOrg] = useState(false);

  // Opened with a customer already chosen: read the row once — its Organization is the branch and
  // the customer the contact, unless the operator has chosen meanwhile.
  useEffect(() => {
    if (!openedWith.customerAccountId) return undefined;
    let alive = true;
    void apiClient
      .get<{ data: AdminCustomerListItem }>(`/api/v1/admin/customers/${openedWith.customerAccountId}`)
      .then((res) => {
        if (!alive) return;
        const row = res.data;
        if (!row.organizationId) {
          setOpenedWithoutOrg(true);
          return;
        }
        const organizationId = row.organizationId;
        setBranch((current) => current ?? { organizationId, name: row.organizationName ?? '', taxId: null, rootName: null });
        setContactId((current) => (current === '' ? row.id : current));
      })
      .catch(() => {
        // Left unchosen; the branch search still finds the customer's branch.
      });
    return (): void => {
      alive = false;
    };
  }, [openedWith.customerAccountId]);

  // Feature 163 (T155 §1.5c) — the channel the request is raised on, chosen
  // among the customer's Organization's active channels. Empty options: the
  // Organization has no active channel, and nothing is sent. While they are
  // being read nothing can be sent either: until the answer is in, the screen
  // cannot tell an Organization whose channels it will offer from one it cannot.
  // When the read fails or is refused (a network error, a server error) the
  // screen says so with a retry and nothing is sent: the server checks the
  // channel even when none is named (owner decision 2026-10-29 "A"), so a blind
  // request would only be refused, or land on a channel nobody chose. The alert
  // stays while a retry is in flight, its button inert.
  const [channelOptions, setChannelOptions] = useState<OrganizationSalesChannelOption[] | null>(null);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [channelsFailed, setChannelsFailed] = useState(false);
  const [channelsAttempt, setChannelsAttempt] = useState(0);
  const [salesChannelId, setSalesChannelId] = useState('');
  // The Organization the options and the choice were read for: until the new
  // customer's channels are in, the previous customer's channel is no channel.
  const [channelsFor, setChannelsFor] = useState('');
  const organizationId = branch?.organizationId ?? '';
  const chosenChannelId = organizationId !== '' && channelsFor === organizationId ? salesChannelId : '';
  const channelRef = useRef(chosenChannelId);
  useEffect(() => {
    channelRef.current = chosenChannelId;
  });
  const channelsReadFor = useRef('');
  useEffect(() => {
    // A retry keeps the failure on screen until it is answered; a new Organization starts afresh.
    if (channelsReadFor.current !== organizationId) {
      channelsReadFor.current = organizationId;
      setChannelsFailed(false);
    }
    setChannelOptions(null);
    setSalesChannelId('');
    setChannelsFor('');
    setChannelsLoading(Boolean(organizationId));
    if (!organizationId) return undefined;
    let alive = true;
    void apiClient
      .get<OrganizationSalesChannelsResponse>(`/api/v1/admin/organizations/${organizationId}/sales-channels`)
      .then((res) => {
        if (!alive) return;
        if (!Array.isArray(res.data?.options)) {
          setChannelsFailed(true);
          return;
        }
        const { options, preselected } = channelChoices(res.data);
        setChannelsFailed(false);
        setChannelOptions(options);
        setSalesChannelId(preselected);
        setChannelsFor(organizationId);
      })
      .catch(() => {
        if (alive) setChannelsFailed(true);
      })
      .finally(() => {
        if (alive) setChannelsLoading(false);
      });
    return (): void => {
      alive = false;
    };
  }, [organizationId, channelsAttempt]);
  // The branch's payers and contacts, re-read on the chosen channel (a payer link may hold on one
  // channel only). Until they are in, nothing can be sent: the payer rule cannot be judged.
  const candidates = usePartyCandidates({ organizationId, salesChannelId: chosenChannelId });
  const ready = candidates.status === 'ready' && candidates.organizationId === organizationId ? candidates.data : null;
  // Checkpoint B D-5: while the next answer is read (a channel was chosen), the fields keep the last
  // answer for this branch, marked busy, so nothing jumps under the pointer. Only `ready` is judged
  // and sent.
  const shown =
    ready ??
    (candidates.status === 'loading' && candidates.last !== null && candidates.last.organizationId === organizationId
      ? candidates.last.data
      : null);
  // Checkpoint B CR-2: whether the operator chose the contact and the payer, or the screen did. Each
  // answer has its own preset (R3-R1, US1-3, US1-3a): a payer the screen preset follows the next
  // answer; one the operator picked stays while it is still offered. A pick the answer drops is
  // said in the status line, never dropped in silence.
  const contactPickedRef = useRef(false);
  const payerPickedRef = useRef(false);
  const partiesRef = useRef({ contactId, payerId });
  useEffect(() => {
    partiesRef.current = { contactId, payerId };
  });
  /** Catalogue keys of the picks the last answer dropped (D-5). */
  const [partiesNotices, setPartiesNotices] = useState<Array<'parties.contact.reset' | 'parties.payer.reset'>>([]);
  const pickContact = (next: string): void => {
    contactPickedRef.current = true;
    setContactId(next);
  };
  /** Checkpoint B D-3: the contact is marked invalid only once the operator left it unchosen. */
  const [contactTouched, setContactTouched] = useState(false);
  const pickPayer = (next: string): void => {
    payerPickedRef.current = true;
    setPayerId(next);
  };
  useEffect(() => {
    if (ready === null) return;
    const current = partiesRef.current;
    const notices: Array<'parties.contact.reset' | 'parties.payer.reset'> = [];
    if (!ready.contacts.some((c) => c.customerAccountId === current.contactId && contactChoosable(c.eligibility, false))) {
      if (contactPickedRef.current && current.contactId !== '') {
        notices.push('parties.contact.reset');
        setContactTouched(true);
      }
      contactPickedRef.current = false;
      setContactId('');
    }
    if (!(payerPickedRef.current && ready.candidates.some((c) => c.organizationId === current.payerId))) {
      if (payerPickedRef.current && current.payerId !== '') notices.push('parties.payer.reset');
      payerPickedRef.current = false;
      setPayerId(ready.preset ?? '');
    }
    setPartiesNotices(notices);
    // A branch opened by id is named once its candidates are in.
    setBranch((current) =>
      current !== null && current.organizationId === ready.branch.organizationId && (current.name === '' || current.rootName === null)
        ? {
            organizationId: current.organizationId,
            name: ready.branch.name,
            taxId: ready.branch.taxId,
            rootName: ready.branch.isRoot ? null : (ready.root?.name ?? null),
          }
        : current,
    );
  }, [ready]);
  const chosenContact = ready?.contacts.find((c) => c.customerAccountId === contactId) ?? null;
  const chosenPayer = ready?.candidates.find((c) => c.organizationId === payerId) ?? null;
  /** What the fields show: the fresh answer, or the last one while the next is read. */
  const shownContact = shown?.contacts.find((c) => c.customerAccountId === contactId) ?? null;
  // D-3: no account of the branch may receive the quote, so "choose the contact" cannot be done:
  // the field and the gate say there is none, and how to get one.
  const noContactChoosable = shown !== null && !shown.contacts.some((c) => contactChoosable(c.eligibility, false));
  const contactMissingText = noContactChoosable ? 'parties.contact.noneHelp' : 'parties.contact.required';
  const shownPayer = shown?.candidates.find((c) => c.organizationId === payerId) ?? null;
  /** The buyer the prices and the share question are for: the branch and its chosen contact. */
  const customer = useMemo(
    () =>
      chosenContact !== null && organizationId !== ''
        ? {
            id: chosenContact.customerAccountId,
            organizationId,
            firstName: chosenContact.name ?? '',
            lastName: '',
            email: chosenContact.email,
          }
        : null,
    [chosenContact, organizationId],
  );
  /**
   * The buyer the agreed prices are asked for: the contact the fields show, so it holds while the
   * candidates are read again for a new channel (they keep the last answer meanwhile, D-5). Taken
   * from `customer`, it went `null` for that read, which cleared every resolved price and asked
   * each again for the same buyer and channel (`specs/208-quote-line-editing/` H3: the line
   * catalogue's read on the channel change made that gap reach the screen in tests too).
   */
  const pricingContactId = shownContact?.customerAccountId ?? null;
  const pricingBuyer = useMemo(
    () => (pricingContactId !== null && organizationId !== '' ? { id: pricingContactId, organizationId } : null),
    [pricingContactId, organizationId],
  );
  const chooseBranch = (next: ChosenBranch | null): void => {
    setBranch(next);
    setContactId('');
    setPayerId('');
    contactPickedRef.current = false;
    payerPickedRef.current = false;
    setPartiesNotices([]);
    setContactTouched(false);
  };

  // After a create the answer warned about: the request exists, the operator reads the warning.
  // `specs/192-quote-request-draft-share/` (FR-020, US2 #8) — after *Create and share*
  // (`viaShare`) nothing was shared: the operator may open the quote or share it anyway.
  const [created, setCreated] = useState<{
    id: string;
    businessId?: string | undefined;
    version: number;
    warnings: AdminQuoteRequestWarning[];
    viaShare: boolean;
    /** The validity the create sent, as the share question words it — the field may change after. */
    confirmDays: number | null | undefined;
  } | null>(null);
  // `specs/208-quote-line-editing/` — the editor's rows: product lines and separators, one list, so
  // drag, keyboard and *Move to group* move both (FR-022). `lines` are its product lines.
  const [rows, setRows] = useState<Row[]>([]);
  const lines = useMemo(() => rows.filter(isLine), [rows]);
  const [browserOpen, setBrowserOpen] = useState(false);
  // Feature 159 — the new quote's groups, and where the browser's products go:
  // a group's *Add product* opens it for that group, the page's own controls
  // add to Ungrouped.
  const [groups, setGroups] = useState<Array<{ key: string; name: string }>>([]);
  const [addTarget, setAddTarget] = useState<string | null>(null);
  const groupCounter = useRef(0);
  const itemsId = useId();
  const partiesId = useId();
  const [headerNote, setHeaderNote] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('');
  /**
   * `specs/192-quote-request-draft-share/` (FR-031) — the store's default days
   * prefill the field until the operator touches it. A failed read leaves the
   * field empty and the screen usable, worded as the store's default the server
   * applies; every state is {@link createValidity}'s.
   */
  const [validityTouched, setValidityTouched] = useState(false);
  const [defaultDays, setDefaultDays] = useState<{ status: 'loading' | 'ready' | 'failed'; days: number | null }>({
    status: 'loading',
    days: null,
  });
  useEffect(() => {
    let alive = true;
    apiClient
      .get<{ data: AdminQuoteRequestCreateDefaults }>('/api/v1/admin/quote-requests/create-defaults')
      .then((res) => {
        if (!alive) return;
        // 0 is no deadline, as `null` is (the server already answers 0 as `null`).
        // A reply the contract does not describe says nothing about the default:
        // it is worded as the store's default, as a failed read is.
        const days: unknown = (res?.data as { validityDays?: unknown } | undefined)?.validityDays;
        const parsed = adminQuoteRequestCreateDefaultsSchema.safeParse({ validityDays: days === 0 ? null : days });
        setDefaultDays(parsed.success ? { status: 'ready', days: parsed.data.validityDays } : { status: 'failed', days: null });
      })
      .catch(() => {
        if (alive) setDefaultDays({ status: 'failed', days: null });
      });
    return (): void => {
      alive = false;
    };
  }, []);
  // Derived, not copied into the field: a late answer never overwrites what the
  // operator typed, because once touched the typed value is the one shown.
  const validity = createValidity(defaultDays, validityTouched, expiresInDays);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);
  /**
   * Set on the first click, before the share question is awaited
   * (`busy` waits for the answer, so no spinner shows while it is open): a second
   * click that lands before the dialog renders starts nothing.
   */
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * `specs/202-product-visibility-rules/` (FR-041) — the lines the last create was refused for
   * (`PRODUCT_NOT_IN_VISIBILITY_CATEGORY`), by key. The sentence is `error`'s; these mark the
   * rows, and while one is still on the form the request is not offered again.
   */
  const [refusedKeys, setRefusedKeys] = useState<ReadonlySet<string>>(() => new Set());
  /**
   * The server's sentence of that refusal, apart from `error`: it goes once no marked line is on
   * the form, while any other refusal stays.
   */
  const [refusalMessage, setRefusalMessage] = useState<string | null>(null);
  /**
   * `specs/208-quote-line-editing/` (US1-5) — a refused create's word on a line's description or on
   * a separator, by row key; each goes when its row is edited, all of them on the next create.
   */
  const [descriptionErrors, setDescriptionErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [separatorErrors, setSeparatorErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** The line whose quantity field takes the focus once the refused create has settled. */
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirmDialog();

  // `specs/219-quote-base-document/` — read the base's derivation draft and prefill the form from it,
  // once. A 404 (unknown, or out of reach: one answer) shows no form; another failure keeps the form
  // unsavable, with a retry.
  const baseApplied = useRef(false);
  useEffect(() => {
    if (openedWith.baseQuoteId === '') return undefined;
    let alive = true;
    setBaseDraft({ status: 'loading' });
    apiClient
      .get<{ data: unknown }>(`/api/v1/admin/quote-requests/${openedWith.baseQuoteId}/derivation-draft`)
      .then((res) => {
        if (!alive) return;
        const parsed = adminQuoteRequestDerivationDraftSchema.safeParse(res?.data);
        if (!parsed.success) {
          console.error('[quote_requests] the derivation draft answered a shape the contract does not describe', { issues: parsed.error.issues });
          setBaseDraft({ status: 'failed' });
          return;
        }
        const draft = parsed.data;
        if (!baseApplied.current) {
          baseApplied.current = true;
          const carried = carriedRows(draft, draft.lines.map(carriedLine));
          setBranch({ organizationId: draft.organizationId, name: '', taxId: null, rootName: null });
          if (draft.customerAccountId !== null) {
            contactPickedRef.current = true;
            setContactId(draft.customerAccountId);
          }
          if (draft.payerOrganizationId !== null) {
            payerPickedRef.current = true;
            setPayerId(draft.payerOrganizationId);
          }
          setHeaderNote(draft.headerNote ?? '');
          setGroups(draft.groups.map((group) => ({ key: group.key, name: group.name })));
          rowsRef.current = carried;
          setRows(carried);
          setBaseChoice(draft.baseQuoteOnShareDefault);
        }
        setBaseDraft({ status: 'ready', draft });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setBaseDraft(error instanceof ApiError && error.status === 404 ? { status: 'notFound' } : { status: 'failed' });
      });
    return (): void => {
      alive = false;
    };
  }, [openedWith.baseQuoteId, baseAttempt]);

  // The draft's channel, once the branch's channels are in and still one of them: chosen for the
  // operator. A channel the draft dropped (`null`) leaves the existing choice to the operator.
  const baseChannelApplied = useRef(false);
  useEffect(() => {
    if (baseChannelApplied.current || draftReady === null || draftReady.salesChannelId === null) return;
    if (channelsFor !== organizationId || channelOptions === null) return;
    baseChannelApplied.current = true;
    if (channelOptions.some((c) => c.id === draftReady.salesChannelId)) setSalesChannelId(draftReady.salesChannelId);
  }, [draftReady, channelsFor, organizationId, channelOptions]);

  // ---- agreed-price prefill (FR-031…FR-033, research R-11)
  //
  // Every question goes through one queue, which batches them (issue #3742): the
  // lines asked together go in one call of up to 200 lines, at most two calls in
  // flight, and an answer is applied, by line key, only while it is still the
  // line's question. The answer is
  // also refused here when the line's price has been typed by hand in the
  // meantime — the operator may type one while its question is in flight.
  const queueRef = useRef<PricePrefillQueue | null>(null);
  const [resolving, setResolving] = useState<ReadonlySet<string>>(() => new Set());
  const markResolving = useCallback((key: string, on: boolean): void => {
    setResolving((prev) => {
      if (prev.has(key) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  // Issue #3742 — the lines whose price could not be loaded (retries spent, or refused): said
  // on the line with *Try again*, never taken for "no price yet". Any new question clears it.
  const [priceFailed, setPriceFailed] = useState<ReadonlySet<string>>(() => new Set());
  const markPriceFailed = useCallback((key: string, on: boolean): void => {
    setPriceFailed((prev) => {
      if (prev.has(key) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  useEffect(() => {
    const queue = createPricePrefillQueue({
      fetch: async (batch) => {
        // Feature 160 — the price explanation, through the quote detail page's chunk call
        // (issue #943), naming the Organization beside the customer account. A failure
        // rejects, for the queue to retry; the answers come back by line key.
        const answers = await resolveCustomerPriceChunk(
          {
            customerAccountId: batch.buyer.customerId,
            organizationId: batch.buyer.organizationId,
            salesChannelId: batch.buyer.salesChannelId ?? null,
          },
          batch.lines,
        );
        return new Map([...answers].map(([key, price]) => [key, price?.amount ?? null]));
      },
      onFailure: (key) => {
        markResolving(key, false);
        markPriceFailed(key, true);
      },
      onResult: (key, amount) => {
        markResolving(key, false);
        setRows((prev) =>
          mapLines(prev, (row) =>
            row.key === key && row.priceSource !== 'manual'
              ? {
                  ...row,
                  // The resolver's unit price, unrounded (owner ruling of 2026-10-25).
                  agreedUnitPrice: amount === null ? '' : unitPriceDisplayText(amount),
                  priceSource: amount === null ? 'none' : 'resolved',
                }
              : row,
          ),
        );
      },
    });
    queueRef.current = queue;
    return (): void => {
      queue.dispose();
      queueRef.current = null;
    };
  }, [markResolving, markPriceFailed]);

  /** Ask for a line's price, when it may be prefilled at all; otherwise drop any question it had. */
  const prefill = useCallback(
    (row: Pick<LineRow, 'key' | 'productId' | 'quantityInput' | 'priceSource'>, cust: { id: string; organizationId: string } | null): void => {
      const queue = queueRef.current;
      if (!queue) return;
      // A failure answered the line's previous question; whatever it asks now, it is no longer said.
      markPriceFailed(row.key, false);
      const quantity = parsePositiveInt(row.quantityInput);
      // No channel settled yet, no price: a request is never sent without one
      // (owner decision 2026-10-29 "A"), so a channel-less price would answer nothing.
      if (row.priceSource === 'manual' || row.priceSource === 'copied' || quantity === null || !cust?.organizationId || channelRef.current === '') {
        queue.forget(row.key);
        markResolving(row.key, false);
        return;
      }
      queue.request({
        key: row.key,
        productId: row.productId,
        quantity,
        customerId: cust.id,
        organizationId: cust.organizationId,
        // Feature 163 — priced on the channel the request is raised on.
        salesChannelId: channelRef.current,
      });
      markResolving(row.key, true);
    },
    [markResolving, markPriceFailed],
  );

  // A customer change (including the one the page was opened with) clears every
  // price not typed by hand and asks again for the new customer — a previous
  // customer's price never stays on as if it were this one's (research R-11).
  // A channel change does the same (feature 163): a price answers one channel.
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  });
  const pricedForRef = useRef<string | null>(null);
  // `specs/219-quote-base-document/` (research R-08) — a copied price holds while the channel's
  // currency is the base's; a channel of another currency clears it, and that is said.
  // On the base's own channel the quote keeps the base's currency, whatever that channel's default.
  const onBaseChannel = draftReady !== null && draftReady.salesChannelId !== null && chosenChannelId === draftReady.salesChannelId;
  const channelCurrency = onBaseChannel
    ? draftReady.currency
    : (channelOptions?.find((c) => c.id === chosenChannelId)?.defaultCurrency ?? null);
  const copiedPricesHold = draftReady === null || channelCurrency === null || channelCurrency === draftReady.currency;
  useEffect(() => {
    // Identity and organization, not the object: re-reading the same customer is no change.
    const key = `${pricingBuyer?.id ?? ''}:${pricingBuyer?.organizationId ?? ''}:${chosenChannelId}`;
    if (pricedForRef.current === key) return;
    pricedForRef.current = key;
    // A price not typed by hand answers the previous buyer or channel: cleared. A copied one stays
    // while the channel's currency is the base's.
    const clears = (row: LineRow): boolean =>
      row.priceSource !== 'manual' && !(row.priceSource === 'copied' && copiedPricesHold) && row.agreedUnitPrice !== '';
    const cleared = (row: LineRow): LineRow => (clears(row) ? { ...row, agreedUnitPrice: '', priceSource: 'none' } : row);
    const clearedCopied = rowsRef.current.some((row) => isLine(row) && row.priceSource === 'copied' && clears(row));
    // The prefill below reads the cleared rows: a copied price cleared here is asked for again.
    rowsRef.current = mapLines(rowsRef.current, cleared);
    // Functional: a price answer queued in the same tick is kept.
    setRows((prev) => (prev.some((row) => isLine(row) && clears(row)) ? mapLines(prev, cleared) : prev));
    if (clearedCopied) setPricesCleared(true);
    for (const row of rowsRef.current) if (isLine(row)) prefill(row, pricingBuyer);
  }, [pricingBuyer, chosenChannelId, prefill, copiedPricesHold]);

  /**
   * Append products as lines, in the order given — a product already a line
   * included: it becomes a line of its own (feature 159, research N-31). A pick
   * of the browser brings its quantity (`specs/208-quote-line-editing/` FR-012).
   *
   * `rowsRef` is advanced at once, so a second add landing before the next
   * render sees the first one's lines, and exactly the rows appended are
   * prefilled. The prefill stays out of the `setRows` updater, which StrictMode
   * runs twice. A browser confirm is applied once (`browserConfirmed`), so two
   * confirms landing in one tick do not add their products twice.
   *
   * The batch is then asked for its accessories (FR-017), shown in the panel of
   * the section it went into. A line added from that panel comes through
   * {@link addAccessory}, which asks nothing: suggestions go one level deep.
   */
  const lineCounter = useRef(0);
  const nextLineKey = (): string => `line-${(lineCounter.current += 1)}`;
  const suggestions = useAccessorySuggestions();
  const appendLines = (products: ReadonlyArray<ProductBrowserItem | ProductBrowserPick>, groupKey: string | null = null): void => {
    const added = products.map((p) =>
      productLine(p, groupKey, nextLineKey(), 'quantity' in p && typeof p.quantity === 'number' ? p.quantity : 1),
    );
    if (added.length === 0) return;
    rowsRef.current = [...rowsRef.current, ...added];
    setRows((prev) => [...prev, ...added]);
    for (const row of added) prefill(row, pricingBuyer);
    suggestions.suggest(
      added.map((row) => ({ productId: row.productId, name: row.name, key: row.key })),
      { scope: groupKey },
    );
  };

  /**
   * FR-018 — an accessory chosen in the panel: a line of its own, with its quantity, right after
   * the first suggester's line and in that line's group, wherever that line is now; when that line
   * is gone, at the end of the section the batch went into.
   */
  const addAccessory = ({ accessory, quantity, firstSuggester }: AccessoryAddition): void => {
    const scope = suggestions.scope;
    const fallbackGroup = scope !== null && groups.some((group) => group.key === scope) ? scope : null;
    // The suggestion carries no `noFixedPrice`: the line is not marked (the marker refuses nothing).
    const row = productLine(accessory, fallbackGroup, nextLineKey(), quantity);
    // A functional update: a price answer queued but not rendered yet is kept, not overwritten by
    // an array built from the last render.
    const place = (prev: readonly Row[]): Row[] => {
      const at = prev.findIndex((candidate) => isLine(candidate) && candidate.key === firstSuggester.key);
      return at >= 0
        ? [...prev.slice(0, at + 1), { ...row, groupKey: prev[at]!.groupKey }, ...prev.slice(at + 1)]
        : [...prev, row];
    };
    rowsRef.current = place(rowsRef.current);
    setRows(place);
    prefill(row, pricingBuyer);
  };

  // `specs/208-quote-line-editing/` (FR-020) — a separator, added at the end of its section with an
  // empty title that takes the focus; the title is required before the request can be created.
  const separatorCounter = useRef(0);
  const [focusSeparatorKey, setFocusSeparatorKey] = useState<string | null>(null);
  const addSeparator = (groupKey: string | null): void => {
    const key = `separator-${(separatorCounter.current += 1)}`;
    // Functional, as `addAccessory`: a queued price answer is not lost.
    rowsRef.current = insertSeparator(rowsRef.current, { key, groupKey });
    setRows((prev) => insertSeparator(prev, { key, groupKey }));
    setFocusSeparatorKey(key);
  };

  // A resolved price answers one quantity; once the quantity is not a valid one it
  // answers nothing, so it is cleared rather than left on screen as current
  // (FR-034 then marks the line). A hand-typed price is the operator's and stays.
  // A valid quantity asks again through `prefill`.
  const setQuantity = (key: string, quantityInput: string): void => {
    const row = lines.find((r) => r.key === key);
    const invalid = parsePositiveInt(quantityInput) === null;
    setRows((prev) =>
      mapLines(prev, (r) => {
        if (r.key !== key) return r;
        return invalid && r.priceSource === 'resolved'
          ? { ...r, quantityInput, agreedUnitPrice: '', priceSource: 'none' }
          : { ...r, quantityInput };
      }),
    );
    if (row) prefill({ ...row, quantityInput }, pricingBuyer);
  };

  // Typing a price makes it the operator's: it is never prefilled again (FR-033).
  const setPrice = (key: string, agreedUnitPrice: string): void => {
    setRows((prev) => mapLines(prev, (r) => (r.key === key ? { ...r, agreedUnitPrice, priceSource: 'manual' } : r)));
    queueRef.current?.forget(key);
    markResolving(key, false);
    markPriceFailed(key, false);
  };

  const setDescription = (key: string, lineDescription: string): void => {
    setRows((prev) => mapLines(prev, (r) => (r.key === key ? { ...r, lineDescription } : r)));
    setDescriptionErrors((prev) => withoutKey(prev, key));
  };

  /**
   * A line or a separator removed; focus goes to the next row of its section, else the previous
   * one, else the section's *Add products* (D: focus never falls to the page).
   */
  const removeRow = (key: string): void => {
    const removed = rows.find((r) => r.key === key);
    if (!removed) return;
    const section = sectionOf(removed.groupKey);
    const sectionRows = displayRows.filter((r) => sectionOf(r.groupKey) === section);
    const at = sectionRows.findIndex((r) => r.key === key);
    const neighbour = sectionRows[at + 1] ?? sectionRows[at - 1];
    setFocusAfterRemove(neighbour ? { row: neighbour.key } : { add: section });
    setRows((prev) => prev.filter((r) => r.key !== key));
    queueRef.current?.forget(key);
    markResolving(key, false);
    markPriceFailed(key, false);
  };

  /**
   * Issue #3742 — *Try again* on a line whose price could not be loaded: the line asks afresh.
   * The button gives way to the loading note, so focus moves to the line's price field — where
   * the operator may also type the price instead.
   */
  const retryPrice = (key: string, priceFieldId: string): void => {
    const row = rowsRef.current.find((r) => r.key === key);
    if (row && isLine(row)) prefill(row, pricingBuyer);
    document.getElementById(priceFieldId)?.focus();
  };
  const [focusAfterRemove, setFocusAfterRemove] = useState<{ row: string } | { add: string | null } | null>(null);
  // One confirm per opening of the browser (see `appendLines`).
  const browserConfirmed = useRef(false);
  const openBrowser = (target: string | null): void => {
    browserConfirmed.current = false;
    setAddTarget(target);
    setBrowserOpen(true);
  };

  // Every line is sent; a line with an invalid quantity or a price that is not
  // one blocks both actions rather than being dropped from the request
  // (FR-034). `specs/192-quote-request-draft-share/` (FR-013) — a line with no
  // price yet may be saved; only sharing needs every price (FR-026).
  const parsedLines = lines.map(parsedLineOf);
  const parsedByKey = new Map(parsedLines.map((l) => [l.row.key, l]));
  const linesSavable = parsedLines.every(
    (l) => l.quantity !== null && !l.priceInvalid && l.row.lineDescription.length <= QUOTE_LINE_DESCRIPTION_MAX,
  );
  // FR-020 — every separator needs a title of 1–120 characters before the request can be created.
  const separatorsValid = rows.every((row) => !isSeparatorDraft(row) || separatorTitleError(row.title) === null);
  const allPriced = parsedLines.every((l) => l.price !== null);
  // Issue #3742 — the unpriced lines whose price could not be loaded, as the gate and the status say.
  const failedPriceCount = parsedLines.filter((l) => l.price === null && priceFailed.has(l.row.key)).length;
  // R3-R1: no preset (several payer links) means no save until the operator picks the payer.
  const partiesChosen = customer !== null && chosenPayer !== null;
  // Exact decimal arithmetic (issue #417).
  const total = Number(
    quoteNet(
      parsedLines.flatMap((l) => (l.quantity !== null && l.price !== null ? [{ price: l.price, quantity: l.quantity }] : [])),
    ),
  );
  // Issue #2001 — the currency the server stamps on every line of the request: the chosen
  // channel's default (`line-currency.ts`). Until a channel is chosen there is none to say,
  // and the amount is said alone, as the section summaries say it.
  // `specs/219-quote-base-document/` — on the base's own channel, the base's currency (research R-08).
  const currency = channelCurrency;
  const money = useCallback(
    (amount: number): string => (currency === null ? format.amount(amount) : format.money(amount, currency)),
    [currency, format],
  );
  // Feature 159 — every group needs a name before the request can be created.
  const groupsNamed = groups.every((group) => group.name.trim() !== '');
  const channelChosen = !channelsLoading && !channelsFailed && channelOptions !== null && chosenChannelId !== '';
  const daysInvalid = validity.input.kind === 'invalid';
  // Until the default is known the question could not name the validity the share writes.
  const defaultPending = defaultDays.status === 'loading' && !validityTouched;
  const refusedOnForm = lines.some((row) => refusedKeys.has(row.key));
  // `specs/219-quote-base-document/` — opened with a base: nothing is saved before its draft is in.
  const baseSettled = baseDraft.status === 'none' || baseDraft.status === 'ready';
  const canSave =
    baseSettled &&
    partiesChosen &&
    lines.length > 0 &&
    linesSavable &&
    separatorsValid &&
    groupsNamed &&
    channelChosen &&
    !daysInvalid &&
    !refusedOnForm &&
    busy === null &&
    !created;
  const canShare = canSave && allPriced && !defaultPending;
  /** What the create sends as `expiresInDays`; absent = the store's default, applied by the server. */
  const daysPayload = validity.payload;
  // In display order: each group's rows, then the ungrouped ones. `draftToBody` maps them to the
  // body: the lines in that order, and each separator's `lineIndex` counted in the lines **sent**
  // before it in its section. Every line is sent (FR-034: an invalid one blocks the create rather
  // than being dropped), so no `sends` rule leaves one out.
  const knownGroups = useMemo(() => new Set(groups.map((group) => group.key)), [groups]);
  const displayRows = [
    ...groups.flatMap((group) => rows.filter((row) => row.groupKey === group.key)),
    ...rows.filter((row) => row.groupKey === null || !knownGroups.has(row.groupKey)),
  ];
  const body = draftToBody(displayRows, { groupKeys: groups.map((group) => group.key) });
  const orderedLines = body.lines.map((row) => parsedByKey.get(row.key)!);
  /** The separators in the order `separators` sends them: a refusal names them by that index. */
  const sentSeparatorKeys = displayRows.filter(isSeparatorDraft).map((row) => row.key);
  /** The section a row is shown in: its group's key, or `null` (ungrouped). */
  const sectionOf = (groupKey: string | null): string | null =>
    groupKey !== null && knownGroups.has(groupKey) ? groupKey : null;
  /** The first field of a row, focused when it is added or becomes a removed row's neighbour. */
  const firstFieldIdOf = (key: string): string =>
    rows.some((row) => row.key === key && isSeparatorDraft(row)) ? `${itemsId}-${key}-title` : `${itemsId}-${key}-qty`;
  const addProductsIdOf = (section: string | null): string => `${itemsId}-add-products-${section ?? 'ungrouped'}`;
  const addProductsButtonOf = (section: string | null): HTMLElement | null =>
    document.getElementById(addProductsIdOf(section))?.querySelector('button') ?? null;
  /** *Dismiss* in a section's suggestions returns focus to that section's *Add products*. */
  const addProductsRefOf = (section: string | null): { readonly current: HTMLElement | null } => ({
    get current(): HTMLElement | null {
      return addProductsButtonOf(section);
    },
  });
  /**
   * A section's adds — *Add products* (the browser, its picks landing here) and *Add separator* — and
   * the accessories suggested for what was just added here. The same names as on *Modify*.
   */
  const sectionAdds = (section: string | null): ReactNode => (
    <div className="space-y-2">
      <div className="flex flex-wrap items-start gap-2">
        <span id={addProductsIdOf(section)} className="contents">
          <ProductBrowserTrigger
            label={tGroups('quoteLines.picker.addProducts')}
            disabled={busy !== null}
            onOpen={(): void => openBrowser(section)}
          />
        </span>
        <Button variant="outline" disabled={busy !== null} onClick={(): void => addSeparator(section)}>
          <Plus aria-hidden="true" />
          {tGroups('quoteLines.separator.add')}
        </Button>
      </div>
      <AccessorySuggestions
        state={suggestions}
        lines={lines}
        scope={section}
        disabled={busy !== null}
        onAdd={addAccessory}
        returnFocusRef={addProductsRefOf(section)}
      />
    </div>
  );

  // `specs/208-quote-line-editing/` (FR-005 – FR-010, FR-027) — every line here is unsaved, so the
  // line catalogue is asked through `POST line-catalog` on the chosen channel; a channel change
  // asks again. It only decorates: the lines, prices and totals render without it.
  // A carried line is answered for the base line's variant, when the draft names one (R-13).
  const catalogLines = useMemo(
    () => lines.map((row) => ({ productId: row.productId, variantId: row.carried?.variantId ?? null })),
    [lines],
  );
  const catalog = useLineCatalog({
    unsavedLines: catalogLines,
    salesChannelId: chosenChannelId === '' ? null : chosenChannelId,
  });
  const columnCount = BASE_COLUMN_COUNT + catalog.columns.length;
  // FR-028 — the summary follows unsaved quantities and prices; a line whose kind has not been
  // answered yet counts as "not classified yet", never as Unclassified.
  const kindLines = parsedLines.flatMap((l) =>
    l.quantity === null
      ? []
      : [{ quantity: l.quantity, unitPrice: l.price, kindValue: catalog.entryOf(l.row.productId, l.row.carried?.variantId)?.kindValue }],
  );
  const productIdsOnLines = useMemo(() => [...new Set(lines.map((row) => row.productId))], [lines]);

  /** The base's outcome, as one more sentence of the share question (`null`: nothing to say). */
  const baseShareSentence =
    draftReady === null
      ? null
      : baseQuoteShareSentence(tGroups, (status) => rfqStatusLabels.label(t, status as never), {
          baseQuote: draftReady.baseQuote,
          choice: baseChoice,
        });

  /** Where the screen goes once the request exists. */
  const leaveFor = (id: string): void => {
    if (openedWith.returnTo) {
      navigate(openedWith.returnTo, { state: { createdDocument: { id } } });
    } else {
      navigate(`/quote-requests/${id}`);
    }
  };

  /**
   * `specs/192-quote-request-draft-share/` (FR-020, US2 #7) — the quote exists
   * but its share was refused: the operator lands on it, an unshared quote, with the
   * refusal said there once. The opener's way back stays on its address.
   */
  const leaveRefused = (id: string, refusal: ShareRefusal): void => {
    const target = `/quote-requests/${id}`;
    const state: RfqDetailArrival = { shareRefusal: refusal, afterCreate: true };
    navigate(openedWith.returnTo ? withReturnTo(target, openedWith.returnTo) : target, { state });
  };

  /**
   * The question before a share — who is told, and the validity written. Before
   * *Create and share* it asks about a quote still to be created; after a create
   * that warned (`existing`), about the quote that now exists, as the detail does.
   */
  const confirmShare = (days: number | null | undefined, existing?: { reference: string }): Promise<boolean> =>
    confirm({
      title: existing ? tGroups('share.confirm.title', { id: existing.reference }) : tGroups('create.confirm.title'),
      // `specs/219-quote-base-document/` — what happens to the base, in a paragraph of its own.
      message: (
        <>
          <p>
            {days === undefined
              ? tGroups('share.confirm.message', {
                  customer: shareCustomerName(tGroups, customer),
                  validity: tGroups('share.confirm.validityDefault'),
                })
              : shareConfirmMessage(tGroups, (key, count, params) => tPlural('quote_requests', key, count, params), {
                  customer: shareCustomerName(tGroups, customer),
                  days,
                  now: new Date(),
                  language,
                })}
          </p>
          {baseShareSentence !== null ? <p className="mt-2">{baseShareSentence}</p> : null}
        </>
      ),
      confirmLabel: existing ? tGroups('share.action') : tGroups('create.share'),
    });

  /** Shares a quote just created; lands on it either way. */
  const shareCreated = async (id: string, version: number): Promise<void> => {
    try {
      await apiClient.post(
        `/api/v1/admin/quote-requests/${id}/share`,
        // `specs/219-quote-base-document/` (FR-055) — the base's status as the question showed it.
        draftReady !== null ? { confirmedBaseQuoteStatus: draftReady.baseQuote.status } : {},
        { headers: { 'If-Match': `"${version}"` } },
      );
      leaveFor(id);
    } catch (err) {
      const refusal = shareRefusalOf(err);
      if (refusal === null) {
        // No envelope to show: the operator gets a sentence, the console the whole failure.
        console.error('[quote_requests] share after create failed without an API refusal', { quoteRequestId: id, error: err });
      }
      leaveRefused(id, refusal ?? { code: SHARE_FAILED_CODE, message: tGroups('share.error'), lines: [] });
    }
  };

  /** Runs `work` once at a time: a click while it runs is dropped. */
  const once = async (work: () => Promise<void>): Promise<void> => {
    if (started.current) return;
    started.current = true;
    try {
      await work();
    } finally {
      started.current = false;
    }
  };

  // `specs/219-quote-base-document/` — the base's stored values, then what the operator changed.
  const sentCustomFields = { ...(draftReady?.customFieldValues ?? {}), ...customFieldValues };
  const submit = (mode: 'save' | 'share'): Promise<void> => once(() => submitNow(mode));
  const submitNow = async (mode: 'save' | 'share'): Promise<void> => {
    if (!customer?.organizationId || !(mode === 'share' ? canShare : canSave)) return;
    if (mode === 'share' && !(await confirmShare(validity.confirmDays))) return;
    setBusy(mode);
    setError(null);
    setCustomFieldErrors({});
    setRefusedKeys(new Set());
    setRefusalMessage(null);
    setDescriptionErrors(new Map());
    setSeparatorErrors(new Map());
    // The lines in the order `items` sends them: a refusal names them by that index.
    const sentKeys = orderedLines.map((l) => l.row.key);
    const separatorKeys = sentSeparatorKeys;
    try {
      const res = await apiClient.post<{ data: { id: string; businessId?: string; version: number }; warnings?: AdminQuoteRequestWarning[] }>('/api/v1/admin/quote-requests', {
        organizationId: customer.organizationId,
        customerAccountId: customer.id,
        // Always named, the preset included: the payer the operator saw is the one stored.
        ...(chosenPayer !== null ? { payerOrganizationId: chosenPayer.organizationId } : {}),
        salesChannelId: chosenChannelId,
        ...(headerNote.trim() ? { headerNote: headerNote.trim() } : {}),
        ...(daysPayload !== undefined ? { expiresInDays: daysPayload } : {}),
        // Sent only when there is a group: a request without one is unchanged.
        ...(groups.length > 0 ? { groups: groups.map((group) => ({ key: group.key, name: group.name.trim() })) } : {}),
        items: orderedLines.map((l) => ({
          productId: l.row.productId,
          quantity: l.quantity ?? 0,
          // No price yet: the key is left out, never sent as 0 (FR-013).
          ...(l.price !== null ? { agreedUnitPrice: l.price } : {}),
          ...(groups.length > 0
            ? { groupKey: l.row.groupKey !== null && knownGroups.has(l.row.groupKey) ? l.row.groupKey : null }
            : {}),
          // FR-001 — a blank description is no description: the key is left out.
          ...(l.row.lineDescription.trim() !== '' ? { lineDescription: l.row.lineDescription.trim() } : {}),
          // `specs/219-quote-base-document/` (FR-004) — a carried line names the line it came from,
          // and keeps the customer's note unchanged.
          ...(l.row.carried
            ? {
                baseLineId: l.row.carried.baseLineId,
                ...(l.row.carried.lineNote !== null ? { lineNote: l.row.carried.lineNote } : {}),
              }
            : {}),
        })),
        // FR-020 — sent only when there is one: a request without a separator is unchanged.
        ...(body.separators.length > 0 ? { separators: body.separators } : {}),
        ...(draftReady !== null
          ? { baseQuoteRequestId: draftReady.baseQuote.id, ...(baseChoice !== null ? { baseQuoteOnShare: baseChoice } : {}) }
          : {}),
        ...(openedWith.origin ? { origin: openedWith.origin } : {}),
        ...(canSeeCustomFields && Object.keys(sentCustomFields).length > 0 ? { customFieldValues: sentCustomFields } : {}),
      });
      const createdQuote = { id: res.data.id, businessId: res.data.businessId, version: res.data.version };
      // Feature 163 (FR-018) — accepted, but some lines are not available to
      // the customer on the chosen channel: named here before the operator
      // leaves. `specs/192` (OQ-7) — and nothing is shared on the operator's behalf.
      if (res.warnings && res.warnings.length > 0) {
        setCreated({ ...createdQuote, warnings: res.warnings, viaShare: mode === 'share', confirmDays: validity.confirmDays });
      } else if (mode === 'share') {
        await shareCreated(createdQuote.id, createdQuote.version);
      } else {
        leaveFor(createdQuote.id);
      }
    } catch (err) {
      // Only the create can land here: a refused share leaves for the quote.
      setCustomFieldErrors(customFieldErrorsOf(err) ?? {});
      const refusal = productVisibilityLineRefusalOf(err);
      const keys = refusal === null ? new Set<string>() : refusedLineKeys(refusal, sentKeys);
      if (refusal !== null && keys.size > 0) {
        setRefusalMessage(refusal.message);
        setRefusedKeys(keys);
        setFocusLineKey(sentKeys.find((key) => keys.has(key)) ?? null);
      } else {
        // Any other refusal — or one naming no line this screen sent — is said as it is.
        setError(err instanceof ApiError ? err.envelope.error.message : t('rfqCreate.error'));
        // US1-5 — and a description or a separator it names is marked on its own row, found
        // through the index **sent**, not the row's place on screen.
        const named = lineRefusalsOf(err instanceof ApiError ? err.envelope.error.details : undefined, {
          sentLineKeys: sentKeys,
          sentSeparatorKeys: separatorKeys,
          separatorTitleOf: (key) => {
            const row = rows.find((candidate) => candidate.key === key);
            return row && isSeparatorDraft(row) ? row.title : undefined;
          },
          t: tGroups,
        });
        setDescriptionErrors(named.descriptions);
        setSeparatorErrors(named.separators);
        if (named.descriptions.size > 0 || named.separators.size > 0) setFocusFirstError((n) => n + 1);
      }
      // Follow-up to #2291 — the payer list went stale between the read and the save (a link
      // revoked meanwhile): read it again, so the operator picks from what is true now. A payer
      // the new answer drops is reset and said to be, as on a channel change.
      if (err instanceof ApiError && err.envelope.error.code === ERROR_CODES.RFQ_PAYER_NOT_CANDIDATE) candidates.retry();
    } finally {
      setBusy(null);
    }
  };

  // A refused create takes the operator to the first marked line, once the form is usable again.
  useEffect(() => {
    if (focusLineKey === null || busy !== null) return;
    document.getElementById(`${itemsId}-${focusLineKey}-qty`)?.focus();
    setFocusLineKey(null);
  }, [focusLineKey, busy, itemsId]);

  // A new separator's title takes the focus once its row exists.
  useEffect(() => {
    if (focusSeparatorKey === null) return;
    document.getElementById(`${itemsId}-${focusSeparatorKey}-title`)?.focus();
    setFocusSeparatorKey(null);
  }, [focusSeparatorKey, itemsId]);

  // A removed row's neighbour (or its section's *Add products*) takes the focus once it is gone.
  useEffect(() => {
    if (focusAfterRemove === null) return;
    const target =
      ('row' in focusAfterRemove ? document.getElementById(firstFieldIdOf(focusAfterRemove.row)) : addProductsButtonOf(focusAfterRemove.add)) ??
      addProductsButtonOf(null);
    target?.focus();
    setFocusAfterRemove(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per removal
  }, [focusAfterRemove]);

  // A refused create (`400` naming a description or a separator) takes the operator to the first
  // field in error, scrolled into view, once the form is usable again.
  const linesRegionRef = useRef<HTMLDivElement>(null);
  const [focusFirstError, setFocusFirstError] = useState(0);
  useEffect(() => {
    if (focusFirstError === 0 || busy !== null) return;
    focusFirstInvalidField(linesRegionRef.current);
    setFocusFirstError(0);
  }, [focusFirstError, busy]);

  /** *Share with customer* after a create that warned (US2 #8). */
  const shareAfterWarnings = (): Promise<void> => once(shareAfterWarningsNow);
  const shareAfterWarningsNow = async (): Promise<void> => {
    if (!created || busy !== null) return;
    if (!(await confirmShare(created.confirmDays, { reference: created.businessId ?? created.id.slice(0, 8) }))) return;
    setBusy('share');
    try {
      await shareCreated(created.id, created.version);
    } finally {
      setBusy(null);
    }
  };

  const back = openedWith.returnTo
    ? // Opened from elsewhere: the way back leads there, and says only "Back".
      { label: t('common.action.back'), to: openedWith.returnTo }
    : { label: t('rfq.list.title'), to: '/quote-requests' };

  // Issue #3700 — the editor's rows are memoised on the line object and on these callbacks, so a
  // keystroke in one line redraws that line's rows alone (contracts/admin-ui.md §2a): the row
  // handlers keep their identity and read the latest screen state when they run, the price marks
  // travel on the line (`ShownLine`), and what the callbacks read otherwise changes rarely.
  const liveRowActions = useRef({ setQuantity, setPrice, setDescription, removeRow, retryPrice });
  useLayoutEffect(() => {
    liveRowActions.current = { setQuantity, setPrice, setDescription, removeRow, retryPrice };
  });
  const rowActions = useMemo(
    () => ({
      setQuantity: (key: string, value: string): void => liveRowActions.current.setQuantity(key, value),
      setPrice: (key: string, value: string): void => liveRowActions.current.setPrice(key, value),
      setDescription: (key: string, value: string): void => liveRowActions.current.setDescription(key, value),
      removeRow: (key: string): void => liveRowActions.current.removeRow(key),
      retryPrice: (key: string, priceFieldId: string): void => liveRowActions.current.retryPrice(key, priceFieldId),
    }),
    [],
  );
  const pricedRows = useRef(new WeakMap<LineRow, ShownLine>());
  const shownRows = useMemo(
    () =>
      rows.map((row): ShownRow => {
        if (isSeparatorDraft(row)) return row;
        const priceResolving = resolving.has(row.key);
        const priceLoadFailed = priceFailed.has(row.key);
        if (!priceResolving && !priceLoadFailed) return row;
        const held = pricedRows.current.get(row);
        if (held && (held.priceResolving === true) === priceResolving && (held.priceFailed === true) === priceLoadFailed) return held;
        const shown: ShownLine = {
          ...row,
          ...(priceResolving ? { priceResolving: true as const } : {}),
          ...(priceLoadFailed ? { priceFailed: true as const } : {}),
        };
        pricedRows.current.set(row, shown);
        return shown;
      }),
    [rows, resolving, priceFailed],
  );
  /** The groups holding a line: a separator elsewhere is hidden from the customer (FR-023). */
  const groupsWithLines = useStableValue(new Set(lines.map((line) => line.groupKey)), sameMembers);
  const renderLineDetail = useCallback(
    (row: ShownRow): ReactNode =>
      isSeparatorDraft(row) ? null : (
        <div className={STICKY_DETAIL_CONTENT}>
          <LineDescriptionField
            id={`${itemsId}-${row.key}-description`}
            value={row.lineDescription}
            onChange={(next): void => rowActions.setDescription(row.key, next)}
            error={descriptionErrors.get(row.key) ?? null}
            disabled={busy !== null}
            lineName={lineLabelOf(row)}
          />
        </div>
      ),
    [itemsId, rowActions, descriptionErrors, busy],
  );
  const renderLine = useCallback(
    (row: ShownRow, slots: LineGroupsEditorLineSlots): ReactNode => {
      if (isSeparatorDraft(row)) {
        const hiddenFromCustomer = row.groupKey !== null && knownGroups.has(row.groupKey) && !groupsWithLines.has(row.groupKey);
        return (
          <div className={cn('px-2', STICKY_SPAN_EDIT_CONTENT)}>
            <SeparatorRow
              mode="edit"
              id={`${itemsId}-${row.key}-title`}
              title={row.title}
              onTitleChange={(title): void => {
                setRows((prev) => renameSeparator(prev, row.key, title));
                setSeparatorErrors((prev) => withoutKey(prev, row.key));
              }}
              onRemove={(): void => rowActions.removeRow(row.key)}
              handle={slots.handle}
              moveMenu={slots.moveMenu}
              hiddenFromCustomer={hiddenFromCustomer}
              error={separatorErrors.get(row.key) ?? null}
              disabled={busy !== null}
            />
          </div>
        );
      }
      const { quantity, price, priceInvalid } = parsedLineOf(row);
      const rowId = `${itemsId}-${row.key}`;
      const isResolving = row.priceResolving === true;
      // Issue #3742 — a price that could not be loaded is not "no price yet": said as a failure.
      const priceLoadFailed = price === null && !priceInvalid && !isResolving && row.priceFailed === true;
      // No price yet is allowed on an unshared quote (FR-013): said, not flagged as an error.
      const priceMissing = price === null && !priceInvalid && !isResolving && !priceLoadFailed;
      const priceNoteShown = priceMissing || priceLoadFailed;
      // `specs/202-product-visibility-rules/` (FR-041) — refused: said in words with an
      // icon, never by colour alone, and tied to the line's first field.
      const refused = refusedKeys.has(row.key);
      const qtyDescribedBy = [quantity === null ? `${rowId}-qty-reason` : null, refused ? `${rowId}-refused` : null]
        .filter((id): id is string => id !== null)
        .join(' ');
      const entry = catalog.entryOf(row.productId, row.carried?.variantId);
      const lineTotal = quantity !== null && price !== null ? Number(lineAmountHalfUp(price, quantity)) : null;
      return (
        <>
          <LineIdentityCell
            productId={row.productId}
            name={row.name}
            variantLabel={row.carried?.variantLabel}
            entry={entry}
            // A product column wide enough for a name beside the thumbnail, however many
            // attribute columns follow (contracts/admin-ui.md §2a).
            className="align-top md:min-w-[16rem]"
            // The handle with the line's menu under it: the menu does not widen the
            // sticky actions column (contracts/admin-ui.md §2a).
            leading={<LineMoveControls handle={slots.handle} menu={slots.moveMenu} />}
            label={
              <div id={`${rowId}-name`} data-line-name className="font-medium">
                {row.name}
                {/* A carried line's variant beside the name, as *Overview* and *Modify* show it. */}
                {row.carried?.variantLabel ? (
                  <>
                    {' '}
                    <small className="font-normal">({row.carried.variantLabel})</small>
                  </>
                ) : null}
              </div>
            }
          >
            {/* The code picked with the product, until the catalogue answers with its own. */}
            {entry === null && row.sku !== '' ? <div className="font-mono text-xs text-muted-foreground">{row.sku}</div> : null}
            {row.carried ? <CarriedLineFacts carried={row.carried} /> : null}
            {row.carried ? <LineTexts lineNote={row.carried.lineNote} lineDescription={null} /> : null}
            {showsNoFixedPrice(row, price) ? <NoFixedPriceMarker className="mt-1" /> : null}
            {refused ? (
              <p
                id={`${rowId}-refused`}
                data-visibility-refused=""
                className="mt-1 flex items-start gap-1 text-xs font-medium text-destructive"
              >
                <EyeOff className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>{tGroups('visibility.line.outside')}</span>
              </p>
            ) : null}
          </LineIdentityCell>
          <TableCell className="align-top">
            <Input
              id={`${rowId}-qty`}
              // A refused create focuses this field: it clears the sticky bar (WCAG 2.4.11).
              className={cn('w-20 scroll-mb-32', LINE_NUMBER_FIELD)}
              type="text"
              inputMode="numeric"
              aria-labelledby={`${itemsId}-qty ${rowId}-name`}
              aria-invalid={quantity === null || refused || undefined}
              aria-describedby={qtyDescribedBy === '' ? undefined : qtyDescribedBy}
              value={row.quantityInput}
              onChange={(e): void => rowActions.setQuantity(row.key, e.target.value)}
            />
            {quantity === null ? (
              <p id={`${rowId}-qty-reason`} className="mt-1 text-xs text-destructive">
                {t('rfqCreate.line.quantityInvalid')}
              </p>
            ) : null}
          </TableCell>
          <TableCell className="align-top">
            {/* The field's own message wraps here instead of widening the column. */}
            <div className="max-w-32">
              <DecimalInput
                id={`${rowId}-price`}
                className={cn('w-28 scroll-mb-32', LINE_NUMBER_FIELD)}
                min={0}
                places={4}
                aria-labelledby={`${itemsId}-price ${rowId}-name`}
                aria-describedby={priceNoteShown ? `${rowId}-price-reason` : undefined}
                aria-busy={isResolving || undefined}
                value={row.agreedUnitPrice}
                onValueChange={(text): void => rowActions.setPrice(row.key, text)}
              />
            </div>
            {isResolving ? (
              <p className="mt-1 text-xs text-muted-foreground">{t('rfqCreate.loading')}</p>
            ) : priceLoadFailed ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                {/* Words and an icon, never colour alone (WCAG 1.4.1). */}
                <p id={`${rowId}-price-reason`} className="flex items-start gap-1 text-xs font-medium text-destructive">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>{tGroups('create.line.priceFailed')}</span>
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  // Named with the line, as its remove button is: one *Try again* per failed row.
                  aria-labelledby={`${rowId}-retry ${rowId}-name`}
                  onClick={(): void => rowActions.retryPrice(row.key, `${rowId}-price`)}
                >
                  <RotateCw aria-hidden="true" />
                  <span id={`${rowId}-retry`}>{tGroups('create.line.priceRetry')}</span>
                </Button>
              </div>
            ) : priceMissing ? (
              <p id={`${rowId}-price-reason`} className="mt-1 text-xs text-muted-foreground">
                {t('rfqCreate.line.priceMissing')}
              </p>
            ) : null}
          </TableCell>
          <LineAttributeCells columns={catalog.columns} entry={entry} />
          <TableCell className={cn('align-top text-right', STICKY_END_BEFORE_ACTIONS_CELL)}>
            <span className="flex min-h-9 items-center justify-end whitespace-nowrap text-sm font-medium tabular-nums">
              {lineTotal !== null ? money(lineTotal) : '—'}
            </span>
          </TableCell>
          <TableCell className={cn('align-top', STICKY_ACTIONS_CELL)}>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                aria-label={tGroups('quoteLines.line.remove', { name: lineLabelOf(row) })}
                title={tGroups('quoteLines.line.remove', { name: lineLabelOf(row) })}
                onClick={(): void => rowActions.removeRow(row.key)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
          </TableCell>
        </>
      );
    },
    [itemsId, knownGroups, groupsWithLines, separatorErrors, busy, rowActions, refusedKeys, catalog, money, t, tGroups],
  );

  // `specs/219-quote-base-document/` (contracts/ui.md §2) — an unknown base, or one out of reach (one
  // answer): said once, and no form.
  if (baseDraft.status === 'notFound') {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title={t('rfqCreate.title')} back={back} />
        <Alert variant="destructive">
          <AlertDescription>{tGroups('base.create.notFound')}</AlertDescription>
        </Alert>
      </div>
    );
  }


  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={draftReady !== null ? tGroups('base.create.title', { id: draftReady.baseQuote.businessId }) : t('rfqCreate.title')}
        back={back}
      />
      {draftReady !== null ? (
        <div className="mb-4 space-y-3">
          <Alert live="polite">
            <AlertDescription>
              {/* The number is a real link to the base quote (ui.md §3). */}
              <p>
                <LinkedSentence sentence={tGroups('base.create.banner', { id: LINK_MARK })} quote={draftReady.baseQuote} />
              </p>
              {/* What the share will do to the base, following the choice below (final review, item 8). */}
              <p className="mt-1 font-medium">
                {tGroups(
                  baseChoice === 'close'
                    ? 'base.create.onShare.close'
                    : baseChoice === 'keep_open'
                      ? 'base.create.onShare.keep'
                      : // No choice offered: closed already, or open but not this share's to close (review round 4).
                        baseIsOpen(draftReady.baseQuote.status)
                        ? 'base.share.unchanged'
                        : 'base.create.onShare.closed',
                  { id: draftReady.baseQuote.businessId },
                )}
              </p>
            </AlertDescription>
          </Alert>
          {draftReady.leftOutLines.length > 0 ? (
            <Alert variant="warning" live="polite">
              <AlertDescription>
                {tGroups('base.create.leftOut', {
                  names: draftReady.leftOutLines
                    .map((line) => (line.variantLabel ? `${line.productName} (${line.variantLabel})` : line.productName))
                    .join(', '),
                })}
              </AlertDescription>
            </Alert>
          ) : null}
        </div>
      ) : baseDraft.status === 'failed' ? (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{t('rfq.detail.error.load')}</span>
            <Button className="min-h-11 sm:min-h-8" variant="outline" size="sm" onClick={(): void => setBaseAttempt((n) => n + 1)}>
              {t('rfq.detail.history.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {originZoneProps ? (
        <div className="mb-4 empty:hidden">
          <AdminZone name="quote_request.create.origin" props={originZoneProps} chrome="card" />
        </div>
      ) : null}

      {/* Review round 4 — while a base loads (or failed to), the form takes no input: the arriving
          draft would replace early edits, and early custom field values would be sent though the
          remounted panel shows the base's. A disabled fieldset holds every control at once. */}
      <fieldset disabled={!baseSettled} className="m-0 min-w-0 border-0 p-0">
      <Card className="mb-4">
        <CardHeader>
          {/* The card holds the buyer, the payer and the contact: the quote's parties, this module's own words (owner manual test 2026-12-04). */}
          <CardTitle>{tGroups('parties.section')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <FormField
            label={tGroups('parties.branch')}
            id="organizationId"
            // `specs/219-quote-base-document/` (FR-009) — a quote based on another one keeps its buyer:
            // a neutral hint (review round 4); the refusal's sentence is kept for a refusal.
            description={openedWith.baseQuoteId !== '' ? tGroups('base.create.buyerFromBase') : undefined}
          >
            {(control) => (
              <BranchPicker
                id={control.id}
                value={branch}
                onChange={chooseBranch}
                ariaDescribedBy={control['aria-describedby']}
                disabled={busy !== null || created !== null || openedWith.baseQuoteId !== ''}
              />
            )}
          </FormField>
          {openedWithoutOrg && branch === null ? (
            <Alert variant="destructive">
              <AlertDescription>{t('rfqCreate.noOrgWarning')}</AlertDescription>
            </Alert>
          ) : null}
          {/* Mounted before it has text, so the read is announced (WCAG 4.1.3). */}
          <p role="status" className="text-sm text-muted-foreground empty:hidden">
            {candidates.status === 'loading'
              ? tGroups('parties.candidates.loading')
              : partiesNotices.map((key) => (
                  <span key={key} className="block">
                    {tGroups(key)}
                  </span>
                ))}
          </p>
          {candidates.status === 'failed' ? (
            // Not read, so no payer rule to judge and nothing sent: said, with a way back.
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>{tGroups('parties.candidates.error')}</span>
                <Button className="min-h-11 sm:min-h-8" variant="outline" size="sm" onClick={candidates.retry}>
                  {tGroups('parties.retry')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {shown !== null ? (
            // One column, as the buyer and channel fields: a half-width select cut a head-office
            // contact's "— Head-office account" note when closed (QA re-walk nit 9).
            <div className="grid gap-4 pt-2" aria-busy={ready === null || undefined}>
              <div className="space-y-1">
                <Label htmlFor="customerAccountId">{tGroups('parties.contact')}</Label>
                <ContactSelect
                  id="customerAccountId"
                  candidates={shown}
                  value={contactId}
                  onChange={pickContact}
                  onBlur={(): void => setContactTouched(true)}
                  mode="create"
                  shared={false}
                  ariaDescribedBy={`${partiesId}-contact-hint`}
                  invalid={contactTouched && contactId === ''}
                  disabled={busy !== null || created !== null}
                />
                <p id={`${partiesId}-contact-hint`} className="text-xs text-muted-foreground">
                  {shownContact?.eligibility === 'no_rollup'
                    ? tGroups('parties.contact.noRollupHint')
                    : contactId === ''
                      ? tGroups(contactMissingText)
                      : null}
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${partiesId}-payer`}>{tGroups('parties.payer')}</Label>
                <PayerSelect
                  id={`${partiesId}-payer`}
                  candidates={shown}
                  value={payerId}
                  onChange={pickPayer}
                  ariaDescribedBy={`${partiesId}-payer-hint`}
                  invalid={shownPayer === null}
                  disabled={busy !== null || created !== null}
                />
                {shownPayer === null ? (
                  // R3-R1: several payer links and no preset — said at the field, not only by a disabled save.
                  <p id={`${partiesId}-payer-hint`} className="text-xs text-destructive">
                    {tGroups('parties.payer.required')}
                  </p>
                ) : (
                  <PayerSummary id={`${partiesId}-payer-hint`} payer={shownPayer} />
                )}
              </div>
            </div>
          ) : null}
          {channelsFailed ? (
            // Not read, so nothing to offer and nothing sent: said, with a way back.
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                <span>{tGroups('parties.create.channelsLoadError')}</span>
                <Button
                  className="min-h-11 sm:min-h-8"
                  variant="outline"
                  size="sm"
                  disabled={channelsLoading}
                  onClick={(): void => setChannelsAttempt((n) => n + 1)}
                >
                  {t('common.action.retry')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : channelOptions !== null && channelOptions.length === 0 ? (
            // Nothing the API would accept (security review M1): said, never papered over.
            <Alert variant="destructive">
              <AlertDescription>{tGroups('parties.create.noChannelWarning')}</AlertDescription>
            </Alert>
          ) : channelOptions !== null ? (
            <div className="space-y-1 pt-2">
              <Label htmlFor="salesChannelId">{t('rfqCreate.field.salesChannel')}</Label>
              <Combobox<string>
                id="salesChannelId"
                ariaLabel={t('rfqCreate.field.salesChannel')}
                options={channelOptions.map((c) => ({
                  value: c.id,
                  label: adminName(c.name, c.code),
                  // 199 FR-021 — the currency the quote is priced in on this channel, beside it.
                  description: c.defaultCurrency
                    ? t('rfqCreate.channelOption', { code: c.code, currency: c.defaultCurrency })
                    : c.code,
                }))}
                value={salesChannelId === '' ? null : salesChannelId}
                onChange={(next): void => setSalesChannelId(next ?? '')}
                placeholder={t('rfqCreate.placeholder.salesChannel')}
                emptyMessage={t('rfqCreate.empty.salesChannels')}
              />
              <p className="text-xs text-muted-foreground">{t('rfqCreate.hint.salesChannel')}</p>
              {/* 199 FR-021 — the currency the quote is priced in: the chosen channel's default one. */}
              {currency !== null ? (
                <p className="text-xs text-muted-foreground">
                  {t('rfqCreate.hint.salesChannelCurrency', { currency })}
                </p>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle>{t('rfqCreate.section.items')}</CardTitle>
        </CardHeader>
        <CardContent ref={linesRegionRef} className={cn('space-y-3', FOCUS_CLEARS_STICKY_BARS)}>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-64 flex-1 space-y-1">
              <Label htmlFor={`${itemsId}-quick-search`}>{t('rfqCreate.items.quickSearch')}</Label>
              <ProductPicker
                mode="select"
                id={`${itemsId}-quick-search`}
                ariaLabel={t('rfqCreate.items.quickSearch')}
                value={null}
                onChange={(): void => {}}
                onPickProduct={(item): void => appendLines([item], null)}
                rules={RFQ_PRODUCT_RULES}
                includeArchived
                placeholder={t('rfqCreate.placeholder.product')}
                showNoFixedPriceMarker
                // A list wider than a phone's field, names on two lines, as Modify's product field.
                wideList
              />
            </div>
          </div>
          {/* `specs/208-quote-line-editing/` (FR-011 – FR-016) — a quantity per pick, the attribute
              filters, and a product already a line marked but still selectable (feature 159, N-31). */}
          <ProductBrowserDialog
            open={browserOpen}
            title={t('rfqCreate.items.browse')}
            rules={RFQ_PRODUCT_RULES}
            alreadyAddedIds={productIdsOnLines}
            alreadyAddedSelectable
            quantities
            attributeFilters
            showNoFixedPriceMarker
            onConfirm={(picked): void => {
              if (browserConfirmed.current) return;
              browserConfirmed.current = true;
              appendLines(picked, addTarget);
              setBrowserOpen(false);
              setAddTarget(null);
            }}
            onCancel={(): void => {
              setBrowserOpen(false);
              setAddTarget(null);
            }}
          />

          {baseDraft.status === 'loading' ? (
            // The base's lines are being read: said, and the form waits for them.
            <div className="space-y-2" aria-hidden={false}>
              <p role="status" className="text-sm text-muted-foreground">
                {t('rfqCreate.loading')}
              </p>
              <div className="h-10 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
              <div className="h-10 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
            </div>
          ) : rows.length === 0 && groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('rfqCreate.items.empty')}</p>
          ) : (
            // `specs/208-quote-line-editing/` (Q-16, U1, U2; contracts/admin-ui.md §2a) — the product
            // (handle, thumbnail, name, code, link) sticky on the left, then quantity and agreed price,
            // the attribute columns, the line total and the row's actions (both sticky right from
            // `md`); the description in a row of its own under its line. Without a group the lines
            // and separators still reorder (FR-020, FR-022).
            <LineGroupsEditor<ShownRow>
              layout="table"
              columnCount={columnCount}
              isSpanning={isSeparatorDraft}
              reorderUngrouped
              stepMoves
              // A non-modal line menu: a modal one locked the page's scroll and reset a scrolled page to
              // the top (contracts/admin-ui.md §3).
              lineMenuModal={false}
              labelRows
              spanContentClassName={STICKY_SPAN_EDIT_CONTENT}
              renderTable={({ header, body: sections }): ReactNode => (
                <LineTableScroll label={tGroups('quoteLines.table.scrollRegion')}>
                  <table data-quote-lines="" className="w-full caption-bottom text-sm">
                    <caption className="sr-only">{tGroups('quoteLines.table.caption')}</caption>
                    {header}
                    {sections}
                  </table>
                </LineTableScroll>
              )}
              tableHeader={
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className={STICKY_START_CELL}>
                    {t('rfqCreate.field.product')}
                  </TableHead>
                  <TableHead id={`${itemsId}-qty`} scope="col" className="w-24 min-w-20">
                    {t('rfqCreate.field.quantity')}
                  </TableHead>
                  <TableHead id={`${itemsId}-price`} scope="col" className="w-32 min-w-28">
                    {t('rfqCreate.field.agreedUnitPrice')}
                  </TableHead>
                  <LineAttributeHeads columns={catalog.columns} />
                  <TableHead scope="col" className={cn('text-right', STICKY_END_BEFORE_ACTIONS_CELL)} data-sticky-end="">
                    {t('rfq.detail.modify.lineTotal')}
                  </TableHead>
                  <TableHead scope="col" className={cn('w-12', STICKY_ACTIONS_CELL)} data-sticky-actions="">
                    <span className="sr-only">{t('rfq.detail.actions')}</span>
                  </TableHead>
                </TableRow>
              }
              groups={groups}
              lines={shownRows}
              disabled={busy !== null}
              labels={groupLabels}
              createGroupKey={(): string => {
                // A carried group keeps the base's key: never hand out one already on the form.
                let key = `group-${(groupCounter.current += 1)}`;
                while (groups.some((group) => group.key === key)) key = `group-${(groupCounter.current += 1)}`;
                return key;
              }}
              getLineMoveLabels={separatorMoveLabels}
              getLineLabel={(row): string =>
                isSeparatorDraft(row)
                  ? tGroups('quoteLines.separator.ariaRow', { title: row.title.trim() || tGroups('quoteLines.separator.titleLabel') })
                  : lineLabelOf(row)
              }
              onChange={(next): void => {
                setGroups(next.groups);
                // Only the order and each row's group are the editor's: applied by key onto the
                // current rows, so a price answer queued in the same tick is kept.
                rowsRef.current = arrangedLike(rowsRef.current, next.lines);
                setRows((prev) => arrangedLike(prev, next.lines));
              }}
              renderSummary={(sectionRows): ReactNode => (
                <SectionSummary
                  text={summaryText(
                    sectionTotals(
                      sectionRows.filter(isLine).map((row) => {
                        const parsed = parsedByKey.get(row.key);
                        return {
                          net:
                            parsed && parsed.quantity !== null && parsed.price !== null ? Number(lineAmountHalfUp(parsed.price, parsed.quantity)) : null,
                          reference: null,
                        };
                      }),
                      null,
                    ),
                    currency,
                  )}
                />
              )}
              renderSectionFooter={(section): ReactNode => sectionAdds(section.key)}
              renderLineDetail={renderLineDetail}
              renderLine={renderLine}
            />
          )}
          {groups.length === 0 ? (
            // Without a group the editor is a bare list with no section footer: the ungrouped
            // section's adds and its suggestions sit under it.
            sectionAdds(null)
          ) : null}
          <LineCatalogStatus status={catalog.status} onRetry={catalog.retry} />
          {/* Issue #3742 — the prices that could not be loaded, said once for the screen reader.
              Mounted before it has text, so the failure is announced (WCAG 4.1.3). */}
          <p role="status" className="text-sm text-muted-foreground empty:hidden">
            {failedPriceCount > 0
              ? tPlural('quote_requests', 'create.line.pricesFailed', failedPriceCount, { count: failedPriceCount })
              : null}
          </p>
          {/* Mounted before it has text, so the clearing is announced (WCAG 4.1.3). */}
          {draftReady !== null ? (
            <p role="status" className="text-sm text-muted-foreground empty:hidden">
              {pricesCleared ? tGroups('base.create.pricesCleared') : null}
            </p>
          ) : null}
          <div className="flex justify-end pt-2 text-sm font-medium">
            {t('rfqCreate.total')}: {money(total)}
          </div>
          {currency !== null ? <KindSummary kind={catalog.kind} lines={kindLines} currency={currency} /> : null}
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle>{t('rfqCreate.section.options')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="headerNote">{t('rfqCreate.field.headerNote')}</Label>
            <Textarea
              id="headerNote"
              rows={3}
              value={headerNote}
              placeholder={t('rfqCreate.placeholder.headerNote')}
              onChange={(e): void => setHeaderNote(e.target.value)}
            />
          </div>
          {/* `specs/192-quote-request-draft-share/` (FR-031) — the days count from
              sharing, so the store's default can be shown here without committing
              the customer to a date. */}
          <div className="space-y-1">
            <Label htmlFor="expiresInDays">{tGroups('validity.unshared.field')}</Label>
            <Input
              id="expiresInDays"
              className="w-40 tabular-nums"
              type="number"
              min={0}
              max={QUOTE_VALIDITY_DAYS_MAX}
              step={1}
              inputMode="numeric"
              value={validity.value}
              placeholder={
                validity.wording === 'storeDefault'
                  ? tGroups('create.validity.storeDefault.placeholder')
                  : t('rfqCreate.placeholder.expiresInDays')
              }
              aria-invalid={daysInvalid || undefined}
              aria-describedby="expiresInDays-help"
              aria-busy={defaultPending || undefined}
              onChange={(e): void => {
                setValidityTouched(true);
                setExpiresInDays(e.target.value);
              }}
            />
            <p
              id="expiresInDays-help"
              className={daysInvalid ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
            >
              {daysInvalid
                ? t('rfq.detail.validity.error.days')
                : validity.wording === 'storeDefault'
                  ? tGroups('create.validity.storeDefault.hint', { max: QUOTE_VALIDITY_DAYS_MAX })
                  : tGroups('create.validity.hint', { max: QUOTE_VALIDITY_DAYS_MAX })}
            </p>
          </div>
        </CardContent>
      </Card>

      {canSeeCustomFields ? (
        <div className="mb-4">
          <CustomFieldValuesPanel
            // The base's values arrive with its draft: the panel starts from them once they are in.
            key={draftReady !== null ? 'base' : 'new'}
            chrome="card"
            entityType="quote_request"
            values={draftReady?.customFieldValues ?? EMPTY_VALUES}
            onChange={setCustomFieldValues}
            fieldErrors={customFieldErrors}
            language={language}
          />
        </div>
      ) : null}

      {/* `specs/219-quote-base-document/` (FR-052) — what this quote's share does to its base: chosen
          here when the base is open, its default preselected from the draft; a closed base is said. */}
      {draftReady !== null ? (
        <Card className="mb-4">
          <CardContent>
            {baseChoice !== null ? (
              <BaseQuoteChoice
                baseNumber={draftReady.baseQuote.businessId}
                value={baseChoice}
                onChange={setBaseChoice}
                disabled={busy !== null || created !== null}
              />
            ) : baseIsOpen(draftReady.baseQuote.status) ? (
              <p className="text-sm">{tGroups('base.share.unchanged', { id: draftReady.baseQuote.businessId })}</p>
            ) : (
              <p className="text-sm">
                {tGroups('base.choice.closed', {
                  id: draftReady.baseQuote.businessId,
                  status: rfqStatusLabels.label(t, draftReady.baseQuote.status),
                })}
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}
      </fieldset>

      {created ? (
        <Alert variant="warning" live="assertive" className="mb-4">
          <AlertTitle>{t('rfqCreate.warnings.title')}</AlertTitle>
          <AlertDescription>
            <p>{t('rfqCreate.warnings.description')}</p>
            {created.viaShare ? <p className="mt-1 font-medium">{tGroups('create.warnings.notShared')}</p> : null}
            <ul className="mt-2 list-disc pl-5">
              {created.warnings.map((warning) => (
                <li key={warning.productId}>
                  {lines.find((row) => row.productId === warning.productId)?.name ?? warning.productId}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Issue #1449 (DS-19) — the one action stays in view over a long list of lines; a refused
          create is said beside it, and so is why it is disabled (the order create screen's gate
          hint), as the note that describes it. */}
      {/* Issue #1449 (DS-19) — the actions stay in view over a long list of lines; a refused
          create is said beside them, and so is why *Create and share* is disabled, as the note
          that describes it. `specs/192-quote-request-draft-share/` — *Save without sharing* is the
          outlined secondary, *Create and share* the one filled primary (Von Restorff); sharing
          tells the customer, so it is asked first. */}
      <StickyFormActions
        desktop="sticky"
        error={error ?? (refusedOnForm ? refusalMessage : null)}
        // The refusal's reason holds both create buttons back, so it describes *Save without
        // sharing* too (never a Cancel).
        noteDescribes={refusedOnForm ? 'primary-and-disabled' : 'primary'}
        note={
          created
            ? null
            : refusedOnForm
              ? tGroups('visibility.refused.hint')
              : // Checkpoint B nit: before any branch, the gate says what comes first.
                branch === null
                ? tGroups('parties.branch.required')
                : !channelChosen && (channelOptions?.length ?? 0) > 0
                  ? t('rfqCreate.gate.missingChannel')
                  : // `specs/199-quote-request-parties/` — why Save waits on the parties, beside it too.
                    candidates.status === 'failed'
                    ? tGroups('parties.candidates.error')
                    : ready !== null && chosenContact === null
                      ? tGroups(contactMissingText)
                      : ready !== null && chosenPayer === null
                        ? tGroups('parties.payer.required')
                        : canSave && !allPriced
                          ? tGroups(failedPriceCount > 0 ? 'create.gate.pricesFailed' : 'create.gate.prices')
                          : canSave && defaultPending
                            ? tGroups('create.gate.defaults')
                            : null
        }
        secondary={
          created ? (
            created.viaShare ? (
              <Button variant="outline" disabled={busy !== null} onClick={(): void => leaveFor(created.id)}>
                {t('rfqCreate.warnings.open')}
              </Button>
            ) : null
          ) : (
            <Button
              variant="outline"
              disabled={!canSave}
              aria-busy={busy === 'save' || undefined}
              onClick={(): void => void submit('save')}
            >
              {busy === 'save' ? t('rfqCreate.submitting') : t('rfqCreate.submit')}
            </Button>
          )
        }
        primary={
          created ? (
            created.viaShare ? (
              <Button
                disabled={busy !== null}
                aria-busy={busy === 'share' || undefined}
                onClick={(): void => void shareAfterWarnings()}
              >
                {busy === 'share' ? tGroups('create.sharing') : tGroups('share.action')}
              </Button>
            ) : (
              <Button onClick={(): void => leaveFor(created.id)}>{t('rfqCreate.warnings.open')}</Button>
            )
          ) : (
            <Button
              disabled={!canShare}
              aria-busy={busy === 'share' || undefined}
              onClick={(): void => void submit('share')}
            >
              {busy === 'share' ? tGroups('create.sharing') : tGroups('create.share')}
            </Button>
          )
        }
      />
      {/* Below 1024 px the bar is fixed over the end of the form; this keeps that end reachable. */}
      <StickyFormActionsRoom />
      {confirmDialog}
    </div>
  );
}

/**
 * `specs/208-quote-line-editing/` (contracts/admin-ui.md §2a) — the name of a line in every accessible
 * name that carries the product (link, quantity, price, description, move, remove): a carried line's
 * variant goes with it, as on *Overview*, so two variants of one product differ.
 */
function lineLabelOf(row: LineRow): string {
  const variant = row.carried?.variantLabel;
  return variant ? `${row.name} (${variant})` : row.name;
}

/**
 * `specs/219-quote-base-document/` (FR-004) — what a carried line keeps from the base quote, read-only,
 * besides its variant (beside the name) and the customer's note (`LineTexts`, as on *Overview*): its
 * packaging. The representative's description is the line's own description field (research R-13).
 */
function CarriedLineFacts(props: { carried: CarriedLine }): ReactNode {
  const t = useTranslation('quote_requests');
  const { carried } = props;
  if (carried.packagingUnitName === null) return null;
  return (
    <div data-carried-facts="" className="mt-1 space-y-0.5 text-xs text-muted-foreground">
      <div>
        {t('base.create.packaging', {
          name: carried.packagingUnitName,
          quantity: carried.packagingUnitBaseQuantity ?? '',
        })}
      </div>
    </div>
  );
}

/**
 * The registry loads a route component through a dynamic-import factory and
 * reads its default export (feature 091, FR-013). The named export stays: it is
 * the spelling this module's own code and its tests use.
 */
export default RfqCreatePage;
