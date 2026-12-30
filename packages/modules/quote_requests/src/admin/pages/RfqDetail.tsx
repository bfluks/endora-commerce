import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarClock,
  CalendarX,
  Check,
  EyeOff,
  ClipboardList,
  Copy,
  FileDown,
  FileText,
  History,
  Loader2,
  PackageSearch,
  PencilLine,
  Plus,
  Send,
  Share2,
  Split,
  Trash2,
  XCircle,
  CopyPlus,
} from 'lucide-react';
import type {
  AdminPrepareCustomerBasketResponse,
  QuoteLineCatalog,
  QuoteLineCatalogEntry,
  QuoteRequest,
  QuoteRequestSeparator,
} from '@endora-commerce/contracts';
import {
  apiClient,
  ApiError,
  cn,
  formatDateTime,
  isDraftEqual,
  productVisibilityLineRefusalOf,
  readReturnTo,
  refusedLineKeys,
  useAuth,
  useDetailResource,
  useModulePresence,
} from '@endora-commerce/admin-kit/lib';
import { Alert, AlertDescription, Badge, Button, Card, CardContent, DetailSkeleton, EditorSection, Input, Label, PageHeader, RecordTabs, Section, TableCell, TableHead, TableRow, Textarea, useInlineStatus, DecimalInput, focusInvalidDecimal } from '@endora-commerce/admin-kit/ui';
import type { LineGroupsEditorLineSlots, ProductBrowserPick, ProductBrowserRules } from '@endora-commerce/admin-kit/components';
import {
  CustomFieldValuesPanel,
  DetailHeaderActions,
  DetailSidebarLayout,
  LineGroupsEditor,
  ModalDialog,
  NoFixedPriceMarker,
  ProductBrowserDialog,
  ProductPicker,
  RowActionMenuItem,
  RowActionMenuSeparator,
  SplitLineDialog,
  StickyFormActions,
  canSplitLine,
  splitLineInto,
  useBreadcrumbTrail,
  useConfirmDialog,
  useUnsavedChangesGuard,
} from '@endora-commerce/admin-kit/components';
import {
  ERROR_CODES,
  LINE_QUANTITY_MAX,
  QUOTE_VALIDITY_DAYS_MAX,
  SEPARATOR_TITLE_MAX,
  lineAmountHalfUp,
  unitPriceDisplayText,
  type LineGroup,
} from '@endora-commerce/contracts';
import { useTranslation, useTranslationContext } from '@endora-commerce/admin-kit/i18n';
import { AdminZone, useAdminZone, useRecordTabZone } from '@endora-commerce/admin-kit/zones';
import {
  deadlineForDays,
  isValidityDaysInvalid,
  parseValidityDays,
  rfqValidity,
  unsharedValidityDaysPayload,
  validityDeadlineDays,
} from '../validity.js';
import {
  shareRefusalIsAlreadyShared,
  shareRefusalNeedsReread,
  shareRefusalOf,
  shareRefusalWantsPrices,
} from '../share-refusal.js';
import { useRfqNumberFormat, type RfqNumberFormat } from '../number-format.js';
import type { ReferenceAmount } from '../reference-difference.js';
import {
  ReferenceDifferenceCell,
  proposalOf,
  referenceViewOf,
  resolveCustomerPrices,
  useCurrentPrices,
  type CurrentPrices,
  type CustomerPriceAnswers,
  type CustomerPriceLine,
  type ReferenceView,
} from '../reference-view.js';
import { RfqHistory } from './RfqHistory.js';
import { PartiesCard } from '../components/PartiesCard.js';
import { rfqPageNotice, shareRefusalFromArrival, type ShownShareRefusal } from './rfq-page-notice.js';
import {
  SectionSummary,
  sectionTotals,
  useQuoteLineGroupLabels,
  useQuoteSplitLineLabels,
  useSectionSummaryText,
} from '../line-groups.js';
import { lineTaxRate, quoteTotals } from '../quote-totals.js';
import { rfqStatusLabels } from '../lib/labels.js';
import { activeRfqTab } from '../lib/rfq-detail-tabs.js';
import { QuoteRequestPdfDialog, type QuoteRequestPdfMode } from '../components/QuoteRequestPdfDialog.js';
import { baseQuoteShareSentence, shareConfirmMessage, shareCustomerName } from '../share-confirm.js';
import { BaseQuotePanel, type BaseQuoteChainFields } from '../components/BaseQuotePanel.js';
import { LineCatalogStatus, LineTableScroll, QuoteLinesReadTable } from '../lines/QuoteLinesReadTable.js';
import { LineIdentityCell, LineMoveControls } from '../lines/LineIdentityCell.js';
import { LineAttributeCells, LineAttributeHeads } from '../lines/LineAttributeCells.js';
import { sameEntries, sameMembers, useStableValue } from '../lines/use-stable-value.js';
import { LineDescriptionField } from '../lines/LineDescriptionField.js';
import { LineTexts } from '../lines/LineTexts.js';
import { SeparatorRow, useSeparatorMoveLabels } from '../lines/SeparatorRow.js';
import { KindSummary } from '../lines/KindSummary.js';
import { AccessorySuggestions, type AccessoryAddition } from '../lines/AccessorySuggestions.js';
import { useAccessorySuggestions, type AccessorySource } from '../lines/useAccessorySuggestions.js';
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
import { MinimumWarningBadge, referenceTotalOf, showsNoFixedPrice, type MinimumWarning } from '../lines/line-markers.js';
import { LineVariantDialog } from '../components/LineVariantDialog.js';

/**
 * Admin Quote Request detail (feature 008 / T043). Restructured to mirror the
 * Order detail view: a PageHeader (back + title + status badge) above a single
 * tabbed Card whose body is a set of titled Sections — Overview (status +
 * actions, organization, customer, line items), Modify (negotiation), and
 * History — omitting the Order-only payment/delivery/comments tabs that do not
 * apply to a Quote Request.
 *
 * The open tab is the address's `?tab=<id>`, and other modules add whole tabs
 * between Modify and History through the `quote_request.detail.tabs`
 * record-tab zone (`specs/197-universal-record-tabs/`, WP-7): the screen's own
 * tabs are `../lib/rfq-detail-tabs.ts`, and the screen names no contributor.
 */

type RfqStatus =
  | 'Created from admin'
  | 'Pending'
  | 'Canceled'
  | 'Approved'
  | 'Completed'
  | 'Expired'
  | 'Superseded';

/** The note that says why Approve, Convert and the PDF wait for the Modify draft (issue #1469). */
const DRAFT_NOTE_ID = 'rfq-modify-unsaved-note';

/**
 * From which width the detail sidebar stands beside the tabs (spec 208, contracts/admin-ui.md §2a):
 * on *Modify* from `2xl` (1536 px) only, below which it left the line table too narrow for a line's
 * product, quantity and agreed price; on every other tab from `xl` (1280 px). `grid` goes to the
 * kit's `DetailSidebarLayout` and undoes its own `lg` columns; `tabs` and `sidebar` are the classes of
 * its two children.
 */
const SIDEBAR_BESIDE = {
  xl: {
    grid: 'lg:grid-cols-1 xl:grid-cols-[minmax(0,1fr)_20rem]',
    tabs: 'xl:col-start-1',
    sidebar: 'xl:col-start-2 xl:row-start-1',
  },
  '2xl': {
    grid: 'lg:grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_20rem]',
    tabs: '2xl:col-start-1',
    sidebar: '2xl:col-start-2 2xl:row-start-1',
  },
} as const;

interface AdminRfqItem {
  id: string;
  productId: string;
  productName: string;
  productSlug: string | null;
  variantId?: string | null;
  variantLabel: string | null;
  /** Issue #3558 — the line names no variant that can be ordered; `false` on a closed quote. */
  needsVariant?: boolean;
  quantity: number;
  desiredUnitPrice: number | null;
  agreedUnitPrice: number | null;
  lineNote: string | null;
  /** `specs/208-quote-line-editing/` (FR-001) — the representative's description; absent on older replies. */
  lineDescription?: string | null;
  lineCurrency: string;
  discountPercent: number | null;
  taxRate?: number;
  /**
   * Feature 146 — the reference unit price stored when the line was created
   * ("price at request"); `null` = none stored, so the screen asks for the
   * customer's current price instead (FR-006).
   */
  referencePrice?: { amount: number; currency: string; capturedAt: string } | null;
  /** Feature 146 — the customer's proposal, surviving admin revisions (FR-002). */
  customerProposedUnitPrice?: number | null;
  packagingUnitName?: string | null;
  packagingUnitBaseQuantity?: number | null;
  /**
   * Feature 155 (FR-030) — set by the admin read when the line is below its
   * product's current minimum; `null`/absent when it is fine. Informs only.
   */
  minimumWarning?: MinimumWarning | null;
  /** Feature 159 — the line's group (`itemGroups[].id`), `null` = ungrouped. */
  groupId?: string | null;
  /** Feature 159 — order within the line's section. */
  position?: number;
  /**
   * `specs/202-product-visibility-rules/` (FR-043) — admin replies only, for an administrator
   * restricted to a visibility category: the line's product (or variant) is visible to them only
   * through a "≥ 0" condition met at price 0. The product fact, whatever the agreed price; the
   * screen shows the marker only while the line has no agreed price above 0 (Q3).
   */
  noFixedPrice?: true;
}

/** Whether Modify's save sends this line in `items`: it names a product and a quantity above 0. */
function sendsLine(l: { productId: string; quantity: string }): boolean {
  return l.productId.trim().length > 0 && Number(l.quantity) > 0;
}

/**
 * Q3 under Modify for a kept or split line. The field opens with the agreed price or, without one,
 * the customer's desired price (or their current price), and neither of the latter is agreed: the
 * stored agreed price decides until the operator edits the field (its text differs from the one
 * the card opened with), and from then on the typed price does.
 */
function showsNoFixedPriceOnStoredLine(
  marked: boolean,
  storedAgreed: number | null,
  edited: boolean,
  typedAgreed: number | null,
): boolean {
  return showsNoFixedPrice(marked, edited ? typedAgreed : storedAgreed);
}

