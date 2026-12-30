import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CornerLeftUp, Link2, UserCheck, X } from 'lucide-react';
import type { CreateTaskBody, TaskContext, TaskDetail, TaskLinkTarget } from '@endora-commerce/contracts';
import { TASK_LINK_KINDS, TASK_TITLE_MAX, UUID_SHAPE_PATTERN } from '@endora-commerce/contracts';
import { CustomFieldValuesPanel, StickyFormActions } from '@endora-commerce/admin-kit/components';
import { readReturnTo, useAuth, useFocusFirstInvalid, withReturnTo } from '@endora-commerce/admin-kit/lib';
import {
  Button,
  Card,
  CardContent,
  FormField,
  Input,
  Label,
  PageHeader,
  Switch,
} from '@endora-commerce/admin-kit/ui';
import { useAppLanguage, useTranslation } from '@endora-commerce/admin-kit/i18n';
import { tasksApi } from '../api.js';
import { AssigneePicker, type ChosenAssignee } from '../components/AssigneePicker.js';
import { dueOf, TaskFieldInputs, taskFieldValuesOf, type TaskFieldValues } from '../components/TaskFieldInputs.js';
import { useCurrentAdmin } from '../lib/current-admin.js';
import { errorMessage } from '../lib/labels.js';
import { TASK_CREATED_STATE } from '../lib/created-task.js';

const UUID = UUID_SHAPE_PATTERN;
const LINK_PARAM = new RegExp(`^(${TASK_LINK_KINDS.join('|')}):(${UUID})$`, 'i');
const CONTEXT_PARAM = new RegExp(`^([a-z][a-z0-9_]*):(${UUID})(?::(${UUID}))?$`, 'i');

/** `?link=<kind>:<id>` — the record a panel's *Add task* was pressed on; anything else is ignored. */
function linkFromParam(value: string | null): TaskLinkTarget | null {
  const match = value ? LINK_PARAM.exec(value) : null;
  return match ? { kind: match[1]!.toLowerCase() as TaskLinkTarget['kind'], id: match[2]!.toLowerCase() } : null;
}

/** `?context=<type>:<id>[:<group>]` — the record (and group) to create the Task in; anything else is ignored. */
function contextFromParam(value: string | null): TaskContext | null {
  const match = value ? CONTEXT_PARAM.exec(value) : null;
  if (!match) return null;
  return {
    contextType: match[1]!.toLowerCase(),
    contextId: match[2]!.toLowerCase(),
    ...(match[3] ? { contextGroupId: match[3].toLowerCase() } : {}),
  };
}

/** A link the form was opened with, or its record's Organization: named once the lookup answers. */
interface PrefilledLink {
  target: TaskLinkTarget;
  /** The record's name, or `null` while it is not known — the lookup failed, or the reader may not read it. */
  label: string | null;
  /** A private customer's personal Organization (`specs/226-department-tasks/` FR-060). */
  personal: boolean;
}

const sameTarget = (a: TaskLinkTarget, b: TaskLinkTarget): boolean => a.kind === b.kind && a.id === b.id;
const keyOf = (target: TaskLinkTarget | null): string => (target ? `${target.kind}:${target.id}` : '');

/** What the links' status region last said: a link removed, or the started record's Organization arriving. */
interface LinkNotice {
  said: 'removed' | 'added';
  target: TaskLinkTarget;
  label: string | null;
}

/**
 * The links of the `?link=` the form shows, and so saves. `key` is that `link`: when the address
 * names another record, or none — the palette's *New task* opens `/tasks/new` on the same screen —
 * the links start again from it.
 */
interface Prefill {
  key: string;
  links: PrefilledLink[];
  notice: LinkNotice | null;
}

const prefillOf = (link: TaskLinkTarget | null): Prefill => ({
  key: keyOf(link),
  links: link ? [{ target: link, label: null, personal: false }] : [],
  notice: null,
});

/**
 * How long saving waits for the started record's lookup, so that its Organization is saved with
 * it. The lookup has no timeout of its own; past this the Task is saved without the Organization,
 * as it is when the lookup fails.
 */
const LOOKUP_WAIT_MS = 5_000;

