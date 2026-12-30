import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Columns3, GripVertical } from 'lucide-react';
import { Button } from '../../ui/button.js';
import { Checkbox } from '../../ui/checkbox.js';
import { cn } from '../../lib/utils.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { ModalDialog } from '../modal-dialog/ModalDialog.js';
import { ReorderAnnouncer } from '../reorder/ReorderAnnouncer.js';
import { ReorderControls } from '../reorder/ReorderControls.js';
import { useReorderList, type ReorderLabels } from '../reorder/useReorderList.js';
import type { ListLayoutEntry } from './resolve-layout.js';
import type { ListLayout } from './use-list-layout.js';

export interface ListLayoutButtonProps {
  /** What `useListLayout` answered for the list. */
  layout: Pick<ListLayout<unknown>, 'entries' | 'source' | 'change' | 'restoreDefault'>;
}

/**
 * `specs/227-list-layouts/` research R2, `contracts/admin-ui.md` §1 — the
 * *Columns* button of a list and its dialog: show, hide and reorder columns,
 * and *Restore default*.
 *
 * Every change applies behind the dialog at once and is remembered without a
 * save step (FR-003). Reordering is the kit's `useReorderList` over the shown
 * columns, so dragging, the keyboard map of the handle and the up and down
 * buttons share one announcement; showing, hiding and restoring speak through
 * the same live region (FR-009). An identifying column cannot be hidden
 * (FR-007), and the last shown column cannot be either: an empty layout means
 * nothing.
 */
export function ListLayoutButton({ layout }: ListLayoutButtonProps): ReactNode {
  const t = useTranslation('core');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" onClick={(): void => setOpen(true)}>
        <Columns3 aria-hidden="true" />
        {t('listLayout.button')}
      </Button>
      {open ? <ListLayoutDialog layout={layout} onClose={(): void => setOpen(false)} /> : null}
    </>
  );
}

