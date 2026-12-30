import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Lock } from 'lucide-react';
import type { TaskCalendarItem } from '@endora-commerce/contracts';
import { cn } from '@endora-commerce/admin-kit/lib';
import { useAppLanguage, useTranslation } from '@endora-commerce/admin-kit/i18n';

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * A due time as the language writes it — "14:00", "2:00 PM". The server sends
 * it as `HH:mm` **in the Tasks time zone** (FR-036); it is only written here,
 * never moved into the browser's zone, which is why it is formatted in UTC.
 */
export function dueTimeLabel(dueTime: string, language: string): string {
  const [hours = 0, minutes = 0] = dueTime.split(':').map(Number);
  let formatter = timeFormatters.get(language);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
    timeFormatters.set(language, formatter);
  }
  return formatter.format(new Date(Date.UTC(2000, 0, 1, hours, minutes)));
}

export interface TaskCalendarEntryProps {
  task: TaskCalendarItem;
  href: string;
  /** `compact`: a cell of the month, two short lines; `full`: the week and the list of days. */
  variant: 'compact' | 'full';
}

/**
 * One task on the calendar (FR-037): its time, number, title and status, and
 * *Overdue*, *Draft* and *Private* **in words** — colour and icon only repeat
 * them. The whole entry is one link to the task, whose *Back* leads to the
 * same week or month. There is nothing else on it: no handle to drag, no date
 * to change (FR-040).
 */
export function TaskCalendarEntry({ task, href, variant }: TaskCalendarEntryProps): ReactNode {
  const t = useTranslation('tasks');
  const { language } = useAppLanguage();
  const compact = variant === 'compact';

  const time = task.dueTime ? (
    <time className="shrink-0 font-medium tabular-nums">{dueTimeLabel(task.dueTime, language)}</time>
  ) : null;

  const marks = (
    <>
      {task.overdue ? (
        <span className="inline-flex items-center gap-0.5 font-medium text-destructive">
          <AlertCircle aria-hidden="true" className="size-3 shrink-0" />
          {t('list.overdue')}
        </span>
      ) : null}
      {task.draft ? (
        <span className="rounded-sm border border-dashed border-border px-1 font-medium">{t('detail.draftBadge')}</span>
      ) : null}
      {task.private ? (
        <span className="inline-flex items-center gap-0.5 font-medium">
          <Lock aria-hidden="true" className="size-3 shrink-0" />
          {t('detail.privateBadge')}
        </span>
      ) : null}
    </>
  );

  const status = (
    <span className="inline-flex min-w-0 items-center gap-1">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: task.status.color }} />
      {task.status.name}
    </span>
  );

  return (
    <Link
      to={href}
      // The month cuts the title to a line: hovering gives it whole, as focus does and as the link's name does to a screen reader.
      title={compact ? task.title : undefined}
      className={cn(
        'group block rounded-md border border-border bg-card text-card-foreground hover:bg-accent hover:text-accent-foreground',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        task.overdue && 'border-l-4 border-l-destructive',
        task.draft && 'border-dashed',
        compact ? 'px-1.5 py-0.5 text-xs pointer-coarse:min-h-11' : 'min-h-11 px-2 py-1.5 text-sm sm:pointer-fine:min-h-0',
      )}
    >
      {compact ? (
        <>
          <span className="flex min-w-0 items-baseline gap-1">
            {time}
            {/* Cut to one line, and whole while the link has the keyboard's focus. */}
            <span className="truncate font-medium group-focus-visible:whitespace-normal group-focus-visible:[overflow-wrap:anywhere]">
              {task.title}
            </span>
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-[11px] leading-4 text-muted-foreground">
            <span className="whitespace-nowrap tabular-nums">{task.number}</span>
            {status}
            {marks}
          </span>
        </>
      ) : (
        <>
          <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
            {time ? <span className="text-foreground">{time}</span> : null}
            <span className="whitespace-nowrap tabular-nums">{task.number}</span>
          </span>
          <span className="block font-medium [overflow-wrap:anywhere]">{task.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {status}
            {marks}
          </span>
        </>
      )}
    </Link>
  );
}