/** `settled`, or `ms` later, whichever comes first. */
async function waitAtMost(settled: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([settled, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Creating a Task (`specs/163-projects-and-tasks/`, User Story 2;
 * `contracts/admin-surfaces.md` §2).
 *
 * A Task created here belongs to no record — a Project's Tasks are created on
 * the Project's own *Tasks* tab, into a Stage, which is the only place that
 * knows the Stage. A title is required; everything else is not — the
 * description in the kit's reference editor, the due date with an optional
 * time, the start date, the priority, the tags, the assignees and the `task`
 * custom fields (`specs/165-task-management/` User Story 1). The new Task
 * starts in the workflow's initial status and opens — or, added from a record
 * with a way back, returns to that record, whose Tasks panel says it was created.
 *
 * `?parent=<taskId>` — *Add sub-task* on a Task's screen — creates the Task as
 * a sub-task of that one (User Story 5), named at the top of the form. The
 * server decides whether it may be: a parent the operator may not see, or one
 * that would nest too deep, is refused in its own words.
 *
 * `?link=<kind>:<id>` — *Add task* on an Opportunity's, an Order's or a Quote
 * Request's *Tasks* panel — creates the Task linked to that record, and
 * `?context=<type>:<id>[:<group>]` creates it in that record and group
 * (User Story 6). The form says so, naming the record to who may see it
 * (issue #512); the server validates both. Opened from an Order, a Quote
 * Request or an Opportunity, the form also holds that record's Organization
 * when the reader may read it (`specs/226-department-tasks/` FR-005): the
 * lookup of the record answers it, the server never adds it by itself, and
 * each prefilled link can be removed before saving. When the lookup fails, the
 * record's own link is still sent. What is saved is what the form shows: a
 * change of `?link=` (or `?parent=`) on this screen starts the prefill again,
 * an Organization is not added once its record was removed, and saving before
 * the lookup answers waits for it, at most `LOOKUP_WAIT_MS`.
 *
 * *Save as draft* creates the Task as its caller's draft — nobody else sees
 * it or is told until it is published on its screen — and the **Private**
 * switch keeps it to its caller and the holders of *See private tasks*
 * (User Story 8). While the switch is on, the Task can be assigned only to the
 * caller, so the picker of other people gives way to that one choice; a Task
 * started inside a record is never private, so it offers no switch.
 */
export function TaskCreate(): ReactNode {
  const t = useTranslation('tasks');
  const tCore = useTranslation('core');
  const navigate = useNavigate();
  const me = useCurrentAdmin();
  const { hasPermission } = useAuth();
  const { language } = useAppLanguage();
  const [searchParams] = useSearchParams();
  const parentTaskId = searchParams.get('parent');
  // `?returnTo=` — the record screen whose *Add task* opened this form (issue #512).
  const returnTo = readReturnTo(searchParams);
  const link = linkFromParam(searchParams.get('link'));
  const context = contextFromParam(searchParams.get('context'));
  const [parent, setParent] = useState<TaskDetail | null>(null);
  const ids = { title: useId(), assignee: useId(), private: useId(), draftHint: useId(), links: useId() };
  const [title, setTitle] = useState('');
  const [fields, setFields] = useState<TaskFieldValues>(() => taskFieldValuesOf());
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, unknown>>({});
  const [assignees, setAssignees] = useState<ChosenAssignee[]>([]);
  const [isPrivate, setPrivate] = useState(false);
  /** Who turning *Private* on took off the assignees, in a sentence; empty otherwise. */
  const [removedByPrivate, setRemovedByPrivate] = useState('');
  const [missingTitle, setMissingTitle] = useState(false);
  /** Which button sent the form — only that one shows it is busy (issue #512). */
  const [pending, setPending] = useState<'create' | 'draft' | null>(null);
  const busy = pending !== null;
  /** Set as the form is sent, before the state above renders: a second press sends nothing. */
  const sending = useRef(false);
  const invalid = useFocusFirstInvalid<HTMLFormElement>();
  const [error, setError] = useState<string | null>(null);

  // The parent named at the top of the form; without it the Task is still sent under it.
  useEffect(() => {
    if (!parentTaskId) return;
    let live = true;
    tasksApi
      .getTask(parentTaskId)
      .then((loaded) => {
        if (live) setParent(loaded);
      })
      .catch(() => undefined);
    return (): void => {
      live = false;
    };
  }, [parentTaskId]);

  // The links the Task will be created with: the record it was started from, then its Organization.
  // The ref is what saving reads after waiting for the lookup; the state is what renders it.
  const linkKey = keyOf(link);
  const [prefill, setPrefillState] = useState<Prefill>(() => prefillOf(link));
  const prefillRef = useRef(prefill);
  if (prefill.key !== linkKey) {
    // Another record's address, or none, on this same screen: what it shows starts again from it.
    const fresh = prefillOf(link);
    prefillRef.current = fresh;
    setPrefillState(fresh);
  }
  /** Changes the links of `key` — and nothing once the address names another record. */
  const updatePrefill = useCallback((key: string, change: (current: Prefill) => Prefill): void => {
    const current = prefillRef.current;
    if (current.key !== key) return;
    const next = change(current);
    prefillRef.current = next;
    setPrefillState(next);
  }, []);
  const links = prefill.links;
  const linksHeadingRef = useRef<HTMLHeadingElement>(null);
  /** The lookup of the started record, settled whether it answered or failed; saving waits for it. */
  const lookupRef = useRef<{ key: string; settled: Promise<void> } | null>(null);
  const linkKind = link?.kind;
  const linkId = link?.id;
  // The record the note names, and its Organization. One the reader may not see is not answered,
  // and is not named; a failed lookup leaves the record's link as it is.
  useEffect(() => {
    if (!linkKind || !linkId) return undefined;
    const started: TaskLinkTarget = { kind: linkKind, id: linkId };
    const key = keyOf(started);
    let live = true;
    const settled = tasksApi
      .lookupRecord(linkKind, linkId)
      .then((record) => {
        if (!live || !record) return;
        updatePrefill(key, (current) => {
          // The record was removed before the lookup answered: its Organization is not added either.
          if (!current.links.some((item) => sameTarget(item.target, started))) return current;
          const named = current.links.map((item) =>
            sameTarget(item.target, started) ? { ...item, label: record.label, personal: record.personal === true } : item,
          );
          const organization = record.organization;
          const target: TaskLinkTarget = { kind: 'organization', id: organization?.id ?? '' };
          if (!organization || named.some((item) => sameTarget(item.target, target))) return { ...current, links: named };
          return {
            ...current,
            links: [...named, { target, label: organization.label, personal: organization.personal }],
            // It arrives after the form is shown: said in the links' status region.
            notice: { said: 'added', target, label: organization.label },
          };
        });
      })
      .catch(() => undefined);
    lookupRef.current = { key, settled };
    return (): void => {
      live = false;
      if (lookupRef.current?.settled === settled) lookupRef.current = null;
    };
  }, [linkKind, linkId, updatePrefill]);

  // The record a `?context=` places the Task in, named to who may see it.
  const [recordLabel, setRecordLabel] = useState<string | null>(null);
  const contextType = context?.contextType;
  const contextId = context?.contextId;
  useEffect(() => {
    setRecordLabel(null);
    if (!contextType || !contextId) return undefined;
    let live = true;
    tasksApi
      .lookupContextFilters({ contextType, contextId })
      .then((found) => {
        if (live) setRecordLabel(found[0]?.label ?? null);
      })
      .catch(() => undefined);
    return (): void => {
      live = false;
    };
  }, [contextType, contextId]);

  const removeLink = (removed: PrefilledLink): void => {
    updatePrefill(linkKey, (current) => ({
      ...current,
      links: current.links.filter((item) => !sameTarget(item.target, removed.target)),
      // Named, so that a second removal is a new sentence and is announced too.
      notice: { said: 'removed', target: removed.target, label: removed.label },
    }));
    // The removed row's button goes with it: focus rests on the section's heading.
    linksHeadingRef.current?.focus();
  };
  const notice = prefill.notice;
  const linkNotice =
    notice === null
      ? ''
      : notice.said === 'added'
        ? t('create.link.organizationAdded', { record: notice.label ?? '' })
        : notice.label
          ? t('create.link.removed.named', { record: notice.label })
          : t(`create.link.${notice.target.kind}.removed`);

  const submit = async (event: Pick<FormEvent, 'preventDefault'>, asDraft = false): Promise<void> => {
    event.preventDefault();
    if (sending.current) return;
    if (title.trim() === '') {
      setMissingTitle(true);
      invalid.refuse();
      return;
    }
    sending.current = true;
    setPending(asDraft ? 'draft' : 'create');
    setError(null);
    // Saved before the started record's lookup answered: wait for it, so that the Organization the
    // form is about to show is saved too. A failed or empty lookup settles at once.
    const lookup = lookupRef.current;
    if (lookup && lookup.key === linkKey) await waitAtMost(lookup.settled, LOOKUP_WAIT_MS);
    const { key: startedKey, links: chosen } = prefillRef.current;
    /** Still linked to the record it was started from: the way back leads there. */
    const keepsStartedRecord = startedKey !== '' && chosen.some((item) => keyOf(item.target) === startedKey);
    const due = dueOf(fields);
    const body: CreateTaskBody = {
      title: title.trim(),
      ...(fields.description.trim() ? { description: fields.description } : {}),
      ...(due.dueAt ? { dueAt: due.dueAt } : due.dueOn ? { dueOn: due.dueOn } : {}),
      ...(fields.startOn ? { startOn: fields.startOn } : {}),
      ...(fields.priorityCode ? { priorityCode: fields.priorityCode } : {}),
      ...(fields.tagIds.length > 0 ? { tagIds: fields.tagIds } : {}),
      ...(assignees.length > 0 ? { assigneeIds: assignees.map((chosen) => chosen.id) } : {}),
      ...(Object.keys(customFieldValues).length > 0 ? { customFieldValues } : {}),
      ...(parentTaskId ? { parentTaskId } : {}),
      ...(chosen.length > 0 ? { links: chosen.map((item) => item.target) } : {}),
      ...(context ? { context } : {}),
      ...(isPrivate ? { private: true } : {}),
      ...(asDraft ? { draft: true } : {}),
    };
    try {
      const created = await tasksApi.createTask(body);
      // Added from a record (its Tasks panel, or a record it is placed in): back to that record,
      // where the new Task is listed — the representative was working there. A draft is still
      // to be finished, so it opens.
      // `replace`: Back from the record does not reopen this form, which would invite a second
      // Task. The record's Tasks panel says which Task was created (`TASK_CREATED_STATE`).
      if (returnTo && (keepsStartedRecord || context) && !asDraft) {
        void navigate(returnTo, { replace: true, state: { [TASK_CREATED_STATE]: created.number } });
        return;
      }
      // The new Task's Back still leads to the screen this form was opened from.
      const target = `/tasks/${created.id}`;
      void navigate(returnTo ? withReturnTo(target, returnTo) : target);
    } catch (failure) {
      setError(errorMessage(failure, t('create.error.generic')));
      setPending(null);
      sending.current = false;
    }
  };

  return (
    <>
      <PageHeader
        title={t('create.title')}
        // Opened from a record, the form says which record instead (`create.link.*`, `create.context`).
        description={link || context ? undefined : t('create.description')}
        back={returnTo ? { label: tCore('common.action.back'), to: returnTo } : { label: t('create.back'), to: '/tasks' }}
      />
      <Card className="max-w-3xl">
        <CardContent>
          <form ref={invalid.containerRef} className="space-y-5" noValidate onSubmit={(event): void => void submit(event)}>
            {/* Only the parent the address still names: it is the one the Task is saved under. */}
            {parent && parent.id.toLowerCase() === parentTaskId?.toLowerCase() ? (
              <p className="flex items-center gap-2 text-sm">
                <CornerLeftUp aria-hidden="true" className="size-4 text-muted-foreground" />
                {t('create.parent', { number: parent.number, title: parent.title })}
              </p>
            ) : null}
            {link ? (
              <section aria-labelledby={ids.links} className="space-y-2 text-sm">
                <h2 ref={linksHeadingRef} id={ids.links} tabIndex={-1} className="font-medium">
                  {t('detail.links')}
                </h2>
                {links.length > 0 ? (
                  <ul className="divide-y">
                    {links.map((item) => (
                      <li
                        key={`${item.target.kind}:${item.target.id}`}
                        className="flex items-center justify-between gap-3 py-1"
                      >
                        <span className="flex min-w-0 items-start gap-2">
                          <Link2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                          <span className="min-w-0 [overflow-wrap:anywhere]">
                            <span>
                              {item.label
                                ? t(`create.link.${item.target.kind}.named`, { record: item.label })
                                : t(`create.link.${item.target.kind}`)}
                            </span>
                            {item.personal ? (
                              <span className="block text-xs text-muted-foreground">{t('links.personal')}</span>
                            ) : null}
                          </span>
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="min-h-11 shrink-0 px-2 sm:min-h-8"
                          disabled={busy}
                          aria-label={
                            item.label
                              ? t('links.remove', { label: item.label })
                              : t(`create.link.${item.target.kind}.remove`)
                          }
                          onClick={(): void => removeLink(item)}
                        >
                          <X aria-hidden="true" />
                          {t('create.link.remove')}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">{t('links.empty')}</p>
                )}
                <p role="status" className="sr-only">
                  {linkNotice}
                </p>
              </section>
            ) : null}
            {context ? (
              <p className="text-sm">
                {recordLabel && !link ? t('create.context.named', { record: recordLabel }) : t('create.context')}
              </p>
            ) : null}
            {/* Issue #1564 (WORK-16): required is the kit FormField's asterisk and aria-required, not a prose note. */}
            <FormField label={t('field.title')} error={missingTitle ? t('create.error.title') : undefined} required>
              <Input
                id={ids.title}
                value={title}
                maxLength={TASK_TITLE_MAX}
                required
                onChange={(event): void => {
                  setTitle(event.target.value);
                  setMissingTitle(false);
                }}
              />
            </FormField>

            <TaskFieldInputs
              values={fields}
              onChange={(patch): void => setFields((previous) => ({ ...previous, ...patch }))}
              taskId={null}
              disabled={busy}
            />

            {/* A Task started inside a record is never private (FR-038): no switch there. It comes
                before the assignees, because turning it on narrows who they can be (issue #512). */}
            {context ? null : (
              <div className="space-y-1">
                {/* Issue #1607 — the kit `Switch`, named by the label beside it. */}
                <div className="flex min-h-11 items-center gap-2 sm:min-h-9">
                  <Switch
                    id={ids.private}
                    checked={isPrivate}
                    aria-describedby={`${ids.private}-hint ${ids.private}-removed`}
                    onCheckedChange={(on): void => {
                      setPrivate(on);
                      if (!on) {
                        setRemovedByPrivate('');
                        return;
                      }
                      // A private Task is its caller's alone: everyone else leaves the assignees — said aloud.
                      const removed = assignees.filter((person) => person.id !== me?.id);
                      setAssignees(assignees.filter((person) => person.id === me?.id));
                      setRemovedByPrivate(
                        removed.length > 0
                          ? t('create.privateRemoved', { names: removed.map((person) => person.name).join(', ') })
                          : '',
                      );
                    }}
                  />
                  <Label htmlFor={ids.private}>{t('create.private')}</Label>
                </div>
                <p id={`${ids.private}-hint`} className="text-xs text-muted-foreground">
                  {t('create.privateHint')}
                </p>
                {/* Mounted before it has text, so the removal is announced (WCAG 4.1.3). */}
                <p id={`${ids.private}-removed`} role="status" className="text-xs text-muted-foreground">
                  {removedByPrivate}
                </p>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={isPrivate ? undefined : ids.assignee}>{t('field.assignee')}</Label>
                {isPrivate ? (
                  <p className="text-sm">
                    {assignees.length > 0 ? `${assignees.map((chosen) => chosen.name).join(', ')} · ` : null}
                    <span className="text-muted-foreground">{t('create.privateAssignee')}</span>
                  </p>
                ) : (
                  <AssigneePicker
                    id={ids.assignee}
                    value={assignees}
                    onChange={setAssignees}
                    {...(context ? { contextType: context.contextType, contextId: context.contextId } : {})}
                  />
                )}
                {me && !assignees.some((chosen) => chosen.id === me.id) ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11 px-2 sm:min-h-8"
                    onClick={(): void => setAssignees([...assignees, me])}
                  >
                    <UserCheck aria-hidden="true" />
                    {t('detail.assignToMe')}
                  </Button>
                ) : null}
              </div>
            </div>

            {/* The `task` custom fields, sent with the Task (R-8); their definitions are `custom_fields:read`'s. */}
            {hasPermission('custom_fields:read') ? (
              <CustomFieldValuesPanel
                entityType="task"
                values={EMPTY_VALUES}
                onChange={setCustomFieldValues}
                language={language}
              />
            ) : null}

            <p id={ids.draftHint} className="text-xs text-muted-foreground">
              {t('create.draftHint')}
            </p>

            {/* Issue #1449 (DS-19) — the form's actions in the kit's sticky bar: Save draft, then
                Create last, with a refused create said beside them. */}
            <StickyFormActions
              desktop="sticky"
              error={error}
              secondary={
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 sm:min-h-9"
                  disabled={busy}
                  aria-busy={pending === 'draft'}
                  aria-describedby={ids.draftHint}
                  onClick={(event): void => void submit(event, true)}
                >
                  {t('create.saveDraft')}
                </Button>
              }
              primary={
                <Button type="submit" className="min-h-11 sm:min-h-9" disabled={busy} aria-busy={pending === 'create'}>
                  {pending === 'create' ? t('create.submitting') : t('create.submit')}
                </Button>
              }
            />
          </form>
        </CardContent>
      </Card>
    </>
  );
}

const EMPTY_VALUES: Record<string, unknown> = {};

/** The default export the route declaration's dynamic-import factory resolves. */
export default TaskCreate;
