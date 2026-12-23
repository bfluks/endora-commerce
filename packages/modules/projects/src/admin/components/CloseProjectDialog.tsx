import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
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
  /** Read the Project again, after a refusal that says it has changed. */
  reload: () => Promise<void>;
}

type Reason = ProjectLossReason | ProjectWinReason;

/** A list as the window reads it: not yet, read, or not readable. */
type Loaded<T> = { readonly state: 'loading' } | { readonly state: 'ready'; readonly rows: readonly T[] } | { readonly state: 'failed' };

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
 * held to the version read — never silently. A reason archived meanwhile is
 * read again: it is taken out of the draft and named, and every other choice
 * stays. A list that cannot be read is said, and the server decides.
 */
export function CloseProjectDialog(props: CloseProjectDialogProps): ReactNode {
  const { project, onClose, onClosed, reload } = props;
  const outcome: CloseOutcome = props.outcome ?? 'lost';
  const lost = outcome === 'lost';
  const t = useTranslation('projects');
  const tCore = useTranslation('core');
  const groupId = useId();
  const commentId = useId();
  const firstReason = useRef<HTMLInputElement>(null);
  const [reasons, setReasons] = useState<Loaded<Reason>>({ state: 'loading' });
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

  useEffect(() => {
    let alive = true;
    readReasons().then(
      (rows) => alive && setReasons({ state: 'ready', rows }),
      () => alive && setReasons({ state: 'failed' }),
    );
    projectsApi.listOrganizationRoles({ active: true }).then(
      (roles) => alive && setRolesActive(roles.length > 0),
      () => alive && setRolesActive('failed'),
    );
    return (): void => {
      alive = false;
    };
  }, [readReasons]);

  // Somebody else's change was read again after the window said so: the next close is held to it.
  useEffect(() => {
    if (conflict && project.version !== version) {
      setVersion(project.version);
      setConflict(false);
    }
  }, [conflict, project.version, version]);

  const rows = reasons.state === 'ready' ? reasons.rows : [];
  const required = lost || rows.length > 0;

  const toggle = (id: string, on: boolean): void => {
    setChosen((previous) => (on ? [...previous, id] : previous.filter((other) => other !== id)));
    setMissingReason(false);
  };

  /** The reasons read again after a refusal: an archived one leaves the draft, named; the rest stay. */
  const reread = async (): Promise<void> => {
    let fresh: readonly Reason[];
    try {
      fresh = await readReasons();
    } catch {
      return;
    }
    const offered = new Set(fresh.map((reason) => reason.id));
    const gone = rows.filter((reason) => chosen.includes(reason.id) && !offered.has(reason.id));
    setReasons({ state: 'ready', rows: fresh });
    setChosen((previous) => previous.filter((id) => offered.has(id)));
    if (gone.length > 0) setNotice(t('close.reasonArchived', { names: gone.map((reason) => reason.label).join(', ') }));
  };

  const submit = async (): Promise<void> => {
    if (required && reasons.state === 'ready' && chosen.length === 0) {
      setMissingReason(true);
      firstReason.current?.focus();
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
      setBusy(false);
      if (failure instanceof ApiError && failure.status === 409 && failure.envelope.error.code === 'PROJECT_CHANGED') {
        setConflict(true);
        setError(t('close.changed'));
        void reload();
        return;
      }
      setError(errorMessage(failure, t('stageBar.error')));
      if (isReasonInvalid(failure)) void reread();
      if (failure instanceof ApiError && failure.status === 409) void reload();
    }
  };

  const stageName = project.currentStage?.name ?? '';
  const legendKey = lost ? 'close.reasons' : 'close.winReasons';
  const errorId = `${groupId}-error`;
  const showReminder = rolesActive === true || rolesActive === 'failed';

  return (
    <ModalDialog
      title={t(lost ? 'close.title' : 'close.titleCompleted')}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={busy} onClick={onClose}>
            {tCore('common.action.cancel')}
          </Button>
          <Button
            variant={lost ? 'destructive' : 'default'}
            className="min-h-11 sm:min-h-9"
            disabled={busy}
            aria-busy={busy}
            onClick={(): void => void submit()}
          >
            {t(lost ? 'close.confirm' : 'close.confirmCompleted')}
          </Button>
        </>
      }
    >
      <div className="min-w-0 space-y-4">
        <p className="text-sm [overflow-wrap:anywhere]">{t(lost ? 'close.body' : 'close.bodyCompleted', { stage: stageName })}</p>

        {reasons.state === 'failed' ? (
          <p role="alert" className="text-sm text-destructive">
            {t(lost ? 'close.reasonsError' : 'close.winReasonsError')}
          </p>
        ) : reasons.state === 'loading' ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t('close.reasonsLoading')}
          </p>
        ) : rows.length > 0 ? (
          <fieldset
            className="min-w-0 space-y-1"
            aria-describedby={missingReason ? errorId : undefined}
            aria-invalid={missingReason || undefined}
          >
            <legend className="text-sm font-medium">
              {t(legendKey)}
              {required ? (
                <span aria-hidden="true" className="text-destructive">
                  {' *'}
                </span>
              ) : null}
            </legend>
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
                        onChange={(event): void => toggle(reason.id, event.target.checked)}
                      />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{reason.label}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {missingReason ? (
              <p id={errorId} className="text-xs text-destructive">
                {t(lost ? 'close.reasonRequired' : 'close.winReasonRequired')}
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
              onClick={onClose}
            >
              {t('close.reminder.link')}
            </Link>
          </section>
        ) : null}

        {/* Mounted before it has text, so a reason taken out of the draft is announced (WCAG 4.1.3). */}
        <p role="status" className="text-sm [overflow-wrap:anywhere]">
          {notice}
        </p>

        {error ? (
          <Alert variant="destructive">
            <AlertDescription className="[overflow-wrap:anywhere]">{error}</AlertDescription>
          </Alert>
        ) : null}
      </div>
    </ModalDialog>
  );
}
