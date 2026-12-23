import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import type { ProjectDetail, ProjectLossReason, ProjectWinReason } from '@endora-commerce/contracts';
import { ApiError } from '@endora-commerce/admin-kit/lib';
import { Alert, AlertDescription, Button, Checkbox, Label, Textarea } from '@endora-commerce/admin-kit/ui';
import { ModalDialog } from '@endora-commerce/admin-kit/components';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';
import { projectsApi } from '../api.js';
import { errorMessage } from '../lib/labels.js';

export type CloseOutcome = 'completed' | 'lost';

export interface CloseProjectDialogProps {
  project: ProjectDetail;
  /** How the Project is closed. Default `lost`. */
  outcome?: CloseOutcome;
  onClose: () => void;
  /** The Project was closed: the server's answer. */
  onClosed: (project: ProjectDetail) => void;
  /**
   * Read the Project again, after a refusal that says it has changed. `false`
   * when that read failed, which the window says; `void` is taken as read.
   */
  reload: () => Promise<boolean | void>;
  /** The control focus returns to when the window closes — the button that opened it. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /**
   * Where focus goes when the button that opened the window is gone — the
   * Project was closed meanwhile, and the bar offers *Reopen* instead.
   */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  /**
   * The reminder's link was followed: the window closes, and the caller takes
   * the operator to the Project's Organizations. Without it the link only closes.
   */
  onShowOrganizations?: () => void;
}

type Reason = ProjectLossReason | ProjectWinReason;

/** A list as the window reads it: not yet, read, or not readable. */
type Loaded<T> = { readonly state: 'loading' } | { readonly state: 'ready'; readonly rows: readonly T[] } | { readonly state: 'failed' };

/** The refusal of a completion naming no win reason while one is active — one added since the window read the list. */
function isWinReasonRequired(failure: unknown): boolean {
  return failure instanceof ApiError && failure.status === 422 && failure.envelope.error.code === 'PROJECT_WIN_REASON_REQUIRED';
}

/** The refusal of a reason archived since the window read the list. */
function isReasonInvalid(failure: unknown): boolean {
  return (
    failure instanceof ApiError &&
    failure.status === 422 &&
    ['PROJECT_LOSS_REASON_INVALID', 'PROJECT_WIN_REASON_INVALID'].includes(failure.envelope.error.code)
  );
}

/**
 * Closing a Project (`specs/163-projects-and-tasks/`, User Story 1, FR-005;
 * `specs/223-project-value-and-parties/` FR-037, FR-038, FR-043,
 * `contracts/admin-surfaces.md` §5). One window for both outcomes.
 *
 * - **Lost**: the active loss reasons as a group of checkboxes, at least one;
 *   the comment stays optional. The Project stays in its Stage, recorded as
 *   the one it was lost in.
 * - **Completed**: the active win reasons, at least one while any is active.
 *   The Stage bar opens the window only when there is something to ask or
 *   say; otherwise it completes as before.
 * - **Reminder**, while an Organization role is active: the Project's
 *   Organizations with their roles, *No role* where one is missing, *No
 *   organization* where there is none, and a link to the section. Text, never
 *   an error, and it never disables the button. No notification is sent.
 *
 * The draft keeps the `version` the window was opened from. A refusal saying
 * the Project changed reads it again and says so before the next close is
 * held to the version read — never silently; a re-read that fails is said as
 * such, and a Project somebody else closed meanwhile is said and the confirm
 * is no longer offered. A reason archived meanwhile is read again: it is taken
 * out of the draft and named, and every other choice stays. A win reason added
 * meanwhile (`PROJECT_WIN_REASON_REQUIRED`) is read again, shown and focused.
 *
 * A lost close needs the list read and a choice in it: while it loads the
 * confirm waits, after a failure the window offers *Try again*, and with no
 * active loss reason at all it says so. A completion whose list failed may
 * still be sent — the server says whether a win reason is required.
 *
 * Focus starts at the top of the window — its opening sentence — so a phone
 * opens on the text, not scrolled to Comment; when the list arrives the first
 * reason takes it, unless the operator has moved it meanwhile. It returns to
 * the button that opened the window (`returnFocusRef`), or, when that button is
 * gone, to `fallbackFocusRef`.
 *
 * After every refused or failed close the focus is put on the message in the
 * window, once it is rendered — the confirm was disabled while the close ran,
 * so a browser had moved it to the page behind. A missing or newly required
 * reason sends it to the first reason instead. A Project closed or merged
 * meanwhile shows only its explanation, which takes the focus. A *Try again*
 * that fails keeps the focus on the renewed *Try again*. The reminder's link
 * closes the window only on a plain click: one that opens another tab (Ctrl,
 * Cmd, Shift, a middle click) leaves it and its draft as they are.
 */
