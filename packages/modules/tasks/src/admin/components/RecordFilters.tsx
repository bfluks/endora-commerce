import { useCallback, useState, type ReactNode } from 'react';
import type { TaskContextOption, TaskLinkKind, TaskLookupOption } from '@endora-commerce/contracts';
import { ApiError } from '@endora-commerce/admin-kit/lib';
import { Label, Select } from '@endora-commerce/admin-kit/ui';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { tasksApi } from '../api.js';
import { useFilterableKinds, useMarkedRecordOptions } from '../lib/linkable-kinds.js';
import { withFilter } from '../lib/task-filters.js';
import type { LookupOption } from './LookupPicker.js';
import { RecordFilter } from './RecordFilter.js';
import { taskLabel } from './TaskPicker.js';

export interface RecordFiltersProps {
  idPrefix: string;
  params: URLSearchParams;
  onChange: (next: URLSearchParams) => void;
}

/** How many Tasks one search for a parent offers. */
const PARENT_LIMIT = 20;

const searchContexts = (q: string): Promise<TaskContextOption[]> => tasksApi.lookupContextFilters({ q });

/** Only Tasks that have sub-tasks: filtering by another one could show nothing. */
async function searchParents(q: string): Promise<LookupOption[]> {
  const query = new URLSearchParams({ limit: String(PARENT_LIMIT), hasSubtasks: 'true' });
  if (q.trim()) query.set('q', q.trim());
  const page = await tasksApi.listTasksBy(query);
  return page.items.map((task) => ({ id: task.id, label: taskLabel(task), sublabel: task.status.name }));
}

async function readParent(id: string): Promise<LookupOption | null> {
  try {
    const task = await tasksApi.getTask(id);
    return { id: task.id, label: taskLabel(task) };
  } catch (error) {
    // A Task that is gone, or hidden from this reader, is answered 404 alike.
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * Narrowing the Tasks list to those of one record (issue #502): the record a
 * Task belongs to, a record it is linked to, the Task it is a sub-task of. Each
 * offers a reader only what they may see; a kind of linked record whose module
 * is off, or which the reader may not read, is not offered — but one the address
 * already names stays, so that it can be cleared.
 */
export function RecordFilters(props: RecordFiltersProps): ReactNode {
  const { params, onChange } = props;
  const t = useTranslation('tasks');
  const id = (name: string): string => `${props.idPrefix}-${name}`;
  // Filtering by a record is reading it: a Quote Request with `rfqs:read` too (issue #3238).
  const linkable = useFilterableKinds();
  // A private customer's Organization says so among the options (`specs/226-department-tasks/` FR-060).
  const marked = useMarkedRecordOptions();
  /** The Organizations met in a search or read by id that are private customers': the chosen one is marked by the field. */
  const [personalIds, setPersonalIds] = useState<ReadonlySet<string>>(() => new Set());
  const learnPersonal = useCallback((options: readonly TaskLookupOption[]): void => {
    const personal = options.filter((option) => option.personal).map((option) => option.id.toLowerCase());
    if (personal.length > 0) setPersonalIds((before) => new Set([...before, ...personal]));
  }, []);
  /** The kind chosen before a record of it is. */
  const [pending, setPending] = useState<TaskLinkKind | null>(null);
  const inAddress = params.get('linkedKind') as TaskLinkKind | null;
  const kind = inAddress ?? pending;
  const kinds = kind !== null && !linkable.includes(kind) ? [...linkable, kind] : linkable;
  const contextType = params.get('contextType');

  const setBoth = (first: Parameters<typeof withFilter>[1], a: string | null, second: Parameters<typeof withFilter>[1], b: string | null): void =>
    onChange(withFilter(withFilter(params, first, a), second, b));

  const readContext = useCallback(
    async (contextId: string): Promise<LookupOption | null> =>
      contextType === null ? null : ((await tasksApi.lookupContextFilters({ contextType, contextId }))[0] ?? null),
    [contextType],
  );
  const searchRecords = useCallback(
    async (q: string) => {
      if (!kind) return [];
      const found = await tasksApi.lookupRecords(kind, q, 'filter');
      learnPersonal(found);
      return marked(found);
    },
    [kind, marked, learnPersonal],
  );
  const readRecord = useCallback(
    async (recordId: string) => {
      if (!kind) return null;
      const found = await tasksApi.lookupRecord(kind, recordId, 'filter');
      if (found) learnPersonal([found]);
      return found;
    },
    [kind, learnPersonal],
  );
  const linkedId = params.get('linkedId')?.toLowerCase() ?? null;
  const chosenPersonal = kind === 'organization' && inAddress === kind && linkedId !== null && personalIds.has(linkedId);

  return (
    <>
      <div className="space-y-1">
        <Label htmlFor={id('context')}>{t('list.col.context')}</Label>
        <RecordFilter<TaskContextOption>
          id={id('context')}
          value={params.get('contextId')}
          load={searchContexts}
          read={readContext}
          onChange={(option): void => setBoth('contextType', option?.contextType ?? null, 'contextId', option?.id ?? null)}
          placeholder={t('filter.record.any')}
        />
      </div>
      {kinds.length > 0 ? (
        <div className="space-y-1">
          <Label htmlFor={id('linked-kind')}>{t('filter.linked')}</Label>
          <Select
            id={id('linked-kind')}
            value={kind ?? ''}
            onChange={(event): void => {
              setPending((event.target.value || null) as TaskLinkKind | null);
              if (inAddress !== null) setBoth('linkedKind', null, 'linkedId', null);
            }}
          >
            <option value="">{t('filter.linked.any')}</option>
            {kinds.map((option) => (
              <option key={option} value={option}>
                {t(`links.kind.${option}`)}
              </option>
            ))}
          </Select>
          {kind !== null ? (
            <>
              <Label htmlFor={id('linked-record')} className="sr-only">
                {t('filter.linked.record')}
              </Label>
              {/* Keyed by the kind: a new kind starts a new search. */}
              <RecordFilter
                key={kind}
                id={id('linked-record')}
                value={params.get('linkedId')}
                load={searchRecords}
                read={readRecord}
                onChange={(option): void => {
                  setPending(kind);
                  setBoth('linkedKind', option ? kind : null, 'linkedId', option?.id ?? null);
                }}
                placeholder={t(kind === 'organization' ? 'links.placeholder.organization' : 'links.placeholder')}
                describedBy={chosenPersonal ? id('linked-record-mark') : undefined}
              />
              {/* A chosen private customer says so in words by the field, not only among the options (FR-060). */}
              {chosenPersonal ? (
                <p id={id('linked-record-mark')} className="text-xs text-muted-foreground">
                  {t('links.personal')}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-1">
        <Label htmlFor={id('parent')}>{t('filter.parent')}</Label>
        <RecordFilter
          id={id('parent')}
          value={params.get('parentId')}
          load={searchParents}
          read={readParent}
          onChange={(option): void => onChange(withFilter(params, 'parentId', option?.id ?? null))}
          placeholder={t('filter.parent.any')}
        />
      </div>
    </>
  );
}