function ListLayoutDialog({
  layout,
  onClose,
}: ListLayoutButtonProps & { onClose: () => void }): ReactNode {
  const t = useTranslation('core');
  const baseId = useId();
  const instructionsId = `${baseId}-instructions`;
  const restoreHintId = `${baseId}-restore-hint`;
  const [message, setMessage] = useState('');
  const checkboxes = useRef(new Map<string, HTMLInputElement | null>());
  const [focusAfter, setFocusAfter] = useState<string | null>(null);

  const shown = useMemo(() => layout.entries.filter((e) => e.shown), [layout.entries]);
  const others = useMemo(() => layout.entries.filter((e) => !e.shown), [layout.entries]);

  const labels = useMemo<ReorderLabels>(() => {
    const say =
      (key: string) =>
      ({ name, index, total }: { name: string; index: number; total: number }): string =>
        t(`listLayout.reorder.${key}`, { label: name, index, total });
    return {
      handle: say('handle'),
      grabbed: say('grabbed'),
      moving: say('moving'),
      dropped: say('dropped'),
      cancelled: say('cancelled'),
      moved: say('moved'),
      atStart: say('atStart'),
      atEnd: say('atEnd'),
    };
  }, [t]);

  const getId = useCallback((entry: ListLayoutEntry): string => entry.id, []);
  const getLabel = useCallback((entry: ListLayoutEntry): string => entry.label, []);
  const reorder = useReorderList<ListLayoutEntry>({
    items: shown,
    getId,
    getLabel,
    onReorder: (next): void => layout.change(next.map((entry) => entry.id)),
    labels,
    instructionsId,
  });

  // One live region for the whole dialog: a move speaks through it too.
  useEffect(() => {
    if (reorder.announcement) setMessage(reorder.announcement);
  }, [reorder.announcement]);

  // A checkbox that changed group is a new node: keep focus on it (contracts/admin-ui.md §1).
  useLayoutEffect(() => {
    if (focusAfter === null) return;
    checkboxes.current.get(focusAfter)?.focus();
    setFocusAfter(null);
  }, [focusAfter, layout.entries]);

  const toggle = (entry: ListLayoutEntry): void => {
    const ids = shown.map((e) => e.id);
    if (entry.shown) layout.change(ids.filter((id) => id !== entry.id));
    else layout.change([...ids, entry.id]);
    setMessage(t(entry.shown ? 'listLayout.announce.hidden' : 'listLayout.announce.shown', { label: entry.label }));
    setFocusAfter(entry.id);
  };

  const restore = (): void => {
    layout.restoreDefault();
    setMessage(t('listLayout.announce.restored'));
  };

  const ownLayout = layout.source === 'own';
  /**
   * The checkbox and its label. A locked one says why under the label, outside
   * it so the reason describes the checkbox rather than naming it, and wraps at 360 px.
   */
  const checkbox = (entry: ListLayoutEntry, lockedReason?: { id: string; text: string }): ReactNode => (
    <div className="flex min-w-0 flex-1 flex-col">
      <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 sm:min-h-9">
        <Checkbox
          ref={(element): void => {
            checkboxes.current.set(entry.id, element);
          }}
          checked={entry.shown}
          disabled={lockedReason !== undefined}
          aria-describedby={lockedReason?.id}
          onChange={(): void => toggle(entry)}
        />
        <span className="min-w-0 break-words">{entry.label}</span>
      </label>
      {lockedReason ? (
        <span id={lockedReason.id} className="-mt-2 ps-7 pb-1 text-xs text-muted-foreground">
          {lockedReason.text}
        </span>
      ) : null}
    </div>
  );

  return (
    <ModalDialog
      title={t('listLayout.title')}
      onClose={onClose}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={!ownLayout}
            aria-describedby={ownLayout ? undefined : restoreHintId}
            onClick={restore}
          >
            {t('listLayout.restore')}
          </Button>
          <Button type="button" onClick={onClose}>
            {t('common.action.close')}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="text-muted-foreground">{t('listLayout.intro')}</p>
        {ownLayout ? null : (
          <p id={restoreHintId} className="text-muted-foreground">
            {t('listLayout.defaultInUse')}
          </p>
        )}
        <section aria-labelledby={`${baseId}-shown`} className="space-y-1">
          <h3 id={`${baseId}-shown`} className="font-medium">
            {t('listLayout.shownHeading')}
          </h3>
          <div role="list" aria-labelledby={`${baseId}-shown`} className="divide-y divide-border">
            {shown.map((entry, index) => {
              const { ref: handleRef, ...handleProps } = reorder.getHandleProps(entry, index);
              const lockedReasonId = `${baseId}-locked-${index}`;
              const locked = entry.identifying || shown.length === 1;
              return (
                <div
                  key={entry.id}
                  role="listitem"
                  {...reorder.getItemProps(entry, index)}
                  className={cn(
                    'flex items-center gap-1 py-1',
                    reorder.grabbedId === entry.id && 'bg-accent',
                    reorder.dropTargetId === entry.id && 'border-t-2 border-primary',
                  )}
                >
                  <button
                    ref={handleRef}
                    {...handleProps}
                    className="inline-flex min-h-11 min-w-11 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:min-w-9"
                  >
                    <GripVertical aria-hidden="true" className="size-4" />
                  </button>
                  {checkbox(
                    entry,
                    locked
                      ? {
                          id: lockedReasonId,
                          text: entry.identifying ? t('listLayout.alwaysShown') : t('listLayout.lastShown'),
                        }
                      : undefined,
                  )}
                  <ReorderControls
                    name={entry.label}
                    isFirst={index === 0}
                    isLast={index === shown.length - 1}
                    disabled={false}
                    onMove={(delta): void => reorder.moveBy(entry.id, delta)}
                  />
                </div>
              );
            })}
          </div>
        </section>
        <section aria-labelledby={`${baseId}-others`} className="space-y-1">
          <h3 id={`${baseId}-others`} className="font-medium">
            {t('listLayout.othersHeading')}
          </h3>
          {others.length === 0 ? (
            <p className="text-muted-foreground">{t('listLayout.othersEmpty')}</p>
          ) : (
            <div role="list" aria-labelledby={`${baseId}-others`} className="divide-y divide-border">
              {others.map((entry) => (
                <div key={entry.id} role="listitem" className="flex items-center gap-1 py-1 ps-12 sm:ps-10">
                  {checkbox(entry)}
                </div>
              ))}
            </div>
          )}
        </section>
        <ReorderAnnouncer message={message} instructions={t('listLayout.instructions')} instructionsId={instructionsId} />
      </div>
    </ModalDialog>
  );
}