export function CloseProjectDialog(props: CloseProjectDialogProps): ReactNode {
  const { project, onClose, onClosed, reload, returnFocusRef, fallbackFocusRef, onShowOrganizations } = props;
  const outcome: CloseOutcome = props.outcome ?? 'lost';
  const lost = outcome === 'lost';
  const t = useTranslation('projects');
  const tCore = useTranslation('core');
  const groupId = useId();
  const commentId = useId();
  const firstReason = useRef<HTMLInputElement>(null);
  const intro = useRef<HTMLParagraphElement>(null);
  const message = useRef<HTMLDivElement>(null);
  const explanation = useRef<HTMLDivElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  // Bumped after a failed close: the message takes the focus once it is rendered.
  const [focusMessage, setFocusMessage] = useState(0);
  // Bumped after a Try again that failed: the renewed Try again takes the focus.
  const [focusRetry, setFocusRetry] = useState(0);
  // The opener, or the fallback when the opener is gone (read when the window closes).
  const finalFocusRef = useMemo<RefObject<HTMLElement | null> | undefined>(() => {
    if (!returnFocusRef && !fallbackFocusRef) return undefined;
    return {
      get current(): HTMLElement | null {
        const opener = returnFocusRef?.current ?? null;
        return opener?.isConnected ? opener : (fallbackFocusRef?.current ?? opener);
      },
    };
  }, [returnFocusRef, fallbackFocusRef]);
  const [reasons, setReasons] = useState<Loaded<Reason>>({ state: 'loading' });
  // Bumped whenever the first reason should take the focus once it is rendered.
  const [focusFirst, setFocusFirst] = useState(0);
  // A win reason added since the list was read: the group's own error says why.
  const [requiredNow, setRequiredNow] = useState(false);
  const [rolesActive, setRolesActive] = useState<boolean | 'failed' | null>(null);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [comment, setComment] = useState('');
  const [missingReason, setMissingReason] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  // The version the window was opened from; moved only once a conflict was said (below).
  const [version, setVersion] = useState(project.version);
  const [conflict, setConflict] = useState(false);

  const readReasons = useCallback(
    (): Promise<readonly Reason[]> =>
      lost ? projectsApi.listLossReasons({ active: true }) : projectsApi.listWinReasons({ active: true }),
    [lost],
  );

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return (): void => {
      alive.current = false;
    };
  }, []);

  /**
   * Read the list; the first reason takes the focus if it is still at the top of the window,
   * or always after *Try again* — whose failure gives the focus to the renewed *Try again*.
   */
  const loadReasons = useCallback(
    (retried = false): void => {
      setReasons({ state: 'loading' });
      readReasons().then(
        (rows) => {
          if (!alive.current) return;
          setReasons({ state: 'ready', rows });
          if (retried || document.activeElement === intro.current || !document.activeElement || document.activeElement === document.body) {
            setFocusFirst((count) => count + 1);
          }
        },
        () => {
          if (!alive.current) return;
          setReasons({ state: 'failed' });
          if (retried) setFocusRetry((count) => count + 1);
        },
      );
    },
    [readReasons],
  );

  useEffect(() => {
    loadReasons(false);
    projectsApi.listOrganizationRoles({ active: true }).then(
      (roles) => alive.current && setRolesActive(roles.length > 0),
      () => alive.current && setRolesActive('failed'),
    );
  }, [loadReasons]);

  // After the render that drew the group (and its error), so the error is there when focus lands.
  useEffect(() => {
    if (focusFirst > 0) firstReason.current?.focus();
  }, [focusFirst]);

  useEffect(() => {
    if (focusRetry > 0) retry.current?.focus();
  }, [focusRetry]);

  // Somebody else's change was read again after the window said so: the next close is held to it.
  useEffect(() => {
    if (conflict && project.version !== version) {
      setVersion(project.version);
      setConflict(false);
    }
  }, [conflict, project.version, version]);

  const rows = reasons.state === 'ready' ? reasons.rows : [];
  const required = lost || rows.length > 0;
  // Somebody else closed the Project meanwhile (read again after a refusal): nothing left to confirm.
  const closedElsewhere = project.state !== 'open';
  // Somebody else merged it into another Project meanwhile: as read-only as a closed one.
  const mergedElsewhere = !closedElsewhere && project.mergedIntoProjectId != null;
  const ended = closedElsewhere || mergedElsewhere;
  // A lost close is sent only from a list read, with a reason in it to choose.
  const cannotSend = ended || (lost && (reasons.state !== 'ready' || rows.length === 0));

  // After the render that drew the message: a failed close's, or the explanation of an ended Project.
  useEffect(() => {
    if (focusMessage > 0) (explanation.current ?? message.current)?.focus();
  }, [focusMessage]);
  useEffect(() => {
    if (ended) explanation.current?.focus();
  }, [ended]);

  const toggle = (id: string, on: boolean): void => {
    setChosen((previous) => (on ? [...previous, id] : previous.filter((other) => other !== id)));
    setMissingReason(false);
    setRequiredNow(false);
  };

  /** The reasons read again after a refusal: an archived one leaves the draft, named; the rest stay. */
  const reread = async (): Promise<void> => {
    let fresh: readonly Reason[];
    try {
      fresh = await readReasons();
    } catch {
      return;
    }
    if (!alive.current) return;
    const offered = new Set(fresh.map((reason) => reason.id));
    const gone = rows.filter((reason) => chosen.includes(reason.id) && !offered.has(reason.id));
    setReasons({ state: 'ready', rows: fresh });
    setChosen((previous) => previous.filter((id) => offered.has(id)));
    if (gone.length > 0) setNotice(t('close.reasonArchived', { names: gone.map((reason) => reason.label).join(', ') }));
  };

  /** The win reasons read again after `PROJECT_WIN_REASON_REQUIRED`: the group is shown, said and focused. */
  const requireWinReason = async (): Promise<void> => {
    let fresh: readonly Reason[];
    try {
      fresh = await readReasons();
    } catch {
      if (alive.current) setReasons({ state: 'failed' });
      return;
    }
    if (!alive.current) return;
    setReasons({ state: 'ready', rows: fresh });
    if (fresh.length === 0) return;
    setError(null);
    setRequiredNow(true);
    setFocusFirst((count) => count + 1);
  };

  const submit = async (): Promise<void> => {
    if (cannotSend) return;
    if (required && reasons.state === 'ready' && chosen.length === 0) {
      setMissingReason(true);
      // Focus moves once the error is rendered (the effect above), so it is announced with it.
      setFocusFirst((count) => count + 1);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice('');
    // In list order, as the server stores them.
    const ids = rows.filter((reason) => chosen.includes(reason.id)).map((reason) => reason.id);
    try {
      const closed = await projectsApi.close(
        project.id,
        lost
          ? {
              outcome: 'lost',
              ...(ids.length > 0 ? { lossReasonIds: ids } : {}),
              ...(comment.trim() ? { comment: comment.trim() } : {}),
              version,
            }
          : { outcome: 'completed', ...(ids.length > 0 ? { winReasonIds: ids } : {}), version },
      );
      onClosed(closed);
    } catch (failure) {
      if (!alive.current) return;
      setBusy(false);
      // The confirm was disabled while the close ran: the focus goes to what the window says now.
      setFocusMessage((count) => count + 1);
      if (failure instanceof ApiError && failure.status === 409 && failure.envelope.error.code === 'PROJECT_CHANGED') {
        setConflict(true);
        setError(t('close.changed'));
        const read = await reload();
        if (read === false && alive.current) {
          setConflict(false);
          setError(t('close.changedReadFailed'));
        }
        return;
      }
      setError(errorMessage(failure, t('stageBar.error')));
      if (isReasonInvalid(failure)) void reread();
      if (!lost && isWinReasonRequired(failure)) void requireWinReason();
      if (failure instanceof ApiError && failure.status === 409) void reload();
    }
  };

  const stageName = project.currentStage?.name ?? '';
  const legendKey = lost ? 'close.reasons' : 'close.winReasons';
  const errorId = `${groupId}-error`;
  const hintId = `${groupId}-hint`;
  const groupError = requiredNow ? t('close.winReasonNowRequired') : missingReason ? t(lost ? 'close.reasonRequired' : 'close.winReasonRequired') : null;
  const showReminder = rolesActive === true || rolesActive === 'failed';

  /** Only a plain click closes the window; one that opens another tab leaves it and its draft. */
  const followReminder = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    (onShowOrganizations ?? onClose)();
  };

  return (
    <ModalDialog
      title={t(lost ? 'close.title' : 'close.titleCompleted')}
      busy={busy}
      onClose={onClose}
      initialFocusRef={intro}
      {...(finalFocusRef ? { finalFocusRef } : {})}
      footer={
        <>
          <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={busy} onClick={onClose}>
            {tCore('common.action.cancel')}
          </Button>
          {ended ? null : (
            <Button
              variant={lost ? 'destructive' : 'default'}
              className="min-h-11 sm:min-h-9"
              disabled={busy || cannotSend}
              aria-busy={busy}
              onClick={(): void => void submit()}
            >
              {t(lost ? 'close.confirm' : 'close.confirmCompleted')}
            </Button>
          )}
        </>
      }
    >
      <div className="min-w-0 space-y-4">
        {/* The window's top: focused on open, so a phone shows the text first. */}
        <p ref={intro} tabIndex={-1} className="text-sm outline-none [overflow-wrap:anywhere]">
          {t(lost ? 'close.body' : 'close.bodyCompleted', { stage: stageName })}
        </p>

        {ended ? (
          <Alert ref={explanation} tabIndex={-1} className="outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <AlertDescription className="[overflow-wrap:anywhere]">
              {t(closedElsewhere ? 'close.closedElsewhere' : 'close.mergedElsewhere')}
            </AlertDescription>
          </Alert>
        ) : reasons.state === 'failed' ? (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{t(lost ? 'close.reasonsError' : 'close.winReasonsError')}</p>
            <Button
              ref={retry}
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-8"
              disabled={busy}
              onClick={(): void => loadReasons(true)}
            >
              {t('close.retryReasons')}
            </Button>
          </div>
        ) : reasons.state === 'loading' ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t('close.reasonsLoading')}
          </p>
        ) : rows.length === 0 && lost ? (
          <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
            {t('close.noLossReasons')}
          </p>
        ) : rows.length > 0 ? (
          <fieldset
            className="min-w-0 space-y-1"
            aria-describedby={[required ? hintId : null, groupError ? errorId : null].filter(Boolean).join(' ') || undefined}
            aria-invalid={groupError ? true : undefined}
          >
            <legend className="text-sm font-medium">
              {t(legendKey)}
              {required ? (
                <span aria-hidden="true" className="text-destructive">
                  {' *'}
                </span>
              ) : null}
            </legend>
            {required ? (
              <p id={hintId} className="text-xs text-muted-foreground">
                {t('close.reasonsRequiredHint')}
              </p>
            ) : null}
            <ul className="max-h-72 space-y-0.5 overflow-y-auto">
              {rows.map((reason, index) => {
                const id = `${groupId}-${reason.id}`;
                return (
                  <li key={reason.id}>
                    <label htmlFor={id} className="flex min-h-11 min-w-0 items-center gap-2 text-sm sm:min-h-9">
                      <Checkbox
                        id={id}
                        ref={index === 0 ? firstReason : undefined}
                        checked={chosen.includes(reason.id)}
                        disabled={busy}
                        aria-invalid={index === 0 && groupError ? true : undefined}
                        aria-describedby={index === 0 && groupError ? errorId : undefined}
                        onChange={(event): void => toggle(reason.id, event.target.checked)}
                      />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{reason.label}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {groupError ? (
              <p id={errorId} className="text-xs text-destructive">
                {groupError}
              </p>
            ) : null}
          </fieldset>
        ) : null}

        {lost ? (
          <div className="space-y-1">
            <Label htmlFor={commentId}>{t('close.comment')}</Label>
            <Textarea
              id={commentId}
              rows={3}
              value={comment}
              maxLength={2000}
              aria-describedby={`${commentId}-hint`}
              onChange={(event): void => setComment(event.target.value)}
            />
            <p id={`${commentId}-hint`} className="text-xs text-muted-foreground">
              {t('close.commentHint')}
            </p>
          </div>
        ) : null}

        {showReminder ? (
          <section aria-labelledby={`${groupId}-reminder`} className="min-w-0 space-y-1 rounded-md border p-3 text-sm">
            <h3 id={`${groupId}-reminder`} className="font-medium">
              {t('close.reminder.title')}
            </h3>
            <p className="text-muted-foreground">{t('close.reminder.body')}</p>
            {project.organizations.length === 0 ? (
              <p>{t('close.reminder.none')}</p>
            ) : (
              <ul className="space-y-0.5">
                {project.organizations.map((organization) => (
                  <li key={organization.id} className="flex min-w-0 flex-wrap gap-x-2">
                    <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{organization.name}</span>
                    <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                      {organization.role ? organization.role.name : t('organizations.noRole')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link
              to={`/projects/${project.id}?tab=overview#project-organizations-${project.id}`}
              className="inline-flex min-h-11 items-center underline underline-offset-4 sm:min-h-9"
              onClick={followReminder}
            >
              {t('close.reminder.link')}
            </Link>
          </section>
        ) : null}

        {/* Mounted before it has text, so a reason taken out of the draft is announced (WCAG 4.1.3). */}
        <p role="status" className="text-sm [overflow-wrap:anywhere]">
          {notice}
        </p>

        {/* An ended Project shows only its explanation, not the refusal that revealed it. */}
        {error && !ended ? (
          <Alert ref={message} variant="destructive" tabIndex={-1} className="outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <AlertDescription className="[overflow-wrap:anywhere]">{error}</AlertDescription>
          </Alert>
        ) : null}
      </div>
    </ModalDialog>
  );
}
