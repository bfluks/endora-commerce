import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CircleCheck, CircleX, RotateCcw } from 'lucide-react';
import type { ProjectDetail, ProjectStage, ProjectStageGateOpenTasksDetails } from '@endora-commerce/contracts';
import { ApiError, cn, formatDate } from '@endora-commerce/admin-kit/lib';
import { Alert, AlertDescription, Button } from '@endora-commerce/admin-kit/ui';
import { useAppLanguage, useTranslation } from '@endora-commerce/admin-kit/i18n';
import { projectsApi } from '../api.js';
import { calendarDateLabel, errorMessage } from '../lib/labels.js';
import { CloseProjectDialog, type CloseOutcome } from './CloseProjectDialog.js';
import { StageDot } from './StageDot.js';

type OpenTask = NonNullable<ProjectStageGateOpenTasksDetails['openTasks']>[number];

/** The details of a closed completion gate's refusal, or `undefined` for any other failure. */
function gateDetailsOf(failure: unknown): { openTaskCount?: unknown; openTasks?: unknown } | undefined {
  if (!(failure instanceof ApiError) || failure.envelope.error.code !== 'PROJECT_STAGE_GATE_OPEN_TASKS') return undefined;
  return (failure.envelope.error as { details?: { openTaskCount?: unknown; openTasks?: unknown } }).details;
}

/**
 * How many Tasks a closed completion gate counts in its refusal — named or not:
 * the Tasks are named only to a caller who may read Tasks (T144 F2).
 */
function openTaskCountOf(failure: unknown): number {
  const count = gateDetailsOf(failure)?.openTaskCount;
  return typeof count === 'number' && Number.isInteger(count) && count > 0 ? count : 0;
}

/** The open Tasks a closed completion gate names in its refusal, or none. */
function openTasksOf(failure: unknown): OpenTask[] {
  const listed = gateDetailsOf(failure)?.openTasks;
  return Array.isArray(listed)
    ? listed.filter(
        (task): task is OpenTask =>
          typeof task === 'object' &&
          task !== null &&
          typeof (task as OpenTask).id === 'string' &&
          typeof (task as OpenTask).number === 'string' &&
          typeof (task as OpenTask).title === 'string',
      )
    : [];
}

export interface StageBarProps {
  project: ProjectDetail;
  /** Put the server's newer answer on screen. */
  onChange: (project: ProjectDetail) => void;
  /** Read the Project again, after a refusal that says it has changed; `false` when that read failed. */
  reload: () => Promise<boolean | void>;
}

/** How long the Organizations section is waited for after the reminder's link — a tab may still be loading. */
const REVEAL_WAIT_MS = 3000;
const REVEAL_STEP_MS = 25;

/**
 * Where a Project is among its Stages, and what it may do next
 * (`specs/163-projects-and-tasks/`, User Story 1; `contracts/admin-surfaces.md` §2).
 *
 * Every Stage is drawn in order, the current one marked — `aria-current="step"`
 * and the word, not the colour alone — with its deadline, and "overdue" in
 * words when it has passed. **Only what can happen next is offered**: a button
 * per move the Project's workflow permits out of its current Stage, "Close as
 * completed" where that Stage permits completion — through the closing window
 * when there are win reasons to choose or Organization roles to be reminded
 * of — "Close as lost" through the window, which requires a reason, and
 * "Reopen" on a closed Project.
 *
 * Every write names the `version` the screen read; a 409 is shown in the
 * server's own words — a guard's reason included — and the Project is read
 * again, so what is on screen is what is true. A closed completion gate's
 * refusal (`PROJECT_STAGE_GATE_OPEN_TASKS`) also lists the open Tasks it
 * names, each linked to its screen — or, to somebody who may not read Tasks,
 * says how many there are. Without `canWrite` the bar is a picture.
 */
