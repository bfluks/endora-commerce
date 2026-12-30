import {
  useCallback,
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
  layout: Pick<ListLayout<unknown>, 'entries' | 'source' | 'change' | 'restoreDefault' | 'preview' | 'previewing'>;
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
 *
 * A column held by the keyboard is a preview (`useListLayout().preview`): its
 * moves are drawn here and behind the dialog at once and stored once, on the
 * drop; Escape drops the preview and stores nothing. Any other action — a
 * checkbox, an arrow, a drag, grabbing another column, *Restore default*,
 * closing — first ends the grab as a drop and then acts on that order. When the
 * stored layout or the offered columns change under a preview, the grab ends as
 * cancelled and the stored layout is drawn; if that no longer shows the held
 * column, the dialog says it is hidden and focus goes to its checkbox, or to
 * the shown group's tab stop when the column left the dialog.
 *
 * A control that cannot act now (*Restore default* with no own layout, an
 * arrow at an edge) is `aria-disabled`, not `disabled`: it is often the very
 * control that got there, and a `disabled` one would drop focus to the page.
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
  // `revision` puts every sentence in a new node, so one equal to the last is read again.
  const [said, setSaid] = useState({ message: '', revision: 0 });
  const say = useCallback(
    (message: string): void => setSaid((previous) => ({ message, revision: previous.revision + 1 })),
    [],
  );
  const checkboxes = useRef(new Map<string, HTMLInputElement | null>());
  const handles = useRef(new Map<string, HTMLElement | null>());
  const [focusAfter, setFocusAfter] = useState<string | null>(null);

  const shown = useMemo(() => layout.entries.filter((e) => e.shown), [layout.entries]);
  const others = useMemo(() => layout.entries.filter((e) => !e.shown), [layout.entries]);

  const labels = useMemo<ReorderLabels>(() => {
    const sentence =
      (key: string) =>
      ({ name, index, total }: { name: string; index: number; total: number }): string =>
        t(`listLayout.reorder.${key}`, { label: name, index, total });
    return {
      handle: sentence('handle'),
      grabbed: sentence('grabbed'),
      moving: sentence('moving'),
      dropped: sentence('dropped'),
      cancelled: sentence('cancelled'),
      moved: sentence('moved'),
      atStart: sentence('atStart'),
      atEnd: sentence('atEnd'),
      roleDescription: t('listLayout.reorder.roleDescription'),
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
    // One live region for the whole dialog: a move speaks through it too.
    onAnnounce: say,
    onPreview: (next): void => layout.preview(next === null ? null : next.map((entry) => entry.id)),
  });

  // The held column's label as last drawn, for a sentence after it left the dialog.
  const heldLabel = useRef('');
  const held = layout.entries.find((entry) => entry.id === reorder.grabbedId);
  if (held) heldLabel.current = held.label;

  // The stored layout changed under the held column: its preview is void, so the grab ends.
  const { endGrab, grabbedId, activeId } = reorder;
  useLayoutEffect(() => {
    if (grabbedId === null || layout.previewing) return;
    // Says where the column is, when it is still shown.
    endGrab('cancel');
    if (shown.some((entry) => entry.id === grabbedId)) return;
    // Not shown now: no position is true, and its handle is gone with focus on it.
    say(t('listLayout.announce.hidden', { label: heldLabel.current }));
    if (layout.entries.some((entry) => entry.id === grabbedId)) setFocusAfter(grabbedId);
    else if (activeId !== null) handles.current.get(activeId)?.focus();
  }, [grabbedId, layout.previewing, layout.entries, shown, activeId, endGrab, say, t]);

  const close = useCallback((): void => {
    endGrab('drop');
    onClose();
  }, [endGrab, onClose]);

  // A checkbox that changed group is a new node: keep focus on it (contracts/admin-ui.md §1).
  useLayoutEffect(() => {
    if (focusAfter === null) return;
    checkboxes.current.get(focusAfter)?.focus();
    setFocusAfter(null);
  }, [focusAfter, layout.entries]);

  const toggle = (entry: ListLayoutEntry): void => {
    // `shown` is what is drawn, a held column's moves included: they are dropped first.
    endGrab('drop');
    const ids = shown.map((e) => e.id);
    if (entry.shown) layout.change(ids.filter((id) => id !== entry.id));
    else layout.change([...ids, entry.id]);
    say(t(entry.shown ? 'listLayout.announce.hidden' : 'listLayout.announce.shown', { label: entry.label }));
    setFocusAfter(entry.id);
  };

  const ownLayout = layout.source === 'own';
  // A saved view decides the columns: a change lasts until it is cleared, and there is nothing to restore.
  const viewLayout = layout.source === 'view';
  const restore = (): void => {
    if (!ownLayout) return;
    endGrab('drop');
    layout.restoreDefault();
    say(t('listLayout.announce.restored'));
  };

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
      onClose={close}
      footer={
        <>
          {viewLayout ? null : (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 sm:min-h-9"
              aria-disabled={!ownLayout || undefined}
              aria-describedby={ownLayout ? undefined : restoreHintId}
              onClick={restore}
            >
              {t('listLayout.restore')}
            </Button>
          )}
          <Button type="button" className="min-h-11 sm:min-h-9" onClick={close}>
            {t('common.action.close')}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {/* Under a view nothing is remembered, so the view's sentence stands in for the intro. */}
        <p className="text-muted-foreground">{t(viewLayout ? 'listLayout.viewInUse' : 'listLayout.intro')}</p>
        {viewLayout || ownLayout ? null : (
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
                    ref={(element): void => {
                      handleRef(element);
                      handles.current.set(entry.id, element);
                    }}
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
                  <div className="b2b-list-layout__move flex shrink-0 items-center gap-1">
                    <ReorderControls
                      name={entry.label}
                      isFirst={index === 0}
                      isLast={index === shown.length - 1}
                      disabled={false}
                      onMove={(delta): void => reorder.moveBy(entry.id, delta)}
                    />
                  </div>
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
        <ReorderAnnouncer
          message={said.message}
          revision={said.revision}
          instructions={t('listLayout.instructions')}
          instructionsId={instructionsId}
        />
      </div>
    </ModalDialog>
  );
}