interface AdminRfqEvent {
  id: string;
  eventType: string;
  actorAdminUserId: string | null;
  actorCustomerAccountId: string | null;
  actorRoleLabel: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

interface RfqOrganization {
  id: string;
  name: string;
  legalName: string | null;
  /** `null` for a personal Organization, whose tax id is a placeholder (#767). */
  taxId: string | null;
  isPersonal?: boolean;
  vatStatus: string;
}
/** A private person is charged VAT but is no VAT payer, so their status has a label of its own. */
function rfqVatStatusKey(organization: RfqOrganization): string {
  const personal = organization.isPersonal && organization.vatStatus === 'vat_payer';
  return `rfq.detail.vatStatus.${organization.vatStatus}${personal ? '_personal' : ''}`;
}
interface RfqCustomer {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
}

interface AdminRfqDetail {
  id: string;
  /** Customer-facing business ID (feature: quote-request businessId). */
  businessId?: string;
  organizationId: string;
  customerAccountId: string;
  /** Feature 146 — the channel the request was raised on; `null` = system default. */
  salesChannelId?: string | null;
  organization?: RfqOrganization | null;
  customer?: RfqCustomer | null;
  createdByAdminUserId: string | null;
  assignedAdminUserId: string | null;
  status: RfqStatus;
  awaitingCustomerRevisionAcceptance: boolean;
  currentRevisionNumber: number;
  headerNote: string | null;
  cancellationReason: string | null;
  customFieldValues?: Record<string, unknown>;
  /** Feature 159 — every group, empty ones included, in order. */
  itemGroups?: LineGroup[];
  /** In display order. */
  items: AdminRfqItem[];
  /** `specs/208-quote-line-editing/` (FR-020) — every separator, empty groups' included; absent on older replies. */
  separators?: QuoteRequestSeparator[];
  events: AdminRfqEvent[];
  submittedAt: string | null;
  approvedAt: string | null;
  canceledAt: string | null;
  completedAt: string | null;
  expiredAt: string | null;
  expiresAt: string | null;
  convertedOrderId: string | null;
  /**
   * `specs/192-quote-request-draft-share/` — admin replies only. `false` while an
   * operator's quote is not shared with its customer yet; absent on replies that
   * predate the feature, which read as shared (FR-002).
   */
  sharedWithCustomer?: QuoteRequest['sharedWithCustomer'];
  sharedAt?: QuoteRequest['sharedAt'];
  /** The days applied when the quote is shared; `null` = no deadline. Unshared quotes only. */
  shareValidityDays?: QuoteRequest['shareValidityDays'];
  /** Flat VAT rate (fraction) applied to this quote's net prices. */
  taxRate?: number;
  /** Issue #3166 — how to read the rate; absent on an older backend. */
  taxRateStatus?: QuoteRequest['taxRateStatus'];
  /** `specs/199-quote-request-parties/` (FR-020) — the document currency; absent on older replies. */
  currency?: QuoteRequest['currency'];
  /** `specs/199-quote-request-parties/` — payer, branch and contact; absent on older replies. */
  parties?: QuoteRequest['parties'];
  /** `specs/219-quote-base-document/` (admin-api §5) — the quote's base-document chain. */
  baseQuote?: BaseQuoteChainFields['baseQuote'];
  baseQuoteOutOfReach?: boolean;
  baseQuoteOnShare?: BaseQuoteChainFields['baseQuoteOnShare'];
  derivedQuotes?: BaseQuoteChainFields['derivedQuotes'];
  derivedQuotesOutOfReach?: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
}

// `specs/219-quote-base-document/` (FR-057) — a Superseded quote is final: no transition is offered.
const TERMINAL: RfqStatus[] = ['Approved', 'Completed', 'Canceled', 'Expired', 'Superseded'];

/**
 * The statuses on which the operator's validity deadline still decides
 * something: the two the customer can still accept a revision from, and the
 * one they can still convert to an order. On a Canceled, Completed or
 * (worker-)Expired request the deadline decides nothing, so saying it lapsed
 * would be crying wolf over a record that is closed for another reason.
 */
const VALIDITY_MATTERS_ON: RfqStatus[] = ['Pending', 'Created from admin', 'Approved'];

const STATUS_VARIANT: Record<
  RfqStatus,
  'default' | 'secondary' | 'success' | 'warning' | 'destructive'
> = {
  'Created from admin': 'warning',
  Pending: 'warning',
  Approved: 'success',
  Completed: 'default',
  Canceled: 'destructive',
  Expired: 'secondary',
  Superseded: 'secondary',
};

export function RfqDetail(): ReactNode {
  const { language, tPlural } = useTranslationContext();
  const t = useTranslation('core');
  const { confirm, confirmDialog } = useConfirmDialog();
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const returnTo = readReturnTo(searchParams);
  const location = useLocation();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  /** Bumped to move the focus to the page alert once it shows (`specs/219-quote-base-document/`). */
  const [focusAlert, setFocusAlert] = useState(0);
  /** Issue #3558 — the line whose variant is being set. */
  const [variantLine, setVariantLine] = useState<{ id: string; productName: string } | null>(null);
  const pageAlertRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (focusAlert > 0) pageAlertRef.current?.focus();
  }, [focusAlert]);
  /**
   * `specs/192-quote-request-draft-share/` — the last refused share, in the
   * `error` place above the tabs: its sentence and, for unpriced lines, which
   * ones. *Create and share* hands one over through navigation state when the
   * quote was created but its share was refused (FR-020); it is read once.
   */
  const [shareRefusal, setShareRefusal] = useState<ShownShareRefusal | null>(() => shareRefusalFromArrival(location.state));
  useEffect(() => {
    if (shareRefusalFromArrival(location.state) === null) return;
    // Said once: a reload or a way back to this entry does not repeat it.
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [location.pathname, location.search, location.state, navigate]);
  /**
   * Issue #1499 (SALES-17, DEC-12 a) — an action's result is said beside the
   * control that caused it, in a region mounted empty from the first render:
   * the header's actions for Approve, Cancel, the basket, the PDFs and the
   * copied number, and the Modify save bar for a stored revision.
   */
  const actionStatus = useInlineStatus();
  const [modifySaved, setModifySaved] = useState<string | null>(null);
  const clearModifySaved = useCallback((): void => setModifySaved(null), []);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /**
   * A share is asked before `busy` is set (the question is not the
   * work, so no spinner while it is open); this guard holds from the first click,
   * so a second click before the dialog renders asks nothing twice.
   */
  const shareStarted = useRef(false);
  /**
   * `specs/197-universal-record-tabs/` WP-7 (RT12, FR-013) — the tab the
   * address asks for. Which tab that opens is decided once the request is read
   * (`activeRfqTab`): Modify only while the request can be modified, a
   * contributed tab only while it is drawn, anything else Overview, with the
   * address left as it is.
   */
  const requestedTab = searchParams.get('tab');
  /**
   * Issue #3238 — a role reading the quote through `rfqs:read` alone is offered no
   * write: no status step, no menu of actions, no Modify tab, no party change, no
   * base-quote choice and no custom-field edit. Every one is refused by the server
   * without `rfqs:handle`.
   */
  const { hasPermission } = useAuth();
  const canHandle = hasPermission('rfqs:handle');
  /**
   * Issue #1469 — the Modify card mounts the first time its tab is asked for (not
   * with the page: it asks for the customer's prices on open) and then stays
   * mounted, hidden, so its draft survives a switch to another tab — one of the
   * screen's own or a contributed one. Set while rendering, so `?tab=modify`
   * mounts it on first paint.
   */
  const [modifyOpened, setModifyOpened] = useState(requestedTab === 'modify' && canHandle);
  if (requestedTab === 'modify' && canHandle && !modifyOpened) setModifyOpened(true);
  // Selecting a tab replaces the history entry and keeps every other query
  // parameter (`returnTo`) and the navigation state (RT12).
  const setTab = useCallback(
    (next: string): void => {
      setSearchParams(
        (prev) => {
          const sp = new URLSearchParams(prev);
          sp.set('tab', next);
          return sp;
        },
        { replace: true, state: location.state },
      );
    },
    [setSearchParams, location.state],
  );
  // Feature 153 — the quote PDF dialog (download or send) and its outcome line.
  const tPdf = useTranslation('quote_requests');
  // Issue #1452 (UX audit DS-20) — the sidebar column is drawn only while something fills
  // it: with every contributor off, or refused, the screen is the single column it was.
  const sidebarShown = useAdminZone('quote_request.detail.sidebar', { quoteRequestId: id ?? '' }).length > 0 && id !== undefined;
  // `specs/197-universal-record-tabs/` WP-7 (RT10 – RT12): the tabs other modules add, between
  // Modify and History. The kit has already applied both presence axes and the permission, and
  // reserves the screen's own ids from the zone's declaration.
  const tabZoneProps = useMemo(() => ({ quoteRequestId: id ?? '' }), [id]);
  const contributed = useRecordTabZone('quote_request.detail.tabs', tabZoneProps, {
    fallback: (
      <p role="status" className="text-sm text-muted-foreground">
        {t('common.state.loading')}
      </p>
    ),
  });
  const { isPresent } = useModulePresence();
  const [pdfMode, setPdfMode] = useState<QuoteRequestPdfMode | null>(null);
  const [historyNonce, setHistoryNonce] = useState(0);
  // Bumped when the operator takes the "set a new deadline" shortcut out of the
  // lapsed banner, so the Modify tab opens with the deadline field focused
  // rather than at the top of a form the operator then has to scan.
  const [validityFocusNonce, setValidityFocusNonce] = useState(0);
  /**
   * Issue #1469 (UX audit SALES-03) — the Modify tab's draft. The card stays
   * mounted (hidden) across tab switches so the draft survives them; it tells
   * this screen whether it holds unsaved changes and hands over its save, so a
   * navigation away asks Save / Discard / Stay and the header's actions that
   * act on the *stored* revision wait until the draft is saved or discarded.
   * A new epoch remounts the card from the stored request (after its own save,
   * or a Discard).
   */
  const [modifyDirty, setModifyDirty] = useState(false);
  const [modifyEpoch, setModifyEpoch] = useState(0);
  const modifySaveRef = useRef<(() => Promise<boolean>) | null>(null);

  // Issue #1447 (DS-14, SALES-06) — a skeleton on the first load only. Approve,
  // Cancel, a Modify save and a custom-field save re-read with the request still
  // on screen and its tab open, marked `aria-busy`.
  const resource = useDetailResource<AdminRfqDetail>(id ?? '', async () => {
    if (!id) return null;
    try {
      const res = await apiClient.get<{ data: AdminRfqDetail }>(
        `/api/v1/admin/quote-requests/${id}`,
      );
      return res.data;
    } catch (err) {
      // An unknown id and an out-of-scope request both answer 404 (feature
      // 146, C1); either is "not found" here, in the operator's language.
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  });
  const rfq = resource.data;
  // The breadcrumb names the quote request as the page title does ("…" until it has loaded).
  useBreadcrumbTrail([{ label: rfq === null ? '' : t('rfq.detail.title', { id: rfq.businessId ?? rfq.id.slice(0, 8) }) }]);
  const reread = resource.refresh;
  // `specs/192-quote-request-draft-share/` — once the quote is shared, however the
  // screen learns it (its own share, a re-read), the Modify card starts again from
  // the stored quote: its days field meant "days from sharing" and must not be
  // saved as a new deadline on a quote the customer now sees.
  //
  // Issue #943 — only a change the screen saw happen: the first state read, the quote loading,
  // is where the card starts, not a reset. It used to count as one — `null` (nothing loaded)
  // differed from "not shared yet" — so a quote not shared yet remounted the card as it loaded,
  // and the card opened on `?tab=modify` sent every request it makes on opening twice.
  const unsharedNow = rfq === null ? null : rfq.sharedWithCustomer === false;
  const unsharedBefore = useRef<boolean | null>(unsharedNow);
  useEffect(() => {
    if (unsharedNow === null || unsharedBefore.current === unsharedNow) return;
    const known = unsharedBefore.current !== null;
    unsharedBefore.current = unsharedNow;
    if (!known) return;
    setModifyDirty(false);
    setModifyEpoch((n) => n + 1);
  }, [unsharedNow]);
  // A re-read clears the previous action's error, as the old full reload did.
  const refresh = useCallback(async (): Promise<void> => {
    setError(null);
    setShareRefusal(null);
    await reread();
  }, [reread]);
  const loadError =
    resource.error === null
      ? null
      : resource.error instanceof ApiError
        ? resource.error.envelope.error.message
        : t('rfq.detail.error.load');

  // Feature 146 (FR-006) — the customer's current price for every line with no
  // stored reference, read by both Overview and Modify.
  const currentPrices = useCurrentPrices(rfq);


  // Issue #1497 (SALES-12) — confirmed first: approving locks the agreed prices
  // and notifies the customer, and it is not undone from this screen.
  const approve = async (): Promise<void> => {
    if (!rfq) return;
    const ok = await confirm({
      title: t('rfq.detail.approveConfirm.title', { id: rfq.businessId ?? rfq.id.slice(0, 8) }),
      message: t('rfq.detail.approveConfirm.message'),
      confirmLabel: t('rfq.detail.approve'),
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    actionStatus.clear();
    try {
      await apiClient.post(
        `/api/v1/admin/quote-requests/${rfq.id}/approve`,
        {},
        { headers: { 'If-Match': `"${rfq.version}"` } },
      );
      actionStatus.show(t('rfq.detail.info.approved'));
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.envelope.error.message : t('rfq.detail.error.approve'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (): Promise<void> => {
    if (!rfq) return;
    setBusy(true);
    setError(null);
    actionStatus.clear();
    try {
      const body = cancelReason.trim().length > 0 ? { reason: cancelReason.trim() } : {};
      await apiClient.post(
        `/api/v1/admin/quote-requests/${rfq.id}/cancel`,
        body,
        { headers: { 'If-Match': `"${rfq.version}"` } },
      );
      actionStatus.show(t('rfq.detail.info.canceled'));
      setCancelReason('');
      setCancelOpen(false);
      await refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.envelope.error.message : t('rfq.detail.error.cancel'));
    } finally {
      setBusy(false);
    }
  };

  // Issue #170 — the operator's conversion prepares the basket of the customer
  // who owns the request, through the admin route. It used to post to the
  // storefront's `convert-to-order`, which is customer-only: an administrator's
  // session got a 401, which signs the operator out. Confirmed first, because
  // it replaces what that customer's basket holds.
  const convert = async (): Promise<void> => {
    if (!rfq) return;
    const ok = await confirm({
      title: t('rfq.detail.convert.title'),
      message: t('rfq.detail.convert.confirm'),
      confirmLabel: t('rfq.detail.convert.placeOrder'),
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    actionStatus.clear();
    try {
      const res = await apiClient.post<{ data: AdminPrepareCustomerBasketResponse }>(
        `/api/v1/admin/quote-requests/${rfq.id}/prepare-customer-basket`,
        {},
      );
      // `specs/205-quote-conversion-line-consolidation/` — fewer basket lines than quote lines:
      // matching lines were merged, and the operator is told so.
      const merged = res.data.itemCount < rfq.items.length;
      actionStatus.show(
        t(merged ? 'rfq.detail.convert.successMerged' : 'rfq.detail.convert.success', { count: res.data.itemCount }),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.envelope.error.message : t('rfq.detail.convert.error'));
    } finally {
      setBusy(false);
    }
  };

  // `specs/192-quote-request-draft-share/` (US2) — the one action that shows the
  // quote to its customer and tells them. Asked first, because it cannot be
  // undone (FR-025): the question names who is told and the validity written.
  const share = async (): Promise<void> => {
    if (!rfq || shareStarted.current) return;
    shareStarted.current = true;
    try {
      await shareAsked(rfq);
    } finally {
      shareStarted.current = false;
    }
  };
  const shareAsked = async (rfq: AdminRfqDetail, acceptedMeanwhile = false): Promise<void> => {
    // `specs/219-quote-base-document/` (FR-053, FR-055) — what the share does to the base, said in
    // the question; nothing about a base out of reach.
    const baseSentence = baseQuoteShareSentence(tPdf, (status) => rfqStatusLabels.label(t, status as RfqStatus), {
      baseQuote: rfq.baseQuote,
      choice: rfq.baseQuoteOnShare,
    });
    const ok = await confirm({
      title: tPdf('share.confirm.title', { id: rfq.businessId ?? rfq.id.slice(0, 8) }),
      // `specs/219-quote-base-document/` — what happens to the base, in a paragraph of its own.
      message: (
        <>
          <p>
            {shareConfirmMessage(tPdf, (key, count, params) => tPlural('quote_requests', key, count, params), {
          customer: shareCustomerName(tPdf, rfq.customer),
          days: rfq.shareValidityDays ?? null,
          now: new Date(),
          language,
        })}
          </p>
          {/* Review round 4: asked again because the customer accepted the base meanwhile — said first. */}
          {acceptedMeanwhile && rfq.baseQuote ? (
            <p className="mt-2 font-medium">{tPdf('base.share.acceptedMeanwhile', { id: rfq.baseQuote.businessId })}</p>
          ) : null}
          {baseSentence !== null ? <p className="mt-2">{baseSentence}</p> : null}
        </>
      ),
      confirmLabel: tPdf('share.action'),
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    setShareRefusal(null);
    actionStatus.clear();
    try {
      await apiClient.post(
        `/api/v1/admin/quote-requests/${rfq.id}/share`,
        // The base's status as the question showed it (FR-055); none for a base out of reach.
        rfq.baseQuote ? { confirmedBaseQuoteStatus: rfq.baseQuote.status } : {},
        { headers: { 'If-Match': `"${rfq.version}"` } },
      );
      actionStatus.show(tPdf('share.success'));
      setHistoryNonce((n) => n + 1);
      await refresh();
      titleRef.current?.focus();
    } catch (err) {
      const refusal = shareRefusalOf(err);
      if (refusal === null) {
        // No envelope to show: the operator gets a sentence, the console the whole failure.
        console.error('[quote_requests] share failed without an API refusal', { quoteRequestId: rfq.id, error: err });
        setError(tPdf('share.error'));
        return;
      }
      if (refusal.code === ERROR_CODES.RFQ_BASE_QUOTE_ACCEPTED) {
        // Nothing was shared: read the quote again and ask again, now with the base accepted and
        // saying so. A re-read that fails says the server's refusal instead, in the page alert.
        let fresh: AdminRfqDetail;
        try {
          fresh = (await apiClient.get<{ data: AdminRfqDetail }>(`/api/v1/admin/quote-requests/${rfq.id}`)).data;
        } catch (readError) {
          console.error('[quote_requests] re-read after RFQ_BASE_QUOTE_ACCEPTED failed', { quoteRequestId: rfq.id, error: readError });
          setShareRefusal(refusal);
          setFocusAlert((n) => n + 1);
          return;
        }
        await refresh();
        setBusy(false);
        await shareAsked(fresh, true);
        return;
      }
      if (shareRefusalNeedsReread(refusal)) {
        // The screen catches up with the server before it says anything.
        if (shareRefusalIsAlreadyShared(refusal)) setHistoryNonce((n) => n + 1);
        await refresh();
      }
      if (shareRefusalIsAlreadyShared(refusal)) {
        // Somebody else shared it meanwhile: what the operator wanted is done,
        // so it is news, not an error.
        actionStatus.show(refusal.message, 'info');
      } else {
        setShareRefusal(refusal);
        // `specs/219-quote-base-document/` (ui.md §2) — after a conflict the focus goes to the message.
        if (refusal.code === ERROR_CODES.VERSION_CONFLICT) setFocusAlert((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  /** `specs/219-quote-base-document/` — a refused choice save, said in the page alert with the focus. */
  const choiceRefused = async (message: string, reread: boolean): Promise<void> => {
    if (reread) await refresh();
    setError(message);
    setFocusAlert((n) => n + 1);
  };

  const copyId = useCallback(async (): Promise<void> => {
    if (!rfq) return;
    const ref = rfq.businessId ?? rfq.id;
    try {
      await navigator.clipboard.writeText(ref);
      actionStatus.show(t('rfq.detail.copied', { id: ref }), 'info');
    } catch {
      actionStatus.show(t('rfq.detail.copyError'), 'error');
    }
  }, [rfq, t, actionStatus]);

  const draftOpen = modifyDirty && rfq !== null && !TERMINAL.includes(rfq.status);
  /** The leave dialog's *Save* was refused: once the dialog is gone, *Modify* opens and shows why. */
  const [leaveSaveRefused, setLeaveSaveRefused] = useState(false);
  const unsavedGuard = useUnsavedChangesGuard({
    dirty: draftOpen,
    onSave: async () => {
      const saved = (await modifySaveRef.current?.()) ?? false;
      setLeaveSaveRefused(!saved);
      return saved;
    },
    onDiscard: () => {
      setModifyDirty(false);
      setModifyEpoch((n) => n + 1);
    },
    message: t('rfq.detail.modify.unsaved.body'),
  });
  const leaveAsking = unsavedGuard.asking;
  const modifyPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The dialog gives the focus back to what opened it as it closes, so the field takes it after that.
    if (!leaveSaveRefused || leaveAsking) return;
    if (requestedTab !== 'modify') {
      setTab('modify');
      return;
    }
    setLeaveSaveRefused(false);
    if (!focusInvalidDecimal(document)) focusFirstInvalidField(modifyPanelRef.current);
  }, [leaveSaveRefused, leaveAsking, requestedTab, setTab]);

  if (resource.initialLoading) return <DetailSkeleton label={t('rfq.detail.loading')} />;

  if (!rfq)
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          {loadError ?? t('rfq.detail.notFound')}
          {loadError !== null ? (
            <Button variant="outline" size="sm" onClick={(): void => void refresh()}>
              {t('common.action.retry')}
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    );

  const displayId = rfq.businessId ?? rfq.id.slice(0, 8);
  const isTerminal = TERMINAL.includes(rfq.status);
  /** Modify is drawn while the request can still change and the reader may change it. */
  const modifyDrawn = !isTerminal && canHandle;
  // `specs/199-quote-request-parties/` (FR-020) — the quote's own currency; a reply that
  // predates it falls back to the first line's, as before.
  const currency = rfq.currency ?? rfq.items[0]?.lineCurrency ?? 'PLN';
  // Quote prices are net; surface VAT + gross so the total matches the order
  // it converts into. The rates are resolved server-side: the buyer's present
  // one, or the order's own once the quote became one (issue #3166).
  // Exact decimal arithmetic (issue #417): the VAT per rate, half-up.
  // Spec 208 — the read table (`QuoteLinesReadTable`) prints them: one VAT row per rate.
  const totals = quoteTotals(rfq.items, rfq);
  const vatRows = totals?.vatRows ?? [];

  // The operator's validity deadline, read once per render against the same
  // clock every branch below uses.
  const validity = rfqValidity(rfq.expiresAt, new Date());
  const validityLapsed = validity.kind === 'lapsed' && VALIDITY_MATTERS_ON.includes(rfq.status);
  // `modify` is the only operation that writes `expiresAt`, and it refuses any
  // status but these two — so on an Approved request the deadline can no
  // longer be moved at all, and the banner says so instead of pointing at a
  // tab that is not rendered.
  const validityReDatable = rfq.status === 'Pending' || rfq.status === 'Created from admin';
  // An own tab the screen draws, or a contributed one drawn now; anything else opens Overview
  // and the address is left alone (RT12, FR-014).
  // Modify not drawn for a read-only role opens Overview, as on a closed request.
  const tab = activeRfqTab(requestedTab, { terminal: !modifyDrawn, contributed: contributed.tabs.map((item) => item.id) });
  const ownTabBody = tab === 'overview' || tab === 'history';
  // `specs/192-quote-request-draft-share/` — strictly `false`: a reply without the
  // key (one that predates the feature) is a quote the customer already sees.
  const unshared = rfq.sharedWithCustomer === false;
  // A closed quote has nothing left to share: it stays *Not shared* (a fact,
  // as in the list), but nothing on it speaks of a share still to come.
  const shareAhead = unshared && !isTerminal;
  const shareDays = validityDeadlineDays(rfq.shareValidityDays);

  const openValidityEditor = (): void => {
    setTab('modify');
    setValidityFocusNonce((n) => n + 1);
  };

  // Issue #1499 (SALES-17) — at most one banner above the tabs, by priority.
  const pageNotice = rfqPageNotice({
    error: (error ?? loadError) !== null || shareRefusal !== null,
    validityLapsed,
    draftOpen,
    onModifyTab: tab === 'modify',
  });

  // Action buttons live in the PageHeader's top-right slot — mirroring the
  // Order detail view — rather than in an in-body status row. Issue #1497
  // (SALES-12): one primary per view (`DetailHeaderActions`). The next step of
  // the status is the one filled button — Approve on a Pending request, Prepare
  // the customer's basket on an Approved one — and every other status has none
  // (Von Restorff). The PDFs and Cancel are the long tail, in "More", Cancel
  // last and set apart from the rest (Hick; Fitts: distance, not proximity).
  //
  // Approve and Prepare basket are disabled past the deadline, because both can
  // now only answer 410: convert-to-order is refused outright, and approving
  // moves a lapsed request into `Approved`, which `modify` refuses — so the
  // deadline could never be moved afterwards and the quote would be unusable by
  // either party. The banner below carries the reason and the remedy; a
  // disabled button cannot.
  //
  // While the Modify draft is unsaved, Approve, Convert and the PDF would act on
  // the stored revision, not on what the operator sees: they wait, and say why.
  const variantsMissing = rfq.items.filter((line) => line.needsVariant === true).length;
  const draftBlocked = draftOpen
    ? { 'aria-describedby': DRAFT_NOTE_ID, title: t('rfq.detail.modify.unsaved.blocked') }
    : {};
  const busyMarker = busy ? { 'aria-busy': true } : {};
  let primaryAction: ReactNode = null;
  if (canHandle && rfq.status === 'Pending') {
    primaryAction = (
      <Button
        onClick={(): void => void approve()}
        disabled={busy || validityLapsed || draftOpen}
        {...busyMarker}
        {...draftBlocked}
      >
        {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Check aria-hidden="true" />}
        {t('rfq.detail.approve')}
      </Button>
    );
  }
  // `specs/192-quote-request-draft-share/` (US2) — the next step of a quote not
  // shared yet is sharing it. Like Approve, it waits for an unsaved Modify draft:
  // it would share the stored lines, not the ones on screen.
  if (canHandle && unshared && rfq.status === 'Created from admin') {
    primaryAction = (
      <Button onClick={(): void => void share()} disabled={busy || draftOpen} {...busyMarker} {...draftBlocked}>
        {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <Share2 aria-hidden="true" />}
        {tPdf('share.action')}
      </Button>
    );
  }
  // Follow-up to #2291 — a basket belongs to a member of the quote's branch
  // (`specs/199-quote-request-parties/` FR-009b): for a head-office contact, or
  // one who left the tree, the backend can only answer 409
  // `head_office_contact_basket`. As on the storefront, the step is not offered;
  // the parties card is where the contact is handed over to a branch account.
  // An older reply without parties keeps the step.
  // Issue #3309 — whose VAT the totals show: `payerShown` of the backend's `quote-vat.ts`.
  const vatIsPayers =
    rfq.parties?.payer != null &&
    rfq.parties.payer.organizationId !== rfq.parties.branch.organizationId &&
    (unshared || rfq.parties.payerFixedAt !== null);
  const contactTakesBasket = rfq.parties === undefined || rfq.parties.contact.role === 'branch';
  if (canHandle && rfq.status === 'Approved' && contactTakesBasket) {
    primaryAction = (
      <Button
        onClick={(): void => void convert()}
        disabled={busy || validityLapsed || draftOpen}
        {...busyMarker}
        {...draftBlocked}
      >
        {busy ? <Loader2 aria-hidden="true" className="motion-safe:animate-spin" /> : <FileText aria-hidden="true" />}
        {t('rfq.detail.convert.placeOrder')}
      </Button>
    );
  }
  // Feature 153 — every state of the quote (owner answer Q3); only while the
  // document templates facility is present (FR-060), and the send only while
  // the transactional e-mails are too (FR-099).
  // The PDF stays behind `rfqs:handle` on the server: it may remember the template it was asked for.
  const pdfPresent = canHandle && isPresent('document_templates');
  // Not while the quote is unshared (FR-007): the customer may not receive what
  // their account does not show yet. Preview and download stay.
  const pdfSendPresent = pdfPresent && isPresent('transactional_emails') && !unshared;
  const draftBlockedTitle = draftOpen ? t('rfq.detail.modify.unsaved.blocked') : undefined;
  const headerActions = (
    <DetailHeaderActions primary={primaryAction} moreDisabled={busy} status={actionStatus.props}>
      {/* `specs/219-quote-base-document/` (FR-001; ui.md §1) — first in More, in every status, so More
          is never empty and never starts with a separator. An open Modify draft does not hold it back:
          leaving asks Save / Discard / Stay. Without `rfqs:handle` nothing in More is offered, so the
          menu is not drawn at all (issue #3238). */}
      {canHandle ? (
        <RowActionMenuItem
          onSelect={(): void => {
            void navigate(`/quote-requests/new?baseQuoteId=${rfq.id}`);
          }}
        >
          <CopyPlus aria-hidden="true" />
          {tPdf('base.action')}
        </RowActionMenuItem>
      ) : null}
      {pdfPresent ? <RowActionMenuSeparator /> : null}
      {pdfPresent ? (
        <RowActionMenuItem onSelect={(): void => setPdfMode('download')} disabled={draftOpen} title={draftBlockedTitle}>
          <FileDown aria-hidden="true" />
          {tPdf('pdf.export')}
        </RowActionMenuItem>
      ) : null}
      {pdfSendPresent ? (
        <RowActionMenuItem onSelect={(): void => setPdfMode('send')} disabled={draftOpen} title={draftBlockedTitle}>
          <Send aria-hidden="true" />
          {tPdf('pdf.send')}
        </RowActionMenuItem>
      ) : null}
      {canHandle && !isTerminal ? <RowActionMenuSeparator /> : null}
      {canHandle && !isTerminal ? (
        <RowActionMenuItem
          destructive
          onSelect={(): void => {
            setError(null);
            setCancelOpen(true);
          }}
        >
          <XCircle aria-hidden="true" />
          {t('rfq.detail.cancelRfq')}
        </RowActionMenuItem>
      ) : null}
    </DetailHeaderActions>
  );

  return (
    <>
      <PageHeader
        back={
          // Opened from another screen that named its own address: the way back leads
          // there, and says only "Back".
          returnTo
            ? { label: t('common.action.back'), to: returnTo }
            : { label: t('rfq.list.title'), to: '/quote-requests' }
        }
        title={
          // `specs/219-quote-base-document/` (final review, item 6) — where the focus lands after a
          // share takes its own button away; the header's status line announces the result.
          <span ref={titleRef} tabIndex={-1} className="inline-flex items-center gap-2.5 outline-none">
            <button
              type="button"
              onClick={(): void => void copyId()}
              title={t('rfq.detail.copyHint')}
              className="inline-flex items-center gap-1.5 hover:opacity-80"
            >
              {t('rfq.detail.title', { id: displayId })}
              <Copy className="size-3.5 opacity-60" />
            </button>
            <Badge variant={STATUS_VARIANT[rfq.status]} className="text-xs font-medium">
              {rfqStatusLabels.label(t, rfq.status)}
            </Badge>
            {unshared ? (
              <Badge variant="outline" className="gap-1 text-xs font-medium">
                <EyeOff className="size-3" aria-hidden="true" />
                {tPdf('share.badge.unshared')}
              </Badge>
            ) : null}
            {/* Awaiting the customer is not true of a quote the customer cannot see yet. */}
            {rfq.awaitingCustomerRevisionAcceptance && !unshared ? (
              <Badge variant="warning" className="text-xs font-medium">
                {t('rfq.detail.badge.awaitingRevision')}
              </Badge>
            ) : null}
            {validityLapsed ? (
              <Badge variant="destructive" className="gap-1 text-xs font-medium">
                <CalendarX className="size-3" aria-hidden="true" />
                {t('rfq.detail.badge.validityEnded')}
              </Badge>
            ) : null}
          </span>
        }
        description={
          <span>
            {/* Issue #1499 (SALES-17) — why the request was canceled is part of the
                record's state, so it leads the meta line rather than standing as an
                error banner above the tabs. The line is clamped to one row; the
                `title` carries a long reason in full, and a screen reader reads it all. */}
            {rfq.cancellationReason ? (
              <span className="font-medium text-destructive" title={rfq.cancellationReason}>
                <XCircle aria-hidden="true" className="mr-1 inline size-3.5 align-[-2px]" />
                {t('rfq.detail.badge.cancelReason', { reason: rfq.cancellationReason })}
                {' · '}
              </span>
            ) : null}
            {t('rfq.detail.meta.created', { date: formatDateTime(rfq.createdAt, language) })}
            {/* `specs/192-quote-request-draft-share/` — whether the customer sees it,
                and, until they do, the days its validity will count from sharing. */}
            {shareAhead
              ? ` · ${tPdf('share.meta.unshared')}${
                  shareDays !== null
                    ? ` · ${tPlural('quote_requests', 'share.meta.validityDays', shareDays, { days: shareDays })}`
                    : ''
                }`
              : rfq.sharedAt
                ? ` · ${tPdf('share.meta.shared', { date: formatDateTime(rfq.sharedAt, language) })}`
                : ''}
            {rfq.submittedAt
              ? ` · ${t('rfq.detail.meta.submitted', { date: formatDateTime(rfq.submittedAt, language) })}`
              : ''}
            {/* Three different sentences about three different dates: the
                status the expiry worker set, a deadline still ahead, and one
                already behind. The last used to render as "expires <date>",
                which reads as a promise the platform is no longer keeping. */}
            {rfq.expiredAt
              ? ` · ${t('rfq.detail.meta.expired', { date: formatDateTime(rfq.expiredAt, language) })}`
              : validity.kind === 'active'
                ? ` · ${t('rfq.detail.meta.expires', { date: formatDateTime(validity.expiresAt, language) })}`
                : validity.kind === 'lapsed'
                  ? ` · ${t('rfq.detail.meta.validityEnded', { date: formatDateTime(validity.expiresAt, language) })}`
                  : ''}
          </span>
        }
        // Issue #3238 — a reader is offered nothing here, and its status line only ever answers an
        // action: no empty action area is drawn for them.
        {...(canHandle ? { actions: headerActions } : {})}
        // The unshared line below sits close under the header; the header owns the gap.
        {...(shareAhead ? { className: 'mb-2' } : {})}
      />
      {/* `specs/192-quote-request-draft-share/` — who sees a quote not shared yet,
          in plain text under the header while it is unshared and open. Not in the meta
          line (clamped to one row), not a page notice (one at a time, so an error
          would hide it), and not an alert: a standing fact, not news. */}
      {shareAhead ? (
        <p className="mb-6 text-sm text-muted-foreground">{tPdf('share.unshared.notice')}</p>
      ) : null}
      {rfq.convertedOrderId && hasPermission('orders:read') ? (
        <p className="mb-6 text-sm">
          <Link to={`/orders/${rfq.convertedOrderId}`} className="underline underline-offset-2">
            {tPdf('detail.order.link')}
          </Link>
        </p>
      ) : null}

      {pageNotice === 'error' ? (
        <Alert ref={pageAlertRef} tabIndex={-1} variant="destructive" className="mb-4">
          <AlertDescription>
            {shareRefusal !== null && error === null ? (
              <ShareRefusalText
                refusal={shareRefusal}
                // The prices are set under Modify, which a closed quote does not have.
                {...(modifyDrawn ? { onGoToPrices: (): void => setTab('modify') } : {})}
              />
            ) : (
              (error ?? loadError)
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {pdfMode ? (
        <QuoteRequestPdfDialog
          quoteRequestId={rfq.id}
          mode={pdfMode}
          onClose={(): void => setPdfMode(null)}
          onDone={(outcome): void => {
            actionStatus.show(outcome.message, outcome.kind);
            if (pdfMode === 'send') setHistoryNonce((n) => n + 1);
          }}
        />
      ) : null}

      {/* The lapsed deadline states its own consequence and its own remedy,
          because the two buttons it disables cannot: a disabled control is
          removed from the tab order and announces no reason. */}
      {pageNotice === 'validity' && validity.kind === 'lapsed' ? (
        <Alert variant="warning" className="mb-4">
          <CalendarX className="size-4" aria-hidden="true" />
          <AlertDescription>
            <p className="font-medium">
              {t('rfq.detail.validity.lapsed.headline', {
                date: formatDateTime(validity.expiresAt, language),
              })}
            </p>
            {/* The editable remedy is a step under Modify, which a read-only role does not have. */}
            {/* Issue #3558 — a missing variant offers a date of its own: the notice below says so. */}
            {(validityReDatable && !canHandle) || (!validityReDatable && variantsMissing > 0) ? null : (
              <p className="mt-1">
                {validityReDatable
                  ? t('rfq.detail.validity.lapsed.remedyEditable')
                  : t('rfq.detail.validity.lapsed.remedyLocked')}
              </p>
            )}
            {validityReDatable && canHandle ? (
              <Button
                variant="outline"
                size="sm"
                className="mt-3 bg-card"
                onClick={openValidityEditor}
              >
                <CalendarClock />
                {t('rfq.detail.validity.lapsed.setNewDeadline')}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* What the disabled Approve, basket and PDF entries are described by, whichever
          banner is on screen — the draft's own is only one candidate for the one place. */}
      {draftOpen ? (
        <span id={DRAFT_NOTE_ID} hidden>
          {t('rfq.detail.modify.unsaved.blocked')}
        </span>
      ) : null}
      {pageNotice === 'draft' ? (
        <Alert variant="warning" className="mb-4">
          <PencilLine className="size-4" aria-hidden="true" />
          <AlertDescription>
            <p>{t('rfq.detail.modify.unsaved.blocked')}</p>
            <Button variant="outline" size="sm" className="mt-3 bg-card" onClick={(): void => setTab('modify')}>
              {t('rfq.detail.modify.unsaved.open')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Issue #3558 — what the quote waits for, in every tab; the control stands beside each line. */}
      {variantsMissing > 0 ? (
        <Alert variant="warning" className="mb-4">
          <AlertTriangle className="size-4" aria-hidden="true" />
          <AlertDescription>
            <p>{tPdf('lineVariant.notice', { count: variantsMissing })}</p>
            {validity.kind === 'none' ? null : (
              <p className="mt-1">
                {tPdf(validity.kind === 'lapsed' ? 'lineVariant.validityEnded' : 'lineVariant.validUntil', {
                  date: formatDateTime(validity.expiresAt, language),
                })}
              </p>
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Issue #1445 (DS-12) — the kit's record tabs: one tab in the tab order,
          ←/→/Home/End, every tab controlling the one panel. `overflow-hidden`
          rounds the strip's corners, but it also clips the Modify tab's
          product-picker dropdown, so the clip is dropped while Modify is open. */}
      <DetailSidebarLayout
        className={SIDEBAR_BESIDE[tab === 'modify' ? '2xl' : 'xl'].grid}
        sidebar={
          sidebarShown && id !== undefined ? (
            // Issue #1452 (UX audit DS-20) — what other modules say about the request, as
            // sections of one card at a sidebar's width; never a card in a card.
            <aside
              aria-label={tPdf('detail.sidebar.label')}
              className={cn('mb-4 min-w-0', SIDEBAR_BESIDE[tab === 'modify' ? '2xl' : 'xl'].sidebar)}
            >
              <Card>
                <CardContent className="space-y-(--section-gap)">
                  <AdminZone
                  name="quote_request.detail.sidebar"
                  // `specs/219-quote-base-document/` (R-10) — the base's id, only when the reader may read it.
                  props={{ quoteRequestId: id, quoteRequestVersion: rfq.version, ...(rfq.baseQuote ? { baseQuoteRequestId: rfq.baseQuote.id } : {}) }}
                  chrome="section"
                />
                </CardContent>
              </Card>
            </aside>
          ) : null
        }
      >
        <RecordTabs
          className={cn(
            'mb-4',
            tab !== 'modify' && 'overflow-hidden',
            sidebarShown && cn('min-w-0', SIDEBAR_BESIDE[tab === 'modify' ? '2xl' : 'xl'].tabs),
          )}
          items={[
            { value: 'overview', label: t('rfq.detail.tabs.overview'), icon: <ClipboardList /> },
            ...(modifyDrawn
              ? [
                  {
                    value: 'modify' as const,
                    label: t('rfq.detail.tabs.modify'),
                    icon: <PencilLine />,
                    // Issue #1469 — the tab holds the unsaved draft: a dot, and these words.
                    unsaved: draftOpen ? t('rfq.detail.tabs.modifyUnsaved') : undefined,
                  },
                ]
              : []),
            // The contributed run goes between Modify and History, which stays last (RT11), each
            // with its own label, count and module, which the kit draws as `data-module` (FR-006b).
            ...contributed.tabs.map((item) => ({
              value: item.id,
              label: item.label,
              module: item.module,
              count: item.count ?? 0,
              ...(item.countLabel === undefined ? {} : { countLabel: item.countLabel }),
            })),
            { value: 'history', label: t('rfq.detail.tabs.history'), icon: <History /> },
          ]}
          value={tab}
          onValueChange={setTab}
          idBase="rfq-detail"
          aria-label={tPdf('detail.tabs.label')}
          panelProps={resource.busyProps}
        >
          {ownTabBody ? (
          <div className="divide-y divide-border [&>*]:py-6 [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">
            {tab === 'overview' ? (
              <>
                {rfq.parties ? (
                  // `specs/199-quote-request-parties/` T045 — payer, branch and contact (FR-002, FR-005).
                  <PartiesCard
                    quote={{
                      id: rfq.id,
                      version: rfq.version,
                      status: rfq.status,
                      salesChannelId: rfq.salesChannelId,
                      sharedWithCustomer: rfq.sharedWithCustomer,
                      parties: rfq.parties,
                      legalName: rfq.organization?.legalName ?? null,
                      isPersonal: rfq.organization?.isPersonal ?? false,
                      vatLine: rfq.organization ? (
                        <p className="text-muted-foreground">
                          {t('rfq.detail.org.vat')}: {t(rfqVatStatusKey(rfq.organization))}
                        </p>
                      ) : null,
                    }}
                    onChanged={async (): Promise<void> => {
                      setHistoryNonce((n) => n + 1);
                      await refresh();
                    }}
                    onSavedMessage={(message): void => actionStatus.show(message)}
                    readOnly={!canHandle}
                  />
                ) : (
                  <div className="grid gap-6 md:grid-cols-2">
                    <Section title={t('rfq.detail.sections.organization')}>
                      {rfq.organization ? (
                        <div className="space-y-1 text-sm">
                          <p className="font-medium">{rfq.organization.name}</p>
                          {rfq.organization.legalName &&
                          rfq.organization.legalName !== rfq.organization.name ? (
                            <p className="text-muted-foreground">{rfq.organization.legalName}</p>
                          ) : null}
                          {rfq.organization.isPersonal ? (
                            <p className="text-muted-foreground">{t('rfq.detail.org.individualCustomer')}</p>
                          ) : rfq.organization.taxId ? (
                            <p className="text-muted-foreground">
                              {t('rfq.detail.org.taxId')}: <strong>{rfq.organization.taxId}</strong>
                            </p>
                          ) : null}
                          <p className="text-muted-foreground">
                            {t('rfq.detail.org.vat')}:{' '}
                            {t(rfqVatStatusKey(rfq.organization))}
                          </p>
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          <code className="font-mono text-xs">{rfq.organizationId}</code>
                        </p>
                      )}
                    </Section>
                    <Section title={t('rfq.detail.sections.customer')}>
                      {rfq.customer ? (
                        <div className="space-y-1 text-sm">
                          <p className="font-medium">
                            {`${rfq.customer.firstName ?? ''} ${rfq.customer.lastName ?? ''}`.trim() ||
                              rfq.customer.email}
                          </p>
                          <p className="text-muted-foreground">
                            <a className="underline underline-offset-2" href={`mailto:${rfq.customer.email}`}>
                              {rfq.customer.email}
                            </a>
                          </p>
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          <code className="font-mono text-xs">{rfq.customerAccountId}</code>
                        </p>
                      )}
                    </Section>
                  </div>
                )}

                {/* `specs/219-quote-base-document/` (FR-011, FR-012) — the quote's base and derived
                    quotes, under the parties; absent when there is nothing to show. */}
                <BaseQuotePanel
                  quote={rfq}
                  statusBadge={(status): ReactNode => (
                    <Badge variant={STATUS_VARIANT[status as RfqStatus] ?? 'secondary'} className="text-xs font-medium">
                      {rfqStatusLabels.label(t, status as RfqStatus)}
                    </Badge>
                  )}
                  onSaved={refresh}
                  onRefused={choiceRefused}
                  disabled={busy || !canHandle}
                />

                {/* Issue #2628 — a quote a sales rep created carries a note written to the
                    customer, not one from them: the title follows who created the request. */}
                {rfq.headerNote ? (
                  <Section
                    title={t(
                      rfq.createdByAdminUserId ? 'rfq.detail.sections.noteForCustomer' : 'rfq.detail.sections.buyerNote',
                    )}
                  >
                    <p className="text-sm">{rfq.headerNote}</p>
                  </Section>
                ) : null}

                <Section
                  title={t('rfq.detail.sections.items')}
                  action={
                    // `specs/199-quote-request-parties/` (FR-020) — the document currency, beside the totals' section.
                    <Badge variant="outline">{tPdf('parties.currencyValue', { currency })}</Badge>
                  }
                >
                  <QuoteLinesReadTable
                    rfq={rfq}
                    currentPrices={currentPrices}
                    currency={currency}
                    totals={totals}
                    // Issue #3558 — who may handle the quote sets a missing variant from here; a reader sees the mark only.
                    variantAction={
                      canHandle
                        ? {
                            disabled: busy || draftOpen,
                            describedBy: draftOpen ? DRAFT_NOTE_ID : undefined,
                            onSet: setVariantLine,
                          }
                        : null
                    }
                    afterTable={
                      // Issue #3309 — the order's own VAT once it is one; until then that of the payer the quote shows, else the buyer's.
                      vatRows.length > 0 && rfq.status !== 'Completed' ? (
                        <p className="mt-2 text-sm text-muted-foreground">{tPdf(vatIsPayers ? 'detail.vatOfPayer' : 'detail.vatMayChange')}</p>
                      ) : null
                    }
                  />
                </Section>
                {/* Feature 055 — operator-defined custom fields for this quote request. */}
                {!isTerminal ? (
                  <CustomFieldValuesPanel
                    entityType="quote_request"
                    values={rfq.customFieldValues ?? {}}
                    readOnly={!canHandle}
                    save={async (values): Promise<void> => {
                      await apiClient.patch(
                        `/api/v1/admin/quote-requests/${rfq.id}`,
                        { customFieldValues: values },
                        { headers: { 'If-Match': `"${rfq.version}"` } },
                      );
                      await refresh();
                    }}
                  />
                ) : null}
              </>
            ) : null}

            {tab === 'history' ? (
              <Section title={t('rfq.detail.history.title')}>
                <RfqHistory key={historyNonce} quoteRequestId={rfq.id} />
              </Section>
            ) : null}
          </div>
          ) : null}

          {/* A contributed tab (spec 197 RT10 item 5): its panel, in the zone's error boundary.
              It saves its own data; the Modify draft below stays mounted, hidden. */}
          {!ownTabBody && tab !== 'modify' ? contributed.renderPanel(tab) : null}

          {/* Issue #1469 — mounted while the request can be modified and only
              hidden on the other tabs, so a tab switch keeps the draft. It sits
              inside the one panel; hidden, it is not exposed on another tab. */}
          {modifyDrawn && modifyOpened ? (
            <div ref={modifyPanelRef} hidden={tab !== 'modify'} data-testid="rfq-modify-panel">
              <ModifyCard
                key={modifyEpoch}
                rfq={rfq}
                currentPrices={currentPrices}
                onSaved={async (): Promise<void> => {
                  // Saved on a quote not shared yet, the customer is told nothing.
                  setModifySaved(unshared ? tPdf('share.modify.saved') : t('rfq.detail.modify.info.saved'));
                  await refresh();
                  setModifyDirty(false);
                  setModifyEpoch((n) => n + 1);
                }}
                setError={setError}
                savedMessage={modifySaved}
                onEdited={clearModifySaved}
                focusValidityNonce={validityFocusNonce}
                remounted={modifyEpoch > 0}
                onDirtyChange={setModifyDirty}
                saveRef={modifySaveRef}
              />
            </div>
          ) : null}
        </RecordTabs>
      </DetailSidebarLayout>

      {/* Panels other modules add to this screen. The host knows none of them;
          with nobody contributing this renders nothing at all. At page level each
          is a card of its own (`chrome="card"`, issue #1437). */}
      {id ? <AdminZone name="quote_request.detail.after" props={{ quoteRequestId: id }} chrome="card" /> : null}

      {cancelOpen ? (
        <CancelDialog
          reason={cancelReason}
          onReasonChange={setCancelReason}
          onConfirm={(): void => void cancel()}
          onClose={(): void => setCancelOpen(false)}
          busy={busy}
          error={error}
          unshared={unshared}
        />
      ) : null}
      {variantLine !== null ? (
        <LineVariantDialog
          quoteRequestId={rfq.id}
          version={rfq.version}
          expiresAt={rfq.expiresAt ?? null}
          line={variantLine}
          onClose={(): void => setVariantLine(null)}
          onSaved={(): void => {
            setVariantLine(null);
            actionStatus.show(tPdf('lineVariant.success'));
            setHistoryNonce((n) => n + 1);
            // Spec 208 — *Modify* holds no draft here (the action waits for it): it starts again from the
            // re-read quote, so its line carries the variant in its name and its catalogue entry. Only
            // after the re-read: a card started before it would keep the line without its variant.
            void refresh().then(() => setModifyEpoch((n) => n + 1));
          }}
        />
      ) : null}
      {confirmDialog}
      {unsavedGuard.dialog}
    </>
  );
}

/**
 * Cancellation modal — captures the (optional) cancellation reason on an
 * overlay rather than stretching the status row, then confirms the cancel.
 *
 * The kit's `ModalDialog` since issue #1474 (SALES-09): named by its title,
 * the reason labelled and focused, Tab held inside, Escape and *Keep RFQ*
 * returning focus to *Cancel RFQ*. A click on the scrim does not close it, so
 * a typed reason is not lost to a stray click, and a refused cancellation is
 * announced here rather than on the page behind the scrim.
 */
/**
 * `specs/192-quote-request-draft-share/` — a refused share: the server's
 * sentence (already in the operator's language, a share hook's own included)
 * and, when lines have no price, which ones (FR-026), so the operator knows
 * what to price under Modify without hunting for it.
 */
function ShareRefusalText({
  refusal,
  onGoToPrices,
}: {
  refusal: ShownShareRefusal;
  onGoToPrices?: () => void;
}): ReactNode {
  const t = useTranslation('quote_requests');
  return (
    <>
      {/* *Create and share* did half of what was asked: say the half that happened first. */}
      {refusal.afterCreate ? <p className="mb-2 font-medium">{t('share.refusal.afterCreate')}</p> : null}
      <p>{refusal.message}</p>
      {refusal.lines.length > 0 ? (
        <>
          <p className="mt-2 font-medium">{t('share.refusal.linesTitle')}</p>
          <ul className="mt-1 list-disc pl-5">
            {refusal.lines.map((line) => {
              const label =
                line.variantLabel !== null
                  ? t('share.refusal.lineVariant', { product: line.productName, variant: line.variantLabel })
                  : line.productName;
              return (
                <li key={line.id}>
                  {line.groupName !== null ? t('share.refusal.lineInGroup', { line: label, group: line.groupName }) : label}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {/* The refusal names its remedy, as the unsaved-draft banner does (the
          banner stays: it lists what to price). */}
      {onGoToPrices && shareRefusalWantsPrices(refusal) ? (
        <Button variant="outline" size="sm" className="mt-3 bg-card" onClick={onGoToPrices}>
          {t('share.refusal.goToPrices')}
        </Button>
      ) : null}
    </>
  );
}

function CancelDialog(props: {
  reason: string;
  onReasonChange: (v: string) => void;
  onConfirm: () => void;
  onClose: () => void;
  busy: boolean;
  error: string | null;
  /** `specs/192-quote-request-draft-share/` — not shared yet: the customer is never told (FR-005). */
  unshared: boolean;
}): ReactNode {
  const t = useTranslation('core');
  const own = useTranslation('quote_requests');
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const errorId = useId();
  return (
    <ModalDialog
      title={t('rfq.detail.cancelDialog.title')}
      onClose={props.onClose}
      busy={props.busy}
      dismissOnScrim={false}
      initialFocusRef={reasonRef}
      widthClassName="max-w-md"
      footer={
        <>
          <Button variant="outline" onClick={props.onClose} disabled={props.busy}>
            {t('rfq.detail.cancelDialog.dismiss')}
          </Button>
          <Button variant="destructive" onClick={props.onConfirm} disabled={props.busy} aria-busy={props.busy}>
            {props.busy ? (
              <Loader2 size={14} aria-hidden="true" className="mr-1 motion-safe:animate-spin" />
            ) : (
              <XCircle size={14} aria-hidden="true" className="mr-1" />
            )}{' '}
            {t('rfq.detail.cancelDialog.confirm')}
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <Label htmlFor="cancel-reason">{t('rfq.detail.cancelReason')}</Label>
        <Textarea
          ref={reasonRef}
          id="cancel-reason"
          value={props.reason}
          onChange={(e): void => props.onReasonChange(e.target.value)}
          placeholder={props.unshared ? own('share.cancel.placeholder') : t('rfq.detail.cancelReasonPlaceholder')}
          rows={3}
          aria-describedby={errorId}
        />
        {/* Mounted before it has text, so a refusal that arrives is announced. */}
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {props.error}
        </p>
      </div>
    </ModalDialog>
  );
}

interface ModifyLineDraft {
  /** Feature 159 — the line's identity in the grouping editor. */
  key: string;
  /** Feature 159 — the group (a group draft's `key`) the line is in; `null` = ungrouped. */
  groupKey: string | null;
  /**
   * The stored line this draft line is (feature 146, FR-034). Sent back so the
   * server keeps what the operator did not change — packaging unit, proposal,
   * stored reference. Absent on a line the operator added, and dropped when
   * the operator switches the line to another product.
   */
  id?: string | undefined;
  /**
   * Feature 159 (research N-33) — the stored line this new line was split off
   * (*Split line*): sent as `splitFromId`, so the server copies that line's
   * packaging unit, proposal, note and reference; the screen reads its name,
   * proposal and reference from it too. Dropped with a product switch.
   */
  splitFromId?: string | undefined;
  productId: string;
  variantId: string | null;
  lineNote: string | null;
  /**
   * `specs/208-quote-line-editing/` (FR-001) — the representative's description as typed; sent
   * trimmed, `null` once cleared (an absent key would keep the stored text).
   */
  lineDescription: string;
  /** The name of a product picked or suggested on this line, for a line with no stored name. */
  productName?: string | undefined;
  /**
   * How a line not stored yet came in: a blank *Add line* (a product chosen on it asks for its
   * accessories), the product browser, or the accessory panel (which never asks again: one level).
   */
  source?: 'addLine' | 'browser' | 'accessory' | undefined;
  quantity: string;
  agreedUnitPrice: string;
  /**
   * The customer's current price for a line that is not a kept stored line
   * (added, or switched to another product), as the prefill probe answered it;
   * `undefined` until it answers, `null` = no price.
   */
  currentPrice?: ReferenceAmount | null | undefined;
  /**
   * `specs/202-product-visibility-rules/` (FR-043) — the marker of a product picked on this
   * line (an added or switched line), as the picker's row carried it. A kept or split line reads
   * the stored line's instead.
   */
  noFixedPrice?: boolean | undefined;
}

/** A row of the *Modify* editor: a product line, or a separator (`specs/208-quote-line-editing/`). */
type ModifyRow = EditorRow<ModifyLineDraft>;

const isModifyLine = (row: ModifyRow): row is ModifyLineDraft => !isSeparatorDraft(row);

/** The product browser's rules on a quote: as the create screen's (no grouped or bundle product). */
const MODIFY_PRODUCT_RULES: ProductBrowserRules = {
  initialStatus: 'active',
  blockedTypes: ['grouped', 'bundle'],
  blockArchived: true,
};

/** Identity, quantity, agreed price, reference and difference, proposed, line total, actions. */
const MODIFY_BASE_COLUMNS = 7;


function ModifyCard({
  rfq,
  currentPrices,
  onSaved,
  setError,
  savedMessage = null,
  onEdited,
  focusValidityNonce,
  remounted = false,
  onDirtyChange,
  saveRef,
}: {
  rfq: AdminRfqDetail;
  /** The current prices `RfqDetail` asked for the lines with no stored reference. */
  currentPrices: CurrentPrices;
  onSaved: () => Promise<void>;
  setError: (msg: string | null) => void;
  /**
   * Issue #1499 (SALES-17) — the last stored revision's result, said in the save bar beside
   * Save revision. The card is remounted after its own save, so it is held by the screen.
   */
  savedMessage?: string | null;
  /** The draft differs again: the last save's result no longer describes it. */
  onEdited?: (() => void) | undefined;
  /** Changes when the operator asked for the deadline field from elsewhere. */
  focusValidityNonce: number;
  /** Issue #1469 — a fresh copy after a save or a Discard, not the operator opening the tab. */
  remounted?: boolean;
  /** Issue #1469 — whether the draft differs from the stored request. */
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
  /** Issue #1469 — this card's save, for the leave dialog's *Save and continue*. */
  saveRef?: { current: (() => Promise<boolean>) | null } | undefined;
}): ReactNode {
  const t = useTranslation('core');
  const tGroups = useTranslation('quote_requests');
  const modifyId = useId();
  // The product browser's one gate, said as the shared `ProductBrowserTrigger` says it (as on create).
  const canBrowseProducts = useAuth().hasPermission('catalog:read');
  const groupLabels = useQuoteLineGroupLabels();
  const splitLabels = useQuoteSplitLineLabels();
  const summaryText = useSectionSummaryText();
  const format = useRfqNumberFormat();
  // Issue #1449 (DS-19) — a refused save is said in the save bar, beside "Save revision",
  // not in the page-top alert the operator has scrolled away from.
  const [saveError, setSaveError] = useState<string | null>(null);
  /**
   * `specs/202-product-visibility-rules/` (FR-041) — the lines the last save was refused for
   * (`PRODUCT_NOT_IN_VISIBILITY_CATEGORY`), by key; the sentence is `saveError`'s. A line
   * switched to another product or removed is no longer marked, and while a marked one stays
   * the save is not offered again.
   */
  const [refusedKeys, setRefusedKeys] = useState<ReadonlySet<string>>(() => new Set());
  /**
   * The server's sentence of that refusal, kept apart from `saveError` so it goes as soon as no
   * marked line would still be sent, while any other refusal stays where it is.
   */
  const [refusalMessage, setRefusalMessage] = useState<string | null>(null);
  /**
   * Spec 208 — a refusal said on its row, by row key: a line's description (`items[i].lineDescription`)
   * or a separator (`separators[i]`), `i` counting what the body sent.
   */
  const [fieldErrors, setFieldErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** Spec 208 — a save was attempted: every separator says what is wrong with its title. */
  const [showSeparatorErrors, setShowSeparatorErrors] = useState(false);
  /** The line whose product field takes the focus once the refused save has settled. */
  const [focusLineKey, setFocusLineKey] = useState<string | null>(null);
  // Feature 159 (research N-33) — the line whose *Split line* dialog is open.
  const [splitting, setSplitting] = useState<string | null>(null);
  // Feature 159 — the grouping draft. A stored group's key is its id (a valid
  // request key), so a saved group keeps its identity across a rename; a new
  // group gets a fresh key and no id. Empty groups are kept (D2).
  const [groups, setGroups] = useState<Array<{ key: string; id?: string; name: string }>>(
    (rfq.itemGroups ?? []).map((group) => ({ key: group.id, id: group.id, name: group.name })),
  );
  const nextKey = useRef(0);
  const newKey = (prefix: string): string => `${prefix}${(nextKey.current += 1)}`;
  // On a shared quote, blank means "leave the deadline where it is" — that is
  // `expiresInDays` being absent from the PATCH, which is what the contract
  // reads as "do not touch it". It is never prefilled there: `expiresInDays`
  // counts from *now*, so any number put here on the operator's behalf would be
  // this screen choosing a date the customer is then held to.
  // `specs/192-quote-request-draft-share/` — on a quote not shared yet the field
  // holds the quote's own days (`shareValidityDays`), which count from sharing,
  // so showing them commits nobody to a date; emptying it removes them.
  const unshared = rfq.sharedWithCustomer === false;
  const initialDays = unshared && rfq.shareValidityDays != null ? String(rfq.shareValidityDays) : '';
  // Issue #3700 — the note and the validity days are `ModifyTerms`' own state, so a keystroke
  // there re-renders the terms alone, never the lines; the save reads them from here.
  const termsRef = useRef<ModifyTermsValues>({ headerNote: rfq.headerNote ?? '', expiresInDays: initialDays });
  const [termsDirty, setTermsDirty] = useState(false);
  const validityInputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ModifyRow[]>(() => {
    const opened = rfq.items.map((it): ModifyLineDraft => {
      // Open on the request's current state: start the agreed price from the
      // price already defined in the quote request — the agreed price if the
      // operator set one, otherwise the customer's desired price — so the
      // modification is a delta on the existing offer, not a blank slate.
      const definedPrice = it.agreedUnitPrice ?? it.desiredUnitPrice;
      return {
        key: it.id,
        groupKey: it.groupId ?? null,
        id: it.id,
        productId: it.productId,
        variantId: it.variantId ?? null,
        lineNote: it.lineNote,
        lineDescription: it.lineDescription ?? '',
        quantity: String(it.quantity),
        // A unit price keeps its four places (owner ruling of 2026-10-25).
        agreedUnitPrice: definedPrice !== null ? unitPriceDisplayText(definedPrice) : '',
      };
    });
    // Spec 208 — the stored separators among the lines; a stored group's key is its id.
    return placeSeparators(opened, rfq.separators ?? [], (groupId) => groupId);
  });
  const lines = useMemo(() => rows.filter(isModifyLine), [rows]);
  const [busy, setBusy] = useState(false);
  /**
   * Issue #1469 — the lines as the card opened, with the customer prices the
   * card fills in by itself on open applied to them too: a price the operator
   * did not type is not an unsaved change.
   */
  const [baselineRows, setBaselineRows] = useState<ModifyRow[]>(rows);

  // Prefill an empty agreed unit price with the price the request's customer
  // would pay on the request's channel (FR-007) — never the operator's own
  // storefront price — so the operator starts from that customer's price and
  // only edits the negotiated delta. Never clobbers a value already present (an
  // existing agreed price, or one the operator just typed). A failed probe
  // leaves the input empty (L2).
  //
  // Issue #943 — through the Overview's batched helper: the lines go in chunks
  // of at most 200, and each chunk's answers are applied in one `setRows`. An
  // answer lands on the line of its key, and only while that line still names
  // the product it was asked for; a chunk that failed leaves its own lines empty.
  const prefillAgreed = useCallback(
    (
      asked: ReadonlyArray<CustomerPriceLine>,
      options: { onOpen?: boolean; signal?: AbortSignal } = {},
    ): void => {
      const askedProduct = new Map(asked.map((line) => [line.key, line.productId]));
      void resolveCustomerPrices(
        rfq,
        asked,
        (answers: CustomerPriceAnswers) => {
          // Issue #3700 — one filled object per row object: the draft and the baseline still
          // share a line the operator has not touched, and keep sharing it once it is filled, so
          // telling whether the draft differs skips it by identity.
          const filled = new Map<ModifyRow, ModifyRow>();
          const fill = (prev: ModifyRow[]): ModifyRow[] =>
            prev.map((l) => {
              if (!isModifyLine(l) || !answers.has(l.key) || askedProduct.get(l.key) !== l.productId) return l;
              const known = filled.get(l);
              if (known) return known;
              const price = answers.get(l.key) ?? null;
              const next: ModifyLineDraft = {
                ...l,
                currentPrice: price,
                ...(price !== null && l.agreedUnitPrice.trim() === ''
                  ? { agreedUnitPrice: unitPriceDisplayText(price.amount) }
                  : {}),
              };
              filled.set(l, next);
              return next;
            });
          setRows(fill);
          if (options.onOpen) setBaselineRows(fill);
        },
        options.signal,
      );
    },
    [rfq],
  );

  // On mount, prefill only the lines where the request itself defines no price
  // (neither agreed nor proposed). Lines that already carry a request-defined
  // price keep it as the modification's starting point. Leaving (or a remount)
  // aborts what is still being asked.
  useEffect(() => {
    const controller = new AbortController();
    const unpriced = rfq.items
      .filter((it) => it.productId && it.agreedUnitPrice === null && it.desiredUnitPrice === null)
      .map((it) => ({ key: it.id, productId: it.productId, variantId: it.variantId ?? null, quantity: it.quantity }));
    if (unpriced.length > 0) prefillAgreed(unpriced, { onOpen: true, signal: controller.signal });
    return (): void => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Land the caret on the deadline field when the operator arrived here from
  // the lapsed banner: the remedy they asked for is the one control they
  // should not have to hunt for in this form (Fitts's Law).
  // The card stays mounted across tabs and is remounted after its own save or a
  // Discard (issue #1469): a request made before such a remount is already served.
  const openedWithNonce = useRef(remounted ? focusValidityNonce : 0);
  useEffect(() => {
    if (focusValidityNonce > 0 && focusValidityNonce !== openedWithNonce.current) validityInputRef.current?.focus();
  }, [focusValidityNonce]);

  // Issue #1469 — the draft against the stored request. `currentPrice` is what
  // the screen read, not what the operator wrote, so it is not compared.
  const initialGroups = useRef(groups);
  // Issue #3700 — a row object the draft still shares with the baseline is the same row; only
  // the others are compared field by field.
  const rowsChanged = useMemo(() => {
    const comparable = (row: ModifyRow): unknown => (isModifyLine(row) ? { ...row, currentPrice: undefined } : row);
    return (
      rows.length !== baselineRows.length ||
      rows.some((row, index) => {
        const base = baselineRows[index]!;
        return row !== base && !isDraftEqual(comparable(row), comparable(base));
      })
    );
  }, [rows, baselineRows]);
  const dirty = termsDirty || !isDraftEqual(groups, initialGroups.current) || rowsChanged;
  useEffect(() => {
    onDirtyChange?.(dirty);
    if (dirty) onEdited?.();
  }, [dirty, onDirtyChange, onEdited]);
  // The bar's status region is mounted empty and given the saved revision's result one
  // commit later: this card is remounted after its save, and a live region that arrives
  // already carrying its text is not reliably announced (WCAG 4.1.3).
  const [statusReady, setStatusReady] = useState(false);
  useEffect(() => setStatusReady(true), []);
  const saveStatus = statusReady && !dirty ? savedMessage : null;
  useEffect(() => (): void => onDirtyChange?.(false), [onDirtyChange]);

  // A marked line holds the save back only while the save would still send it: a line whose
  // quantity is set to 0 leaves the request, so it no longer stands in the way.
  const isRefused = useCallback((l: ModifyLineDraft): boolean => refusedKeys.has(l.key) && sendsLine(l), [refusedKeys]);
  const refusedOnForm = lines.some(isRefused);

  const save = async (): Promise<boolean> => {
    // The button is disabled while a marked line remains; an outer flow (the leave dialog's
    // *Save and continue*, through `saveRef`) is held back the same way, marks kept.
    if (refusedOnForm || focusInvalidDecimal(document)) return false;
    setBusy(true);
    setError(null);
    setSaveError(null);
    setRefusedKeys(new Set());
    setRefusalMessage(null);
    setFieldErrors(new Map());
    // The lines in the order `items` sends them: a refusal names them by that index.
    let sentKeys: string[] = [];
    // Spec 208 — the separators in the order `separators` sends them, likewise.
    let sentSeparatorKeys: string[] = [];
    try {
      // Feature 159 — a group needs a name; the field says so too.
      if (groups.some((group) => group.name.trim() === '')) {
        setSaveError(tGroups('lineGroups.nameRequired'));
        setBusy(false);
        setFocusFirstError((n) => n + 1);
        return false;
      }
      // Spec 208 — a separator needs a title of 1–120 characters; its row says so.
      const badSeparator = rows.find((row) => isSeparatorDraft(row) && separatorTitleError(row.title) !== null);
      if (badSeparator && isSeparatorDraft(badSeparator)) {
        setShowSeparatorErrors(true);
        setSaveError(
          separatorTitleError(badSeparator.title) === 'required'
            ? tGroups('quoteLines.separator.titleRequired')
            : tGroups('quoteLines.separator.titleTooLong', { max: SEPARATOR_TITLE_MAX }),
        );
        setBusy(false);
        setFocusFirstError((n) => n + 1);
        return false;
      }
      // The grouping is sent whenever the quote has or had a group, so deleting
      // the last one is saved too; a quote never grouped sends none (FR-033).
      const sendGroups = groups.length > 0 || (rfq.itemGroups?.length ?? 0) > 0;
      // In display order: each group's rows, then the ungrouped ones. `draftToBody` counts each
      // separator's `lineIndex` over the lines it sends (`sendsLine`), so a blank line shown but
      // not sent moves no separator.
      const known = new Set(groups.map((group) => group.key));
      const ordered = [
        ...groups.flatMap((group) => rows.filter((row) => row.groupKey === group.key)),
        ...rows.filter((row) => row.groupKey === null || !known.has(row.groupKey)),
      ];
      const body = draftToBody(ordered, { groupKeys: [...known], sends: sendsLine });
      const sent = body.lines;
      sentKeys = sent.map((l) => l.key);
      sentSeparatorKeys = ordered.filter(isSeparatorDraft).map((row) => row.key);
      // Sent whenever the quote has or had one, so removing the last one is saved; absent keeps
      // the stored ones (contracts/quote-line-api.md §1.2), which an older reply relies on.
      const sendSeparators = body.separators.length > 0 || (rfq.separators?.length ?? 0) > 0;
      const items = sent.map((l) => ({
          // A kept line names its stored row and restates its variant and note,
          // so the revision keeps them (FR-034). `variantId` is not nullable in
          // the contract: a line without a variant omits the key.
          ...(l.id ? { id: l.id, lineNote: l.lineNote } : {}),
          // A line split off a stored one: the server copies what it carries.
          ...(!l.id && l.splitFromId ? { splitFromId: l.splitFromId } : {}),
          productId: l.productId.trim(),
          ...(l.variantId ? { variantId: l.variantId } : {}),
          quantity: Number(l.quantity),
          ...(l.agreedUnitPrice.trim().length > 0
            ? { agreedUnitPrice: Number(l.agreedUnitPrice) }
            : {}),
          // Spec 208 (FR-001) — always stated: an absent key would keep the stored text, so a
          // cleared description is sent as `null`.
          lineDescription: l.lineDescription.trim().length > 0 ? l.lineDescription.trim() : null,
          ...(sendGroups ? { groupKey: l.groupKey } : {}),
        }));
      if (items.length === 0) {
        setSaveError(t('rfq.detail.modify.error.atLeastOneLine'));
        setBusy(false);
        return false;
      }
      // A deadline the contract would refuse is refused here rather than
      // dropped from the payload: an operator who typed a number and got no
      // deadline would have been told nothing.
      const { headerNote, expiresInDays } = termsRef.current;
      const typedDays = expiresInDays.trim();
      if (isValidityDaysInvalid(typedDays)) {
        setSaveError(t('rfq.detail.validity.error.days'));
        setBusy(false);
        validityInputRef.current?.focus();
        return false;
      }
      const validityDaysPayload = unshared
        ? unsharedValidityDaysPayload(typedDays, initialDays)
        : typedDays !== ''
          ? Number(typedDays)
          : undefined;
      await apiClient.patch(
        `/api/v1/admin/quote-requests/${rfq.id}`,
        {
          headerNote: headerNote.trim().length > 0 ? headerNote.trim() : null,
          ...(sendGroups
            ? {
                groups: groups.map((group) => ({
                  key: group.key,
                  ...(group.id ? { id: group.id } : {}),
                  name: group.name.trim(),
                })),
              }
            : {}),
          items,
          ...(sendSeparators
            ? {
                separators: body.separators.map((separator) => ({
                  ...separator,
                  groupKey: sendGroups ? separator.groupKey : null,
                })),
              }
            : {}),
          // Absent means "leave the deadline as it is" — the same shape
          // `RfqCreatePage` sends, and what `adminPatchQuoteRequestSchema`
          // reads as untouched. On an unshared quote an emptied field sends
          // `null` (no deadline once shared).
          ...(validityDaysPayload !== undefined ? { expiresInDays: validityDaysPayload } : {}),
        },
        { headers: { 'If-Match': `"${rfq.version}"` } },
      );
      await onSaved();
      return true;
    } catch (err) {
      const refusal = productVisibilityLineRefusalOf(err);
      const keys = refusal === null ? new Set<string>() : refusedLineKeys(refusal, sentKeys);
      if (refusal !== null && keys.size > 0) {
        setRefusalMessage(refusal.message);
        setRefusedKeys(keys);
        setFocusLineKey(sentKeys.find((key) => keys.has(key)) ?? null);
      } else {
        // Any other refusal — or one naming no line this screen sent — is said as it is.
        setSaveError(err instanceof ApiError ? err.envelope.error.message : t('rfq.detail.modify.error.save'));
        // Spec 208 — a refused description or separator is said on its row too. The index
        // counts the lines (separators) the body sent, never the rows on screen.
        if (err instanceof ApiError) {
          const named = lineRefusalsOf(err.envelope.error.details, {
            sentLineKeys: sentKeys,
            sentSeparatorKeys,
            separatorTitleOf: (key) => {
              const row = rows.find((candidate) => candidate.key === key);
              return row && isSeparatorDraft(row) ? row.title : undefined;
            },
            t: tGroups,
          });
          const next = new Map([...named.descriptions, ...named.separators]);
          setFieldErrors(next);
          if (next.size > 0) setFocusFirstError((n) => n + 1);
        }
      }
      return false;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (saveRef) saveRef.current = save;
  });
  // A refused save takes the operator to the first marked line's product, once the card is usable.
  useEffect(() => {
    if (focusLineKey === null || busy) return;
    document.getElementById(`rfq-modify-${focusLineKey}-product`)?.focus();
    setFocusLineKey(null);
  }, [focusLineKey, busy]);
  // Spec 208 — any other refused save (on the client, or a `400` naming a description or a
  // separator) takes the operator to the first field in error, scrolled into view.
  const linesRegionRef = useRef<HTMLDivElement>(null);
  const [focusFirstError, setFocusFirstError] = useState(0);
  useEffect(() => {
    if (focusFirstError === 0 || busy) return;
    focusFirstInvalidField(linesRegionRef.current);
    setFocusFirstError(0);
  }, [focusFirstError, busy]);
  /** The row (or a section's *Add products*) whose first field takes the focus after an add or a removal. */
  const [focusTarget, setFocusTarget] = useState<{ row: string } | { add: string | null } | null>(null);
  const addProductsIdOf = (section: string | null): string => `rfq-modify-add-products-${section ?? 'ungrouped'}`;
  useEffect(() => {
    if (focusTarget === null) return;
    const id =
      'row' in focusTarget
        ? rows.some((row) => row.key === focusTarget.row && isSeparatorDraft(row))
          ? `rfq-modify-${focusTarget.row}-title`
          : `rfq-modify-${focusTarget.row}-product`
        : addProductsIdOf(focusTarget.add);
    (document.getElementById(id) ?? document.getElementById(addProductsIdOf(null)))?.focus();
    setFocusTarget(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per add or removal
  }, [focusTarget]);
  // Issue #3700 — the row callbacks keep their identity across renders, and a change replaces
  // only its own row's object, so the memoised row parts skip every row the change did not touch.
  // The callbacks that read the draft read it through `latest`, kept current after each commit.
  const latest = useRef({ rows, groups });
  useLayoutEffect(() => {
    latest.current = { rows, groups };
  });
  const unmark = useCallback(
    (key: string): void =>
      setRefusedKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      }),
    [],
  );

  const updateLine = useCallback((key: string, patch: Partial<ModifyLineDraft>): void => {
    setRows((prev) => prev.map((l) => (isModifyLine(l) && l.key === key ? { ...l, ...patch } : l)));
  }, []);
  /**
   * A line or a separator removed; focus goes to the next row of its section, else the previous
   * one, else the section's *Add products*.
   */
  const removeRow = useCallback((key: string): void => {
    const { rows: current, groups: currentGroups } = latest.current;
    const removed = current.find((row) => row.key === key);
    if (!removed) return;
    const known = new Set(currentGroups.map((group) => group.key));
    const sectionOf = (groupKey: string | null): string | null => (groupKey !== null && known.has(groupKey) ? groupKey : null);
    const section = sectionOf(removed.groupKey);
    const sectionRows = current.filter((row) => sectionOf(row.groupKey) === section);
    const at = sectionRows.findIndex((row) => row.key === key);
    const neighbour = sectionRows[at + 1] ?? sectionRows[at - 1];
    setFocusTarget(neighbour ? { row: neighbour.key } : { add: section });
    setRows((prev) => prev.filter((other) => other.key !== key));
  }, []);
  /** Forget a row's refusal once the operator changes that row. */
  const clearFieldError = useCallback(
    (key: string): void =>
      setFieldErrors((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Map(prev);
        next.delete(key);
        return next;
      }),
    [],
  );
  const changeDescription = useCallback(
    (key: string, lineDescription: string): void => {
      updateLine(key, { lineDescription });
      clearFieldError(key);
    },
    [updateLine, clearFieldError],
  );
  const changeSeparatorTitle = useCallback(
    (key: string, title: string): void => {
      setRows((prev) => renameSeparator(prev, key, title));
      clearFieldError(key);
    },
    [clearFieldError],
  );

  /** A blank line, at the end of the given section (`null` = ungrouped); its product field takes the focus. */
  const addLine = (groupKey: string | null): void => {
    const key = newKey('line-');
    setFocusTarget({ row: key });
    setRows((prev) => {
      const line: ModifyLineDraft = {
        key,
        groupKey,
        productId: '',
        variantId: null,
        lineNote: null,
        lineDescription: '',
        source: 'addLine',
        quantity: '1',
        agreedUnitPrice: '',
      };
      // The editor shows each line in its section, last in it.
      return [...prev, line];
    });
  };

  /** Spec 208 (FR-020) — a new separator at the end of the section, its title to be typed. */
  const addSeparator = (groupKey: string | null): void => {
    const key = newKey('separator-');
    setFocusTarget({ row: key });
    setRows((prev) => insertSeparator(prev, { key, groupKey }));
  };

  // Spec 208 (FR-011 – FR-016) — the product browser, opened for one section.
  const [browserFor, setBrowserFor] = useState<{ groupKey: string | null } | null>(null);
  const browserConfirmed = useRef(false);
  const openBrowser = (groupKey: string | null): void => {
    browserConfirmed.current = false;
    setBrowserFor({ groupKey });
  };
  // Spec 208 (FR-017 – FR-019) — the accessories of the batch just added, shown below its section.
  const accessories = useAccessorySuggestions();
  const suggestAccessories = accessories.suggest;
  /** A new line of a picked or suggested product, with its quantity; its price is asked for. */
  const productLine = (
    product: { id: string; name: string; noFixedPrice?: boolean | undefined },
    quantity: number,
    groupKey: string | null,
    source: 'browser' | 'accessory',
  ): ModifyLineDraft => ({
    key: newKey('line-'),
    groupKey,
    productId: product.id,
    productName: product.name,
    variantId: null,
    lineNote: null,
    lineDescription: '',
    source,
    quantity: String(quantity),
    agreedUnitPrice: '',
    ...(product.noFixedPrice === true ? { noFixedPrice: true } : {}),
  });
  /** The picks, in pick order, at the end of the section the browser was opened for; their prices in one ask. */
  const addPicks = (picks: readonly ProductBrowserPick[], groupKey: string | null): void => {
    const added = picks.map((pick) => productLine(pick, pick.quantity, groupKey, 'browser'));
    setRows((prev) => [...prev, ...added]);
    prefillAgreed(added.map((line) => ({ key: line.key, productId: line.productId, variantId: null, quantity: Number(line.quantity) })));
    suggestAccessories(
      added.map((line): AccessorySource => ({ productId: line.productId, name: line.productName ?? '', key: line.key })),
      { scope: groupKey },
    );
  };
  /**
   * An accessory from the panel: right after the first suggester's line, in that line's group as it
   * is now (it may have moved since); if that line is gone, at the end of the panel's section. It
   * asks for no suggestion of its own: they go one level deep (FR-019).
   */
  const addAccessory = ({ accessory, quantity, firstSuggester }: AccessoryAddition): void => {
    const anchor = lines.find((line) => line.key === firstSuggester.key);
    const knownGroups = new Set(groups.map((group) => group.key));
    const scope = accessories.scope !== null && knownGroups.has(accessories.scope) ? accessories.scope : null;
    const line = productLine(accessory, quantity, anchor ? anchor.groupKey : scope, 'accessory');
    setRows((prev) => {
      const at = anchor ? prev.findIndex((row) => row.key === anchor.key) : -1;
      return at >= 0 ? [...prev.slice(0, at + 1), line, ...prev.slice(at + 1)] : [...prev, line];
    });
    prefillAgreed([{ key: line.key, productId: line.productId, variantId: null, quantity }]);
  };

  // The stored lines by id: a kept draft line reads its reference and the
  // customer's proposal from the line it is, not from whichever line happens
  // to share its product.
  const originalById = useMemo(() => new Map(rfq.items.map((it) => [it.id, it])), [rfq.items]);
  // Issue #943 — each draft line's position, read once per render rather than searched for by
  // every row (`indexOf` per row was a million comparisons a render at 1,000 lines). By key, and the
  // same map while no line moves (issue #3700): a keystroke changes no row's position.
  const positionOf = useStableValue(
    useMemo(() => new Map(lines.map((line, index) => [line.key, index])), [lines]),
    sameEntries,
  );
  const rateByProduct = useMemo(() => new Map(rfq.items.map((it) => [it.productId, lineTaxRate(rfq, it)])), [rfq]);
  const currency = rfq.currency ?? rfq.items[0]?.lineCurrency ?? 'PLN';

  /** The stored line a draft line still is — a split-off line, the one it came from — on the same product. */
  const storedLineOf = useCallback(
    (l: ModifyLineDraft): AdminRfqItem | undefined => {
      const storedId = l.id ?? l.splitFromId;
      const stored = storedId ? originalById.get(storedId) : undefined;
      return stored && stored.productId === l.productId ? stored : undefined;
    },
    [originalById],
  );

  /** A line's name: its stored product name, else the picked one, else its position (review fix N7). */
  const lineName = useCallback(
    (l: ModifyLineDraft): string =>
      storedLineOf(l)?.productName ??
      l.productName ??
      t('rfq.detail.modify.lineGroup', { number: (positionOf.get(l.key) ?? -1) + 1 }),
    [storedLineOf, positionOf, t],
  );

  /**
   * A line's accessible name: with its variant while it still is the stored product, so two variants
   * of one product differ (contracts/admin-ui.md §2a).
   */
  const lineLabel = useCallback(
    (l: ModifyLineDraft): string => {
      const variant = storedLineOf(l)?.variantLabel;
      return variant ? `${lineName(l)} (${variant})` : lineName(l);
    },
    [storedLineOf, lineName],
  );

  /**
   * Issue #943 — the product names the screen already holds, for the line pickers (`knownLabels`):
   * the quote's own lines and every product picked or suggested on this form, so no line's picker
   * asks the catalogue for its name. Issue #3700 — the same object until a name is added, so a
   * keystroke hands every row the picker props it had.
   */
  const knownNamesRef = useRef<Readonly<Record<string, string>>>({});
  const knownProductNames = useMemo(() => {
    const previous = knownNamesRef.current;
    let next: Record<string, string> | null = null;
    const learn = (productId: string, name: string | undefined): void => {
      if (!productId || !name || (next ?? previous)[productId] === name) return;
      next ??= { ...previous };
      next[productId] = name;
    };
    for (const it of rfq.items) learn(it.productId, it.productName);
    for (const l of lines) learn(l.productId, l.productName);
    if (next !== null) knownNamesRef.current = next;
    return knownNamesRef.current;
  }, [rfq.items, lines]);

  // Feature 159 (research N-33) — the open split, and where its new line may go.
  const splitLine = splitting !== null ? lines.find((l) => l.key === splitting) : undefined;
  /** The label of a row: a line by its name, a separator as "Separator “<title>”". */
  const rowLabel = (row: ModifyRow): string =>
    isSeparatorDraft(row)
      ? tGroups('quoteLines.separator.ariaRow', { title: row.title.trim() || tGroups('quoteLines.separator.titleLabel') })
      : lineLabel(row);
  const separatorMoveLabels = useSeparatorMoveLabels<ModifyRow>();
  const knownGroupKeys = useMemo(() => new Set(groups.map((group) => group.key)), [groups]);
  const confirmSplit = (split: { quantity: number; targetKey: string | null }): void => {
    if (!splitLine) return;
    setRows((prev) => [
      ...splitLineInto<ModifyRow>(prev, splitLine.key, split, {
        quantityOf: (l) => Number((l as ModifyLineDraft).quantity),
        setQuantity: (l, quantity) => ({ ...(l as ModifyLineDraft), quantity: String(quantity) }),
        make: (row, quantity, groupKey) => {
          const source = row as ModifyLineDraft;
          return {
            key: newKey('line-'),
            groupKey,
            splitFromId: source.id ?? source.splitFromId,
            productId: source.productId,
            productName: source.productName,
            variantId: source.variantId,
            lineNote: source.lineNote,
            // FR-004 — the description goes with the split, as the note does.
            lineDescription: source.lineDescription,
            quantity: String(quantity),
            agreedUnitPrice: source.agreedUnitPrice,
            currentPrice: source.currentPrice,
            noFixedPrice: source.noFixedPrice,
          };
        },
      }),
    ]);
    setSplitting(null);
  };

  // Q3 — each stored line's agreed-price field as the card opened it (the on-open price fill included).
  const baselineAgreedByKey = useMemo(
    () => new Map(baselineRows.filter(isModifyLine).map((line) => [line.key, line.agreedUnitPrice])),
    [baselineRows],
  );

  // Spec 208 (FR-005 – FR-010, FR-027) — the line catalogue: the stored lines through the quote,
  // every other line (added, or switched to another product) through `POST` in the quote's channel.
  const storedCatalogKeys = useMemo(
    () => new Set(rfq.items.map((it) => `${it.productId.toLowerCase()}:${(it.variantId ?? '-').toLowerCase()}`)),
    [rfq.items],
  );
  const catalog = useLineCatalog({
    quoteRequestId: rfq.id,
    savedLines: rfq.items,
    unsavedLines: lines
      .filter((l) => l.productId.trim() !== '' && !storedCatalogKeys.has(`${l.productId.toLowerCase()}:${(l.variantId ?? '-').toLowerCase()}`))
      .map((l) => ({ productId: l.productId.trim(), variantId: l.variantId })),
    salesChannelId: rfq.salesChannelId ?? null,
  });
  const columnCount = MODIFY_BASE_COLUMNS + catalog.columns.length;
  // FR-027, FR-028 — the summary follows the draft: what the save would send, as typed. A line
  // whose entry has not answered is "not classified yet" (`kindValue` undefined), not Unclassified.
  const kindLines = lines.filter(sendsLine).map((l) => {
    const { qtyNum, typedAgreed } = modifyLineViewOf(l, storedLineOf(l), currentPrices);
    return {
      quantity: Number.isInteger(qtyNum) ? qtyNum : 0,
      unitPrice: typedAgreed,
      kindValue: catalog.entryOf(l.productId, l.variantId)?.kindValue,
    };
  });
  /** The groups holding a product line: a separator elsewhere is hidden from the customer (FR-023). */
  // The same set while a keystroke adds or empties no group (issue #3700).
  const groupsWithLines = useStableValue(
    new Set(lines.filter((l) => l.productId.trim() !== '').map((l) => l.groupKey)),
    sameMembers,
  );
  const alreadyAddedIds = [...new Set(lines.map((l) => l.productId).filter((id) => id.trim() !== ''))];
  /** The section a batch went to, as the panels are keyed: a group's key, or `null` (ungrouped). */
  const scopeOf = useCallback(
    (groupKey: string | null): string | null =>
      groupKey !== null && latest.current.groups.some((group) => group.key === groupKey) ? groupKey : null,
    [],
  );

  /** A section's adds — a line, products, a separator — and the accessories of its last batch. */
  // The same names as on the create screen: *Add products*, *Add empty line*, *Add separator*.
  const sectionAdds = (groupKey: string | null): ReactNode => (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        <span className="inline-flex flex-col items-start gap-1">
          <Button
            id={addProductsIdOf(groupKey)}
            variant={groupKey === null ? 'outline' : 'ghost'}
            size="sm"
            disabled={busy || !canBrowseProducts}
            aria-describedby={canBrowseProducts ? undefined : `${addProductsIdOf(groupKey)}-reason`}
            onClick={(): void => openBrowser(groupKey)}
          >
            <PackageSearch aria-hidden="true" />
            {tGroups('quoteLines.picker.addProducts')}
          </Button>
          {canBrowseProducts ? null : (
            <span id={`${addProductsIdOf(groupKey)}-reason`} className="text-xs text-muted-foreground">
              {t('productBrowser.trigger.noPermission')}
            </span>
          )}
        </span>
        <Button variant={groupKey === null ? 'outline' : 'ghost'} size="sm" disabled={busy} onClick={(): void => addLine(groupKey)}>
          <Plus aria-hidden="true" />
          {tGroups('quoteLines.addEmptyLine')}
        </Button>
        <Button variant={groupKey === null ? 'outline' : 'ghost'} size="sm" disabled={busy} onClick={(): void => addSeparator(groupKey)}>
          <Plus aria-hidden="true" />
          {tGroups('quoteLines.separator.add')}
        </Button>
      </div>
      <AccessorySuggestions
        state={accessories}
        lines={lines}
        scope={groupKey}
        disabled={busy}
        onAdd={addAccessory}
        returnFocusRef={{
          get current(): HTMLElement | null {
            return document.getElementById(addProductsIdOf(groupKey));
          },
        }}
      />
    </div>
  );

  // Issue #3700 — the editor's rows are memoised on these two: each keeps its identity while a
  // keystroke changes one line, which then reaches its row as a new line object.
  const renderLineDetail = useCallback(
    (row: ModifyRow): ReactNode =>
      isSeparatorDraft(row) ? null : (
        <ModifyLineDescription
          rowKey={row.key}
          value={row.lineDescription}
          error={fieldErrors.get(row.key) ?? null}
          disabled={busy}
          lineName={lineLabel(row)}
          onChange={changeDescription}
        />
      ),
    [fieldErrors, busy, lineLabel, changeDescription],
  );
  const renderLine = useCallback(
    (row: ModifyRow, slots: LineGroupsEditorLineSlots): ReactNode => {
      if (isSeparatorDraft(row)) {
        // Spec 208 (FR-020 – FR-022) — one spanning cell: title, handle, *Move to group*,
        // *Remove*; no *Split line*, no figures. The title field and *Remove* are memoised
        // inside `SeparatorRow`: a keystroke elsewhere draws neither.
        return (
          <div className={cn(STICKY_SPAN_EDIT_CONTENT, 'px-2')}>
            <SeparatorRow
              mode="edit"
              id={`rfq-modify-${row.key}-title`}
              title={row.title}
              onTitleChange={(title): void => changeSeparatorTitle(row.key, title)}
              onRemove={(): void => removeRow(row.key)}
              handle={slots.handle}
              moveMenu={slots.moveMenu}
              hiddenFromCustomer={row.groupKey !== null && knownGroupKeys.has(row.groupKey) && !groupsWithLines.has(row.groupKey)}
              showErrors={showSeparatorErrors}
              error={fieldErrors.get(row.key) ?? null}
              disabled={busy}
            />
          </div>
        );
      }
      const l = row;
      const orig = storedLineOf(l);
      const entry = l.productId ? catalog.entryOf(l.productId, l.variantId) : null;
      const name = lineName(l);
      const label = lineLabel(l);
      // Issue #3700 — the editor's slots (the handle and the line's menu) are drawn here, in
      // the identity cell's shell; the line's own parts are memoised components whose props
      // keep their identity unless this line changed, so a keystroke draws its own line alone.
      return (
        <>
          <LineIdentityCell
            productId={l.productId}
            name={name}
            variantLabel={orig?.variantLabel}
            entry={entry}
            className="w-48 min-w-48 align-top [&_input]:scroll-mb-32 md:w-auto md:min-w-[16rem]"
            // The handle with the line's menu (*Move up* / *Move down*, *Move to group*) under
            // it: the menu does not widen the sticky actions column (§2a).
            leading={<LineMoveControls handle={slots.handle} menu={slots.moveMenu} />}
            label={<ModifyLineName shown={l.productId !== ''} name={name} variantLabel={orig?.variantLabel ?? null} />}
            // The picker at the cell's full width, under the thumbnail and the name.
            below={
              <ModifyLineProduct
                line={l}
                label={label}
                refused={isRefused(l)}
                knownProductNames={knownProductNames}
                updateLine={updateLine}
                unmark={unmark}
                prefillAgreed={prefillAgreed}
                suggest={suggestAccessories}
                scopeOf={scopeOf}
              />
            }
          >
            {/* The focused product field of a refused line clears the sticky save bar (WCAG 2.4.11). */}
            <ModifyLineMarks
              line={l}
              orig={orig}
              label={label}
              refused={isRefused(l)}
              // A split line opened with its source line's field, so both compare to that text.
              openedWith={baselineAgreedByKey.get(l.id ?? l.splitFromId ?? '')}
            />
          </LineIdentityCell>
          <ModifyLineCells
            line={l}
            orig={orig}
            entry={entry}
            columns={catalog.columns}
            currentPrices={currentPrices}
            position={positionOf.get(l.key) ?? -1}
            label={label}
            quantityHeadId={`${modifyId}-qty`}
            priceHeadId={`${modifyId}-price`}
            currency={currency}
            busy={busy}
            splitLabels={splitLabels}
            updateLine={updateLine}
            onSplit={setSplitting}
            onRemove={removeRow}
            format={format}
          />
        </>
      );
    },
    [
      changeSeparatorTitle,
      removeRow,
      knownGroupKeys,
      groupsWithLines,
      showSeparatorErrors,
      fieldErrors,
      busy,
      storedLineOf,
      catalog,
      lineName,
      lineLabel,
      isRefused,
      knownProductNames,
      updateLine,
      unmark,
      prefillAgreed,
      suggestAccessories,
      scopeOf,
      baselineAgreedByKey,
      currentPrices,
      positionOf,
      modifyId,
      currency,
      splitLabels,
      format,
    ],
  );

  return (
    // Issue #1542 (SALES-16) — no title that repeats the tab's: two sections under it, the
    // request's terms and its lines, inside the tab's one card (Common Region).
    <div className="space-y-(--section-gap)">
      <ModifyTerms
        rfq={rfq}
        unshared={unshared}
        initialDays={initialDays}
        validityInputRef={validityInputRef}
        valuesRef={termsRef}
        onDirtyChange={setTermsDirty}
      />
      <EditorSection title={t('rfq.detail.modify.section.lines')} contentClassName="space-y-3">
        <div ref={linesRegionRef} className={cn('space-y-3', FOCUS_CLEARS_STICKY_BARS)}>
        {/* Spec 208 (contracts/admin-ui.md §2a) — the product (handle, thumbnail, name, code, link)
            sticky on the left, then quantity, agreed price, reference and difference, proposed, the
            attribute columns, the line total and the row's actions (both sticky right from `md`);
            the description in a row of its own under its line. Without a group the lines and
            separators still reorder (FR-020, FR-022). */}
        <LineGroupsEditor<ModifyRow>
          layout="table"
          columnCount={columnCount}
          labelRows
          reorderUngrouped
          stepMoves
          // A non-modal line menu: a modal one locked the page's scroll and reset a scrolled page to
          // the top (contracts/admin-ui.md §3).
          lineMenuModal={false}
          // Group headings, summaries and footers stay in view while the table scrolls sideways.
          spanContentClassName={STICKY_SPAN_EDIT_CONTENT}
          isSpanning={isSeparatorDraft}
          tableHeader={
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className={STICKY_START_CELL}>
                {t('rfq.detail.modify.product')}
              </TableHead>
              <TableHead id={`${modifyId}-qty`} scope="col">
                {t('rfq.detail.modify.quantity')}
              </TableHead>
              <TableHead id={`${modifyId}-price`} scope="col">
                {t('rfq.detail.modify.agreedUnitPrice')}
              </TableHead>
              <TableHead scope="col">{t('rfq.detail.modify.referenceDifference')}</TableHead>
              <TableHead scope="col">{t('rfq.detail.reference.column.proposed')}</TableHead>
              <LineAttributeHeads columns={catalog.columns} />
              <TableHead scope="col" className={cn('text-right', STICKY_END_BEFORE_ACTIONS_CELL)} data-sticky-end="">
                {t('rfq.detail.modify.lineTotal')}
              </TableHead>
              <TableHead scope="col" className={STICKY_ACTIONS_CELL} data-sticky-actions="">
                <span className="sr-only">{t('rfq.detail.actions')}</span>
              </TableHead>
            </TableRow>
          }
          renderTable={({ header, body }): ReactNode => (
            <LineTableScroll label={tGroups('quoteLines.table.scrollRegion')}>
              <table data-quote-lines="" className="w-full caption-bottom text-sm">
                <caption className="sr-only">{tGroups('quoteLines.table.caption')}</caption>
                {header}
                {body}
              </table>
              {/* An open product list hangs below its field: room for it inside the scroll
                  container, which would otherwise clip it (issue #2002). */}
              <div aria-hidden="true" className="hidden h-64 group-has-[[role=combobox][aria-expanded=true]]/lines-scroll:block" />
            </LineTableScroll>
          )}
          groups={groups.map((group) => ({ key: group.key, name: group.name }))}
          lines={rows}
          disabled={busy}
          createGroupKey={(): string => newKey('group-')}
          labels={groupLabels}
          getLineLabel={rowLabel}
          getLineMoveLabels={separatorMoveLabels}
          onChange={(next): void => {
            const ids = new Map(groups.map((group) => [group.key, group.id]));
            setGroups(
              next.groups.map((group) => {
                const id = ids.get(group.key);
                return id ? { key: group.key, id, name: group.name } : { key: group.key, name: group.name };
              }),
            );
            // Only the order and each row's group are the editor's: applied by key onto the
            // current rows, so a price answer queued in the same tick is kept.
            setRows((prev) => arrangedLike(prev, next.lines));
          }}
          renderSummary={(sectionRows): ReactNode => (
            <SectionSummary
              text={summaryText(
                sectionTotals(
                  sectionRows.filter(isModifyLine).map((l) => {
                    const view = modifyLineViewOf(l, storedLineOf(l), currentPrices);
                    return {
                      net: view.typedAgreed !== null && view.qtyNum > 0 ? view.typedAgreed * view.qtyNum : null,
                      reference: view.qtyNum > 0 ? referenceTotalOf(view.reference, view.qtyNum) : null,
                      // A product added here has no rate until the revision is saved.
                      taxRate: rateByProduct.get(l.productId) ?? null,
                    };
                  }),
                  null,
                ),
                currency,
              )}
            />
          )}
          renderSectionFooter={(section): ReactNode =>
            section.kind === 'group' && section.key !== null ? sectionAdds(section.key) : null
          }
          renderLineDetail={renderLineDetail}
          renderLine={renderLine}
        />
        <ProductBrowserDialog
          open={browserFor !== null}
          title={tGroups('quoteLines.picker.addProducts')}
          rules={MODIFY_PRODUCT_RULES}
          alreadyAddedIds={alreadyAddedIds}
          quantities
          attributeFilters
          alreadyAddedSelectable
          showNoFixedPriceMarker
          onConfirm={(picks): void => {
            if (browserConfirmed.current || browserFor === null) return;
            browserConfirmed.current = true;
            addPicks(picks, scopeOf(browserFor.groupKey));
            setBrowserFor(null);
          }}
          onCancel={(): void => setBrowserFor(null)}
        />
        {splitLine ? (
          <SplitLineDialog
            lineName={lineLabel(splitLine)}
            quantity={Number(splitLine.quantity)}
            targets={[
              ...groups.map((group) => ({ key: group.key, name: group.name.trim() || groupLabels.groupName })),
              { key: null, name: groupLabels.ungrouped },
            ]}
            defaultTargetKey={
              splitLine.groupKey !== null && knownGroupKeys.has(splitLine.groupKey) ? splitLine.groupKey : null
            }
            labels={splitLabels}
            onConfirm={confirmSplit}
            onClose={(): void => setSplitting(null)}
          />
        ) : null}
        {/* The ungrouped section's adds, and its accessories (a grouped section has them in its footer). */}
        {sectionAdds(null)}
        <LineCatalogStatus status={catalog.status} onRetry={catalog.retry} />
        </div>
        <KindSummary kind={catalog.kind} lines={kindLines} currency={currency} />
      </EditorSection>
      {/* Issue #1449 (DS-19) — the one Save stays in view over a long list of lines. */}
      <StickyFormActions
        desktop="sticky"
        dirty={dirty}
        error={saveError ?? (refusedOnForm ? refusalMessage : null)}
        status={saveStatus}
        // While a marked line holds Save back, the note says why (always visible, describes Save).
        note={
          refusedOnForm
            ? tGroups('visibility.refused.hint')
            : unshared
              ? tGroups('share.modify.note')
              : t('rfq.detail.modify.notifiesCustomer')
        }
        primary={
          <Button onClick={(): void => void save()} disabled={busy || refusedOnForm} aria-busy={busy || undefined}>
            {t('rfq.detail.modify.saveRevision')}
          </Button>
        }
      />
    </div>
  );
}

/** One line's derived figures, shared by its row and its section's summary. */
function modifyLineViewOf(
  l: ModifyLineDraft,
  /** The stored line it still is (`storedLineOf`); a split-off line reads the one it came from. */
  orig: AdminRfqItem | undefined,
  currentPrices: CurrentPrices,
): {
  desired: number | null;
  reference: ReferenceView;
  qtyNum: number;
  typedAgreed: number | null;
  lineTotal: number | null;
} {
  const desired = orig ? proposalOf(orig) : null;
  const reference: ReferenceView = orig
    ? referenceViewOf(orig, currentPrices)
    : l.currentPrice === undefined
      ? { kind: 'pending' }
      : l.currentPrice === null
        ? { kind: 'none' }
        : { kind: 'current', price: l.currentPrice };
  const qtyNum = Number(l.quantity);
  const agreedNum = Number(l.agreedUnitPrice);
  const typedAgreed = l.agreedUnitPrice.trim().length > 0 && Number.isFinite(agreedNum) ? agreedNum : null;
  // The line value, `unit × quantity` rounded once (§10.18); a fractional
  // quantity being typed is not a line yet.
  const lineValue = (unit: number): number | null =>
    Number.isInteger(qtyNum) && qtyNum > 0 ? Number(lineAmountHalfUp(unit, qtyNum)) : null;
  const lineTotal = typedAgreed !== null ? lineValue(typedAgreed) : desired !== null ? lineValue(desired) : null;
  return { desired, reference, qtyNum, typedAgreed, lineTotal };
}

/**
 * Issue #3700 (spec 208's rows) — a *Modify* line's name above its product field, memoised: the
 * name in full, wrapping, as the field below can only show its start (§2a).
 */
const ModifyLineName = memo(function ModifyLineName({
  shown,
  name,
  variantLabel,
}: {
  /** The line names a product; a blank line shows no name. */
  shown: boolean;
  name: string;
  variantLabel: string | null;
}): ReactNode {
  if (!shown) return <span />;
  return (
    <div data-line-name="" className="min-w-0 flex-1 font-medium">
      {name}
      {variantLabel ? <small className="font-normal"> ({variantLabel})</small> : null}
    </div>
  );
});

/**
 * Issue #3700 (spec 208's rows) — a *Modify* line's product field, memoised: every prop is the
 * line's own data, a primitive, or a value that keeps its identity across the card's renders, so a
 * keystroke in another row, or in the request's terms, does not draw it.
 */
const ModifyLineProduct = memo(function ModifyLineProduct({
  line: l,
  label,
  refused,
  knownProductNames,
  updateLine,
  unmark,
  prefillAgreed,
  suggest,
  scopeOf,
}: {
  line: ModifyLineDraft;
  /** The line's accessible name (with its variant). */
  label: string;
  /** The last save was refused for this line, and the save would still send it. */
  refused: boolean;
  knownProductNames: Readonly<Record<string, string>>;
  updateLine: (key: string, patch: Partial<ModifyLineDraft>) => void;
  unmark: (key: string) => void;
  prefillAgreed: (lines: ReadonlyArray<CustomerPriceLine>) => void;
  suggest: (sources: readonly AccessorySource[], options: { scope: string | null }) => void;
  scopeOf: (groupKey: string | null) => string | null;
}): ReactNode {
  const tGroups = useTranslation('quote_requests');
  return (
    <ProductPicker
      mode="select"
      id={`rfq-modify-${l.key}-product`}
      ariaLabel={tGroups('quoteLines.line.product', { name: label })}
      value={l.productId || null}
      knownLabels={knownProductNames}
      showNoFixedPriceMarker
      // A list wider than the cell, names on two lines: the field shows a name's start only.
      wideList
      invalid={refused}
      ariaDescribedBy={refused ? `rfq-modify-${l.key}-refused` : undefined}
      onPickProduct={(item): void => {
        updateLine(l.key, {
          productName: item.name,
          ...(item.noFixedPrice === true ? { noFixedPrice: true } : {}),
        });
        // Spec 208 (FR-017) — a product chosen on an *Add line* line is a batch of
        // one; a stored line switched to another product is not an addition.
        if (l.source === 'addLine') {
          suggest([{ productId: item.id, name: item.name, key: l.key }], { scope: scopeOf(l.groupKey) });
        }
      }}
      onChange={(v): void => {
        // Switching products invalidates any prior agreed price; clear
        // it and let the price-list value prefill for the new product.
        // The line is no longer the stored row it was: drop its id
        // and variant so the server treats it as a new line.
        updateLine(l.key, {
          id: undefined,
          splitFromId: undefined,
          productId: v ?? '',
          productName: undefined,
          variantId: null,
          agreedUnitPrice: '',
          currentPrice: undefined,
          noFixedPrice: undefined,
        });
        unmark(l.key);
        if (v) prefillAgreed([{ key: l.key, productId: v, variantId: null, quantity: Number(l.quantity) }]);
      }}
    />
  );
});

/**
 * Issue #3700 (spec 208's rows) — what a *Modify* line says under its name, memoised: the no-fixed-
 * price marker, a refusal, the customer's note, and the hidden name its fields are labelled by.
 */
const ModifyLineMarks = memo(function ModifyLineMarks({
  line: l,
  orig,
  label,
  refused,
  openedWith,
}: {
  line: ModifyLineDraft;
  orig: AdminRfqItem | undefined;
  label: string;
  refused: boolean;
  /** The line's agreed-price field as the card opened it. */
  openedWith: string | undefined;
}): ReactNode {
  const tGroups = useTranslation('quote_requests');
  const agreedNum = Number(l.agreedUnitPrice);
  const typedAgreed = l.agreedUnitPrice.trim().length > 0 && Number.isFinite(agreedNum) ? agreedNum : null;
  // `specs/202-product-visibility-rules/` — a kept or split line is marked as its
  // stored line is (same product only), a picked one as the picker's row was (FR-043);
  // shown while the field holds no price above 0 (Q3). Refused: words and an icon,
  // tied to the product field (FR-041).
  const marked = orig ? orig.noFixedPrice === true : l.noFixedPrice === true;
  const showsMarker = orig
    ? showsNoFixedPriceOnStoredLine(
        marked,
        orig.agreedUnitPrice,
        l.agreedUnitPrice.trim() !== (openedWith ?? '').trim(),
        typedAgreed,
      )
    : showsNoFixedPrice(marked, typedAgreed);
  return (
    <>
      {showsMarker ? <NoFixedPriceMarker className="mt-1" /> : null}
      {refused ? (
        <p
          id={`rfq-modify-${l.key}-refused`}
          data-visibility-refused=""
          className="mt-1 flex items-start gap-1 text-xs font-medium text-destructive"
        >
          <EyeOff className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{tGroups('visibility.line.outside')}</span>
        </p>
      ) : null}
      {/* FR-001 — the customer's note is theirs: shown, never a field here. */}
      <div className="mt-1">
        <LineTexts lineNote={l.lineNote} lineDescription={null} />
      </div>
      {/* The line's name, for the accessible names of its fields. */}
      <span id={`rfq-modify-${l.key}-name`} hidden>
        {label}
      </span>
    </>
  );
});

/**
 * Issue #3700 (spec 208's rows) — a *Modify* line's cells after its product: quantity, agreed price,
 * reference and difference, proposed, the attribute columns, the line total and the row's actions.
 * Memoised as `ModifyLineProduct` is.
 */
const ModifyLineCells = memo(function ModifyLineCells({
  line: l,
  orig,
  entry,
  columns,
  currentPrices,
  position: i,
  label,
  quantityHeadId,
  priceHeadId,
  currency,
  busy,
  splitLabels,
  updateLine,
  onSplit,
  onRemove,
  format,
}: {
  line: ModifyLineDraft;
  orig: AdminRfqItem | undefined;
  /** The line catalogue's entry for the line's product; `null` while not answered. */
  entry: QuoteLineCatalogEntry | null;
  columns: QuoteLineCatalog['columns'];
  currentPrices: CurrentPrices;
  /** The line's position among all the lines, from 0. */
  position: number;
  /** The line's accessible name (with its variant), for *Split line* and *Remove*. */
  label: string;
  /** The column heads that name quantity and price, with the line's name. */
  quantityHeadId: string;
  priceHeadId: string;
  currency: string;
  busy: boolean;
  splitLabels: { action: (context: { name: string }) => string };
  updateLine: (key: string, patch: Partial<ModifyLineDraft>) => void;
  onSplit: (key: string) => void;
  onRemove: (key: string) => void;
  format: RfqNumberFormat;
}): ReactNode {
  const tGroups = useTranslation('quote_requests');
  const { desired, reference, qtyNum, typedAgreed, lineTotal } = modifyLineViewOf(l, orig, currentPrices);
  return (
    <>
      <TableCell className="align-top">
        <Input
          type="number"
          min={1}
          max={LINE_QUANTITY_MAX}
          // Named as on the create screen: the column, then the line (its product or number).
          aria-labelledby={`${quantityHeadId} rfq-modify-${l.key}-name`}
          aria-describedby={orig?.minimumWarning ? `rfq-line-${i}-minimum` : undefined}
          value={l.quantity}
          onChange={(e): void => updateLine(l.key, { quantity: e.target.value })}
          className={cn('w-20 scroll-mb-32', LINE_NUMBER_FIELD)}
        />
        <MinimumWarningBadge
          id={`rfq-line-${i}-minimum`}
          warning={orig?.minimumWarning}
          packagingUnitName={orig?.packagingUnitName}
        />
      </TableCell>
      <TableCell className="align-top">
        {/* The field's own message wraps here instead of widening the column. */}
        <div className="max-w-32">
          <DecimalInput
            places={4}
            min={0}
            aria-labelledby={`${priceHeadId} rfq-modify-${l.key}-name`}
            value={l.agreedUnitPrice}
            onValueChange={(text): void => updateLine(l.key, { agreedUnitPrice: text })}
            className={cn('w-28 scroll-mb-32', LINE_NUMBER_FIELD)}
          />
        </div>
      </TableCell>
      <TableCell className="align-top">
        <div className="flex min-h-9 min-w-36 items-center text-sm" data-testid="rfq-modify-reference">
          <ReferenceDifferenceCell
            view={reference}
            perBaseUnit={Boolean(orig?.packagingUnitName)}
            price={typedAgreed}
            currency={orig?.lineCurrency ?? currency}
          />
        </div>
      </TableCell>
      <TableCell className="align-top">
        <span className="flex min-h-9 items-center whitespace-nowrap text-sm tabular-nums text-muted-foreground">
          {desired !== null ? format.unitMoney(desired, currency) : '—'}
        </span>
      </TableCell>
      <LineAttributeCells columns={columns} entry={entry} />
      <TableCell className={cn('align-top text-right', STICKY_END_BEFORE_ACTIONS_CELL)}>
        <span className="flex min-h-9 items-center justify-end whitespace-nowrap text-sm font-medium tabular-nums">
          {lineTotal !== null ? format.money(lineTotal, currency) : '—'}
        </span>
      </TableCell>
      <TableCell className={cn('align-top', STICKY_ACTIONS_CELL)}>
        <div className="flex items-center gap-1">
          {l.productId && canSplitLine(qtyNum) ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              aria-label={splitLabels.action({ name: label })}
              title={splitLabels.action({ name: label })}
              disabled={busy}
              onClick={(): void => onSplit(l.key)}
            >
              <Split aria-hidden="true" />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={tGroups('quoteLines.line.remove', { name: label })}
            title={tGroups('quoteLines.line.remove', { name: label })}
            disabled={busy}
            onClick={(): void => onRemove(l.key)}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </div>
      </TableCell>
    </>
  );
});

/**
 * Issue #3700 (spec 208's rows) — a *Modify* line's description row content, memoised: a keystroke
 * in it draws this field alone, and one elsewhere does not draw it.
 */
const ModifyLineDescription = memo(function ModifyLineDescription({
  rowKey,
  value,
  error,
  disabled,
  lineName,
  onChange,
}: {
  rowKey: string;
  value: string;
  error: string | null;
  disabled: boolean;
  lineName: string;
  onChange: (key: string, next: string) => void;
}): ReactNode {
  return (
    <div className={STICKY_DETAIL_CONTENT}>
      <LineDescriptionField
        id={`rfq-modify-${rowKey}-description`}
        value={value}
        error={error}
        disabled={disabled}
        lineName={lineName}
        onChange={(next): void => onChange(rowKey, next)}
      />
    </div>
  );
});


/** Issue #3700 — the request's terms as the edit form holds them while they are typed. */
interface ModifyTermsValues {
  headerNote: string;
  expiresInDays: string;
}

/**
 * The edit form's terms — the header note and the validity days — holding their own state, so a
 * keystroke in them re-renders this section alone and none of the lines (issue #3700). The card
 * reads the values through `valuesRef` when it saves, and learns only whether they differ from
 * the stored request (`onDirtyChange`), which changes once, not on every key.
 */
function ModifyTerms({
  rfq,
  unshared,
  initialDays,
  validityInputRef,
  valuesRef,
  onDirtyChange,
}: {
  rfq: AdminRfqDetail;
  /** The quote is not shared yet: the days count from sharing (`specs/192-quote-request-draft-share/`). */
  unshared: boolean;
  /** The validity field as the card opened it. */
  initialDays: string;
  validityInputRef: { current: HTMLInputElement | null };
  valuesRef: { current: ModifyTermsValues };
  onDirtyChange: (dirty: boolean) => void;
}): ReactNode {
  const { language, tPlural } = useTranslationContext();
  const t = useTranslation('core');
  const tGroups = useTranslation('quote_requests');
  const [headerNote, setHeaderNote] = useState(valuesRef.current.headerNote);
  const [expiresInDays, setExpiresInDays] = useState(valuesRef.current.expiresInDays);
  useEffect(() => {
    valuesRef.current = { headerNote, expiresInDays };
  });
  const dirty = headerNote !== (rfq.headerNote ?? '') || expiresInDays.trim() !== initialDays;
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  // The deadline field's answers, all about the same date: what saving would
  // set, or — while the field is blank — what leaving it blank keeps. "Blank"
  // and "no deadline" are two of those answers and must not read as one.
  const now = new Date();
  const currentValidity = rfqValidity(rfq.expiresAt, now);
  const typedInput = parseValidityDays(expiresInDays);
  const previewDeadline = deadlineForDays(expiresInDays, now);
  const daysInvalid = typedInput.kind === 'invalid';
  // `specs/192-quote-request-draft-share/` (FR-031, FR-032) — not shared yet:
  // the days, counted from sharing, and no date; blank and 0 are no deadline.
  // Shared: 0 removes the deadline, it never ends validity now.
  const validityHelp = ((): string => {
    if (daysInvalid) return t('rfq.detail.validity.error.days');
    if (unshared) {
      const days = validityDeadlineDays(typedInput.kind === 'days' ? typedInput.days : null);
      return days !== null
        ? tPlural('quote_requests', 'validity.unshared.days', days, { days })
        : tGroups('validity.unshared.none');
    }
    if (previewDeadline !== null) {
      return t('rfq.detail.validity.help.preview', { date: formatDateTime(previewDeadline.toISOString(), language) });
    }
    if (typedInput.kind === 'days') return tGroups('validity.previewNone');
    if (currentValidity.kind === 'none') return t('rfq.detail.validity.help.keepNone');
    return t(
      currentValidity.kind === 'active' ? 'rfq.detail.validity.help.keepActive' : 'rfq.detail.validity.help.keepLapsed',
      { date: formatDateTime(currentValidity.expiresAt, language) },
    );
  })();

  return (
    <EditorSection title={t('rfq.detail.modify.section.terms')} contentClassName="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="modify-note">{t('rfq.detail.modify.headerNote')}</Label>
        <Textarea
          id="modify-note"
          value={headerNote}
          onChange={(e): void => setHeaderNote(e.target.value)}
          rows={2}
        />
      </div>
      {/* The validity deadline sits with the header note because both are
          properties of the request rather than of a line, and both are saved
          by the one "Save revision" button below — re-dating is part of
          re-quoting, not a second thing to remember. */}
      <div className="space-y-1.5">
        <Label htmlFor="modify-expires-in-days" className="flex items-center gap-1.5">
          <CalendarClock className="size-3.5 opacity-70" aria-hidden="true" />
          {unshared ? tGroups('validity.unshared.field') : t('rfq.detail.validity.field')}
        </Label>
        <Input
          id="modify-expires-in-days"
          ref={validityInputRef}
          type="number"
          min={0}
          max={QUOTE_VALIDITY_DAYS_MAX}
          step={1}
          inputMode="numeric"
          className="w-40 tabular-nums"
          value={expiresInDays}
          placeholder={t('rfq.detail.validity.placeholder')}
          aria-describedby="modify-expires-in-days-help"
          aria-invalid={daysInvalid || undefined}
          onChange={(e): void => setExpiresInDays(e.target.value)}
        />
        <p
          id="modify-expires-in-days-help"
          className={cn('text-xs', daysInvalid ? 'text-destructive' : 'text-muted-foreground')}
        >
          {validityHelp}
        </p>
      </div>
    </EditorSection>
  );
}


/**
 * The registry loads a route component through a dynamic-import factory and
 * reads its default export (feature 091, FR-013). The named export stays: it is
 * the spelling this module's own code and its tests use.
 */
export default RfqDetail;
