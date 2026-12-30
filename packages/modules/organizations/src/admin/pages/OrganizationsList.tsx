import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Building2, Plus } from 'lucide-react';
import type {
  AdminOrganization,
  AdminOrganizationListResponse,
  CustomFieldFilter,
  CustomFieldFilters,
  CustomFieldListFilterField,
  OrganizationModerationSummary,
} from '@endora-commerce/contracts';
import { ApiError, apiClient, formatDateTime, useAuth } from '@endora-commerce/admin-kit/lib';
import { Button, EmptyState, HelpTip, Select } from '@endora-commerce/admin-kit/ui';
import {
  CustomFieldListFilters,
  ListLayoutButton,
  ListPage,
  ListToolbar,
  ListToolbarSearch,
  OrganizationStatusBadge,
  ResponsiveTable,
  RowActionMenu,
  RowActionMenuItem,
  customFieldDisplayName,
  customFieldFilterRefusal,
  emptyCustomFieldFilters,
  toCustomFieldFiltersParam,
  useCustomFieldListFilterFields,
  useListLayout,
  useListPagination,
  withContextualColumn,
  withCustomFieldFilter,
  type LayoutColumn,
  type ListPageLoad,
  type ResponsiveColumn,
} from '@endora-commerce/admin-kit/components';
import { useTranslation, useTranslationContext } from '@endora-commerce/admin-kit/i18n';
import { vatStatusLabelKey } from '../lib/vat-status-label.js';

const STATUSES = ['pending_verification', 'active', 'blocked', 'rejected'] as const;
type StatusFilter = '' | (typeof STATUSES)[number];

/** `?status=` as the list's first filter (`specs/188-policy-points/` FR-042): the moderation queue deep-links. */
function statusFromQuery(value: string | null): StatusFilter {
  return (STATUSES as readonly string[]).includes(value ?? '') ? (value as StatusFilter) : '';
}

/**
 * *Waiting because* (`specs/188-policy-points/` FR-040, FR-044) — the first
 * reason of a pending Organization's latest automatic evaluation and how many
 * more, every reason behind the kit's disclosure (a button, so it opens by
 * keyboard and touch too, where a hover tooltip would not). "No automatic
 * evaluation" for an Organization none was recorded for.
 */
function WaitingBecause({
  summary,
  label,
  subjectId,
}: {
  summary: OrganizationModerationSummary | null | undefined;
  label: (key: string, params?: Record<string, string | number>) => string;
  /** The id of the row's Organization name, so each row's disclosure is named after its Organization. */
  subjectId: string;
}): ReactNode {
  if (!summary || summary.reasons.length === 0) {
    return <span className="text-sm text-muted-foreground">{label('moderation.policy.noEvaluation')}</span>;
  }
  const [first, ...rest] = summary.reasons;
  return (
    <span className="inline-flex items-center gap-1 text-sm">
      <span>{first!.label}</span>
      {rest.length > 0 ? (
        <>
          <span className="text-muted-foreground">{label('moderation.policy.moreReasons', { count: rest.length })}</span>
          <HelpTip subjectId={subjectId}>
            <span className="sr-only">{label('moderation.policy.allReasons')}</span>
            <ul className="list-disc space-y-1 pl-4">
              {summary.reasons.map((reason) => (
                <li key={`${reason.moduleId}:${reason.participantId}:${reason.code}`}>{reason.label}</li>
              ))}
            </ul>
          </HelpTip>
        </>
      ) : null}
    </span>
  );
}

/** The id of a row's name link; `ResponsiveTable` renders one layout, so it is unique per row. */
const organizationNameId = (organizationId: string): string => `organization-name-${organizationId}`;

/** `GET /api/v1/admin/organizations` serves at most 200 rows a page. */
const MAX_PAGE_SIZE = 200;

/** The Organization custom fields the list offers as filters (issue #1903). */
const CUSTOM_FIELD_FILTERS_ENDPOINT = '/api/v1/admin/organizations/custom-field-filters';
/** Custom fields — their filters included — are shown only to a reader who may view them. */
const CUSTOM_FIELDS_READ_PERMISSION = 'custom_fields:read';