export function StageBar(props: StageBarProps): ReactNode {
  const { project, onChange, reload } = props;
  const t = useTranslation('projects');
  const { language } = useAppLanguage();
  const headingId = useId();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openTasks, setOpenTasks] = useState<OpenTask[]>([]);
  const [openTaskCount, setOpenTaskCount] = useState(0);
  const [notice, setNotice] = useState('');
  // The closing window and the outcome it is for (`specs/223-project-value-and-parties/` FR-037, FR-038, FR-043).
  const [closing, setClosing] = useState<CloseOutcome | null>(null);
  // The buttons that open the window: focus goes back to them when it closes, even when the
  // one for completing was disabled during its reads and the browser moved focus to the body.
  const completeButton = useRef<HTMLButtonElement>(null);
  const loseButton = useRef<HTMLButtonElement>(null);
  // Where focus goes when the window closes and its opener is gone (the Project was closed meanwhile).
  const barHeading = useRef<HTMLHeadingElement>(null);
  // Bumped when the reminder's link was followed: the Organizations section is scrolled to and
  // its heading focused once it is on screen — at once on Overview, or after that tab has loaded.
  const [revealOrganizations, setRevealOrganizations] = useState(0);

  useEffect(() => {
    if (revealOrganizations === 0) return undefined;
    const id = `project-organizations-${project.id}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let waited = 0;
    const attempt = (): void => {
      const heading = document.getElementById(id);
      if (heading) {
        heading.scrollIntoView({ block: 'start' });
        heading.focus({ preventScroll: true });
        return;
      }
      waited += REVEAL_STEP_MS;
      if (waited <= REVEAL_WAIT_MS) timer = setTimeout(attempt, REVEAL_STEP_MS);
    };
    // Runs after the window's own clean-up has returned focus to its opener, so this wins.
    attempt();
    return (): void => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [revealOrganizations, project.id]);

  const canWrite = project.permissions.canWrite;
  const open = project.state === 'open';
  const currentId = project.currentStage?.id ?? null;
  const stages = [...project.stages].sort((a, b) => a.position - b.position);
  const current = stages.find((stage) => stage.id === currentId) ?? null;
  const targets: ProjectStage[] = open
    ? stages.filter((stage) => project.moves.some((move) => move.fromStageId === currentId && move.toStageId === stage.id))
    : [];

  /** Run one write; on a refusal show the server's sentence, and re-read on a 409. */
  const run = async (action: string, write: () => Promise<ProjectDetail>, done: (next: ProjectDetail) => string): Promise<void> => {
    setBusy(action);
    setError(null);
    setOpenTasks([]);
    setOpenTaskCount(0);
    setNotice('');
    try {
      const next = await write();
      onChange(next);
      setNotice(done(next));
    } catch (failure) {
      setError(errorMessage(failure, t('stageBar.error')));
      setOpenTasks(openTasksOf(failure));
      setOpenTaskCount(openTaskCountOf(failure));
      if (failure instanceof ApiError && failure.status === 409) void reload();
    } finally {
      setBusy(null);
    }
  };

  const moveTo = (stage: ProjectStage): Promise<void> =>
    run(
      stage.id,
      async () => (await projectsApi.move(project.id, stage.id, project.version)).project,
      () => t('stageBar.moved', { stage: stage.name }),
    );

  /**
   * Completing opens the window only when there is something to ask or say —
   * an active win reason, or an active Organization role for the reminder
   * (`contracts/admin-surfaces.md` §5); a list that cannot be read opens it
   * too, so it can say so. Otherwise the Project is completed as before.
   */
  const complete = async (): Promise<void> => {
    setBusy('complete');
    const [winReasons, organizationRoles] = await Promise.allSettled([
      projectsApi.listWinReasons({ active: true }),
      projectsApi.listOrganizationRoles({ active: true }),
    ]);
    setBusy(null);
    const nothingToAsk =
      winReasons.status === 'fulfilled' &&
      winReasons.value.length === 0 &&
      organizationRoles.status === 'fulfilled' &&
      organizationRoles.value.length === 0;
    if (!nothingToAsk) {
      setClosing('completed');
      return;
    }
    await run(
      'complete',
      () => projectsApi.close(project.id, { outcome: 'completed', version: project.version }),
      () => t('stageBar.closedNotice'),
    );
  };

  const reopen = (): Promise<void> =>
    run(
      'reopen',
      () => projectsApi.reopen(project.id, project.version),
      () => t('stageBar.reopened'),
    );

  const buttonClass = 'h-auto min-h-11 max-w-full whitespace-normal py-1.5 text-left [overflow-wrap:anywhere] sm:min-h-9';

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <h2 id={headingId} ref={barHeading} tabIndex={-1} className="text-base font-semibold outline-none">
        {t('stageBar.heading')}
      </h2>

      <ol className="flex flex-wrap gap-2">
        {stages.map((stage, index) => {
          const isCurrent = stage.id === currentId;
          return (
            <li
              key={stage.id}
              data-stage={stage.id}
              aria-current={isCurrent ? 'step' : undefined}
              className={cn(
                'flex min-h-11 max-w-full items-center gap-2 rounded-md border px-3 py-1.5 text-sm sm:min-h-9',
                isCurrent ? 'border-primary bg-primary/5 font-semibold' : 'text-muted-foreground',
              )}
            >
              <span aria-hidden="true" className="tabular-nums">
                {index + 1}.
              </span>
              <StageDot color={stage.color} />
              <span className="[overflow-wrap:anywhere]">{stage.name}</span>
              {isCurrent ? <span className="text-xs font-normal text-muted-foreground">({t('stageBar.current')})</span> : null}
            </li>
          );
        })}
      </ol>

      {open && project.currentStage?.deadlineOn ? (
        <p className={project.currentStage.overdue ? 'text-sm font-medium text-destructive' : 'text-sm text-muted-foreground'}>
          {t('stageBar.deadline', { date: calendarDateLabel(project.currentStage.deadlineOn, language) })}
          {project.stages.find((stage) => stage.id === project.currentStage?.id)?.deadlineManual
            ? ` (${t('stageBar.deadlineManualNote')})`
            : null}
          {project.currentStage.overdue ? ` · ${t('list.overdue')}` : null}
        </p>
      ) : null}

      {!open && project.closedAt ? (
        <div className="space-y-1 text-sm">
          <p>
            {t(project.state === 'completed' ? 'stageBar.closed.completed' : 'stageBar.closed.lost', {
              date: formatDate(project.closedAt, language),
              stage: current?.name ?? '',
            })}
          </p>
          {/* Every reason it was closed for, in list order (FR-039); the one reason of an older answer. */}
          {(project.lossReasons ?? (project.lossReason ? [project.lossReason] : [])).length > 0 ? (
            <p className="text-muted-foreground [overflow-wrap:anywhere]">
              {t('stageBar.lossReason', {
                reason: (project.lossReasons ?? [project.lossReason!]).map((reason) => reason.name).join(', '),
              })}
            </p>
          ) : null}
          {(project.winReasons ?? []).length > 0 ? (
            <p className="text-muted-foreground [overflow-wrap:anywhere]">
              {t('stageBar.winReason', { reason: project.winReasons!.map((reason) => reason.name).join(', ') })}
            </p>
          ) : null}
          {project.lossComment ? <p className="whitespace-pre-wrap text-muted-foreground">{project.lossComment}</p> : null}
        </div>
      ) : null}

      {!canWrite ? (
        <p className="text-sm text-muted-foreground">{t('stageBar.readOnly')}</p>
      ) : open ? (
        <div className="space-y-3">
          {targets.length > 0 ? (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                {t('stageBar.next')}
                <ArrowRight aria-hidden="true" className="size-3.5" />
              </p>
              <ul className="flex flex-wrap gap-2">
                {targets.map((stage) => (
                  <li key={stage.id} className="max-w-full">
                    <Button
                      type="button"
                      variant="outline"
                      className={buttonClass}
                      aria-label={t('stageBar.moveTo', { stage: stage.name })}
                      disabled={busy !== null}
                      aria-busy={busy === stage.id}
                      onClick={(): void => void moveTo(stage)}
                    >
                      <StageDot color={stage.color} />
                      <span>{stage.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('stageBar.none')}</p>
          )}
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {current?.completionPermitted ? (
              <Button
                ref={completeButton}
                type="button"
                className={buttonClass}
                disabled={busy !== null}
                aria-busy={busy === 'complete'}
                onClick={(): void => void complete()}
              >
                <CircleCheck aria-hidden="true" />
                {t('stageBar.complete')}
              </Button>
            ) : null}
            <Button
              ref={loseButton}
              type="button"
              variant="outline"
              className={`${buttonClass} text-destructive hover:text-destructive`}
              disabled={busy !== null}
              onClick={(): void => setClosing('lost')}
            >
              <CircleX aria-hidden="true" />
              {t('stageBar.lose')}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          className={buttonClass}
          disabled={busy !== null}
          aria-busy={busy === 'reopen'}
          onClick={(): void => void reopen()}
        >
          <RotateCcw aria-hidden="true" />
          {t('stageBar.reopen')}
        </Button>
      )}

      {error ? (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>{error}</p>
            {openTasks.length > 0 ? (
              <>
                <p>{t('stageBar.openTasks')}</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {openTasks.map((task) => (
                    <li key={task.id} className="[overflow-wrap:anywhere]">
                      <Link to={`/tasks/${task.id}`} className="underline underline-offset-4">
                        {task.number} {task.title}
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            ) : openTaskCount > 0 ? (
              <p>{t('stageBar.openTaskCount', { count: openTaskCount })}</p>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {/* Mounted before it has text, so the announcement is reliable (WCAG 4.1.3). */}
      <p role="status" className="sr-only">
        {notice}
      </p>

      {closing ? (
        <CloseProjectDialog
          project={project}
          outcome={closing}
          reload={reload}
          returnFocusRef={closing === 'completed' ? completeButton : loseButton}
          fallbackFocusRef={barHeading}
          onClose={(): void => setClosing(null)}
          onShowOrganizations={(): void => {
            setClosing(null);
            setRevealOrganizations((count) => count + 1);
          }}
          onClosed={(closed): void => {
            setClosing(null);
            onChange(closed);
            setNotice(t('stageBar.closedNotice'));
          }}
        />
      ) : null}
    </section>
  );
}