/** The custom fields offered as list filters, as the kit's hook reads them. */
type OfferedCustomFields = ReturnType<typeof useCustomFieldListFilterFields>;

/**
 * Reads the offered custom fields and hands them to the list. Renders
 * nothing: it is mounted only for a reader holding `custom_fields:read`, so
 * only they read the fields — and whether or not *More filters* is open, so a
 * refused filter is named by its label while the panel is folded away.
 */
function CustomFieldFilterSource({ onOffered }: { onOffered: (offered: OfferedCustomFields) => void }): null {
  const offered = useCustomFieldListFilterFields(CUSTOM_FIELD_FILTERS_ENDPOINT);
  const { fields, status, reload } = offered;
  useEffect(() => {
    onOffered({ fields, status, reload });
  }, [fields, status, reload, onOffered]);
  return null;
}

/** The list's own-layout id (`specs/227-list-layouts/` research R1); the moderation queue shares it (FR-013). */
const LIST_LAYOUT_ID = 'organizations';

/** What an empty cell shows, as on the other lists. */
const EMPTY_CELL = '—';

/** A country code as the reader's language names it; the code itself where the runtime cannot. */
function countryName(code: string, language: string): string {
  try {
    return new Intl.DisplayNames([language], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The registered address in the reader's order: street, then postal code and city, then the country. */
function RegisteredAddress({ address, language }: { address: AdminOrganization['registeredAddress'] | undefined; language: string }): ReactNode {
  const street = address?.street?.trim() ?? '';
  const place = [address?.postalCode?.trim(), address?.city?.trim()].filter(Boolean).join(' ');
  const country = address?.country ? countryName(address.country, language) : '';
  if (!street && !place && !country) return EMPTY_CELL;
  // Long addresses wrap inside the cell, so the page never scrolls sideways. The
  // width is held in the desktop table only — `lg`, where `ResponsiveTable`
  // swaps the phone cards for it — so a card's address uses the card's width.
  return (
    <span className="block whitespace-normal break-words lg:min-w-40 lg:max-w-64">
      {[street, place, country].filter(Boolean).join(', ')}
    </span>
  );
}

/**
 * The request for one page of the list (issue #1473): the filters that are
 * set, and the page. Exported so the request a filter state makes is
 * assertable without a rendered screen.
 */
export function organizationsListPath(filters: {
  status: StatusFilter;
  q: string;
  page: number;
  pageSize: number;
  /** Issue #1903 — the custom-field filters as `toCustomFieldFiltersParam` writes them; `null` for none. */
  customFieldFilters?: string | null;
}): string {
  const params = new URLSearchParams();
  if (filters.status) params.set('filter[status]', filters.status);
  const q = filters.q.trim();
  if (q) params.set('q', q);
  if (filters.customFieldFilters) params.set('customFieldFilters', filters.customFieldFilters);
  params.set('page', String(filters.page));
  params.set('pageSize', String(filters.pageSize));
  return `/api/v1/admin/organizations?${params.toString()}`;
}

/**
 * The Organizations list — the kit's `ListPage` pattern (issue #1439, DS-05):
 * "New organization" in the header, a toolbar row of filters, one results
 * table, the pager (issue #1473: the API answered its first 50 rows and the
 * screen offered no way past them except the search).
 *
 * Issue #1903 — the custom fields marked as list filters sit behind *More
 * filters*, for a reader who may view custom fields, as on the Orders, Quote
 * Requests, Projects and Tasks lists. The server applies them inside the
 * caller's reach; one it no longer offers is the list's error, with *Remove
 * this filter* as its way out.
 */
export function OrganizationsList({
  initialStatus = '',
  title,
}: {
  initialStatus?: StatusFilter;
  /** The page heading, when a route shows the roster under a name of its own (the moderation queue). */
  title?: string;
} = {}): ReactNode {
  const { language } = useTranslationContext();
  const t = useTranslation('core');
  const own = useTranslation('organizations');
  // Feature 154 — creating an Organization is `customers:manage`, as the
  // `/organizations/new` route is; a read-only operator is not shown a button
  // that would open a screen they cannot use.
  const { hasPermission } = useAuth();
  const canCreate = hasPermission('customers:manage');
  // `specs/177-tax-id-scope/` (`contracts/admin-surfaces.md` §4.5) — the
  // installation-wide screens, each under its own code. The routes and the
  // backend also refuse a scoped administrator; the menu shows what the code allows.
  const canManageTaxIdScope = hasPermission('organizations:manage-tax-id-scope');
  const canConvert = hasPermission('organizations:convert-to-company');
  const hasMenu = canManageTaxIdScope || canConvert;
  const pager = useListPagination({ scope: 'organizations', maxPageSize: MAX_PAGE_SIZE });
  const { resetPage, syncTotal } = pager;
  const [rows, setRows] = useState<AdminOrganization[]>([]);
  const [total, setTotal] = useState(0);
  const [load, setLoad] = useState<ListPageLoad>({ kind: 'loading' });
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState<StatusFilter>(() => statusFromQuery(searchParams.get('status')) || initialStatus);
  // `?q=` opens the list already searched, as `?status=` opens it filtered.
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const [reloadKey, setReloadKey] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const canFilterCustomFields = hasPermission(CUSTOM_FIELDS_READ_PERMISSION);
  const [customFields, setCustomFields] = useState<CustomFieldFilters>(emptyCustomFieldFilters);
  const [offeredCustomFields, setOfferedCustomFields] = useState<OfferedCustomFields | null>(null);
  /** The custom-field filter the server refused, until the operator removes it. */
  const [refusedCustomField, setRefusedCustomField] = useState<string | null>(null);
  const customFieldFields: readonly CustomFieldListFilterField[] = offeredCustomFields?.fields ?? [];
  // Without the permission, none is sent.
  const customFieldParam = canFilterCustomFields ? toCustomFieldFiltersParam(customFields) : null;
  const path = organizationsListPath({ status, q, customFieldFilters: customFieldParam, ...pager.query });

  useEffect(() => {
    // A response that lands after a newer request was sent is dropped, so a
    // slow page cannot overwrite the one the operator is looking at now.
    let alive = true;
    setLoad({ kind: 'loading' });
    setRefusedCustomField(null);
    apiClient
      .get<AdminOrganizationListResponse>(path)
      .then((res) => {
        if (!alive) return;
        setRows(res.data);
        setTotal(res.meta.total);
        syncTotal(res.meta.total);
        setLoad({ kind: 'ready' });
      })
      .catch((err: unknown) => {
        if (!alive) return;
        // A custom field no longer offered as a filter is named, with a way to drop it.
        const refused = customFieldFilterRefusal(err);
        if (refused !== null) {
          setRows([]);
          setTotal(0);
          setRefusedCustomField(refused);
          setLoad({ kind: 'ready' });
          return;
        }
        setLoad({ kind: 'error', ...(err instanceof ApiError ? { message: err.envelope.error.message } : {}) });
      });
    return () => {
      alive = false;
    };
  }, [path, reloadKey, syncTotal]);

  const customFieldCount = canFilterCustomFields ? Object.keys(customFields).length : 0;
  const filtered = status !== '' || q.trim() !== '' || customFieldCount > 0;
  const clearFilters = useCallback((): void => {
    setStatus('');
    setQ('');
    setCustomFields(emptyCustomFieldFilters());
    resetPage();
  }, [resetPage]);

  const changeCustomField = useCallback(
    (key: string, filter: CustomFieldFilter | null): void => {
      setCustomFields((current) => withCustomFieldFilter(current, key, filter));
      resetPage();
    },
    [resetPage],
  );

  // The fields are folded behind *More filters* only once there is something to show.
  const customFieldFilters =
    canFilterCustomFields &&
    offeredCustomFields !== null &&
    (offeredCustomFields.status === 'error' || offeredCustomFields.fields.length > 0) ? (
      <CustomFieldListFilters
        idPrefix="organizations"
        fields={offeredCustomFields.fields}
        value={customFields}
        onChange={changeCustomField}
        language={language}
        status={offeredCustomFields.status}
        onRetry={offeredCustomFields.reload}
      />
    ) : null;

  const listLoad: ListPageLoad =
    refusedCustomField !== null
      ? {
          kind: 'error',
          message: t('customFieldFilters.error.unavailable', {
            field: customFieldDisplayName(customFieldFields, refusedCustomField, language),
          }),
          action: (
            <Button
              className="min-h-11 sm:min-h-8"
              variant="outline"
              size="sm"
              onClick={(): void => changeCustomField(refusedCustomField, null)}
            >
              {t('customFieldFilters.error.remove')}
            </Button>
          ),
        }
      : load;

  // `specs/227-list-layouts/` (`contracts/admin-ui.md` §4) — the columns a
  // layout may hold, in built-in order: today's four first, then the offered
  // ones, off until chosen (FR-024). Stable between renders, as the hook asks.
  const layoutColumns = useMemo<LayoutColumn<AdminOrganization>[]>(
    () => [
      {
        id: 'name',
        label: t('organizations.column.name'),
        header: t('organizations.column.name'),
        builtIn: true,
        identifying: true,
        primary: true,
        // The name is the way into the record, as on every other list; a
        // separate "Open" button in each row only repeated it.
        // A minimum width in the desktop table only (`lg`, where `ResponsiveTable`
        // swaps the cards for it), so a long name stays readable beside every
        // offered column; on a card the name keeps the card's width.
        render: (o) => (
          <Link
            id={organizationNameId(o.id)}
            to={`/organizations/${o.id}`}
            className="font-medium break-words text-primary hover:underline lg:inline-block lg:min-w-64"
          >
            {o.name}
          </Link>
        ),
        // The phone card's second line: `ResponsiveTable` draws `meta` on cards
        // only, never in the desktop table. The tax ID stays there also when
        // its own column is shown (`specs/227-list-layouts/contracts/admin-ui.md` §4).
        // A personal Organization has no tax ID (`specs/177-tax-id-scope/`).
        meta: (o) =>
          o.isPersonal ? (
            <span className="text-xs text-muted-foreground">{t('organizations.personalAccount')}</span>
          ) : o.taxId ? (
            <span className="font-mono text-xs text-muted-foreground">{o.taxId}</span>
          ) : null,
      },
      {
        id: 'status',
        label: t('organizations.column.status'),
        header: t('organizations.column.status'),
        builtIn: true,
        render: (o) => <OrganizationStatusBadge status={o.status} />,
      },
      {
        id: 'vat',
        label: t('organizations.column.vat'),
        header: t('organizations.column.vat'),
        builtIn: true,
        hideOnMobile: true,
        render: (o) => own(vatStatusLabelKey(o.vatStatus, o.isPersonal)),
      },
      {
        id: 'registered',
        label: t('organizations.column.registered'),
        header: t('organizations.column.registered'),
        builtIn: true,
        hideOnMobile: true,
        render: (o) => formatDateTime(o.createdAt, language),
      },
      {
        id: 'address',
        label: own('list.column.address'),
        header: own('list.column.address'),
        builtIn: false,
        render: (o) => <RegisteredAddress address={o.registeredAddress} language={language} />,
      },
      {
        id: 'city',
        label: own('list.column.city'),
        header: own('list.column.city'),
        builtIn: false,
        render: (o) => o.registeredAddress?.city?.trim() || EMPTY_CELL,
      },
      {
        id: 'taxId',
        label: t('organizations.column.taxId'),
        header: t('organizations.column.taxId'),
        builtIn: false,
        render: (o) => (o.taxId ? <span className="font-mono text-sm">{o.taxId}</span> : EMPTY_CELL),
      },
    ],
    [t, own, language],
  );
  const layout = useListLayout({ listId: LIST_LAYOUT_ID, columns: layoutColumns });
  // `specs/188-policy-points/` FR-040 — the moderation queue says why each one
  // waits. A contextual column: the filter brings it, after status or last, and
  // the layout never holds it (`specs/227-list-layouts/` FR-008).
  const waitingBecause = useMemo<ResponsiveColumn<AdminOrganization>>(
    () => ({
      id: 'waitingBecause',
      header: own('moderation.policy.column.waitingBecause'),
      render: (o) => <WaitingBecause summary={o.moderation} label={own} subjectId={organizationNameId(o.id)} />,
    }),
    [own],
  );
  const columns =
    status === 'pending_verification' ? withContextualColumn(layout.columns, waitingBecause, 'status') : layout.columns;

  const create = canCreate ? (
    <Button asChild>
      <Link to="/organizations/new">
        <Plus size={16} aria-hidden="true" />
        {own('list.newOrganization')}
      </Link>
    </Button>
  ) : null;

  return (
    <>
      {canFilterCustomFields ? <CustomFieldFilterSource onOffered={setOfferedCustomFields} /> : null}
      <ListPage
        title={title ?? t('organizations.page.title')}
        actions={
          canCreate || hasMenu ? (
            <>
              {create}
              {hasMenu ? (
                <RowActionMenu label={own('list.menu.label')}>
                  {canManageTaxIdScope ? (
                    <RowActionMenuItem asChild>
                      <Link to="/organizations/tax-id-scope">{own('list.menu.taxIdScope')}</Link>
                    </RowActionMenuItem>
                  ) : null}
                  {canConvert ? (
                    <RowActionMenuItem asChild>
                      <Link to="/organizations/convert-to-company">{own('list.menu.convertPersonal')}</Link>
                    </RowActionMenuItem>
                  ) : null}
                </RowActionMenu>
              ) : null}
            </>
          ) : null
        }
        load={listLoad}
        onRetry={() => setReloadKey((key) => key + 1)}
        count={own('list.count', { count: total })}
        toolbar={
          // The kit toolbar (issue #1500, SALES-24): a `search` landmark.
          <ListToolbar
            className="min-w-0 flex-1"
            label={own('list.toolbar.label')}
            search={
              <ListToolbarSearch
                ref={searchRef}
                label={t('organizations.field.search')}
                value={q}
                onValueChange={(next): void => {
                  setQ(next);
                  resetPage();
                }}
              />
            }
            filters={
              <Select
                aria-label={t('organizations.field.status')}
                className="w-auto"
                value={status}
                onChange={(e): void => {
                  setStatus(e.target.value as StatusFilter);
                  resetPage();
                }}
              >
                <option value="">{own('list.filter.allStatuses')}</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {own(`status.${s}`)}
                  </option>
                ))}
              </Select>
            }
            actions={<ListLayoutButton layout={layout} />}
            moreFilters={customFieldFilters}
            moreFiltersActiveCount={customFieldCount}
            filtersActive={filtered}
            onClearFilters={clearFilters}
          />
        }
        pagination={pager.footer(total)}
      >
        <ResponsiveTable
          data={rows}
          keyExtractor={(o) => o.id}
          emptyState={
            filtered ? (
              <EmptyState
                variant="no-results"
                title={own('list.emptyFiltered')}
                onClearFilters={clearFilters}
                focusAfterClear={searchRef}
              />
            ) : (
              <EmptyState
                icon={<Building2 size={20} />}
                title={own('list.emptyTitle')}
                description={own('list.empty')}
                action={create}
              />
            )
          }
          columns={columns}
        />
      </ListPage>
    </>
  );
}

/**
 * The registry loads a route component through a dynamic-import factory and
 * reads its default export (feature 091, FR-013). The named export stays: it is
 * the spelling this module's own code and its tests use.
 */
export default OrganizationsList;
