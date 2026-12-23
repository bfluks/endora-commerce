import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, MoreVertical } from 'lucide-react';
import { Button } from '../ui/button.js';
import { cn } from '../lib/utils.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu.js';

/**
 * The overflow ("…") menu on a table row.
 *
 * Every admin list needs the same thing — a few secondary actions that would
 * crowd the row if they were buttons — and every hand-rolled version of it has
 * the same two bugs: it is clipped by the table's `overflow-x: auto`, and it
 * answers to the mouse but not the keyboard. Both are solved once here.
 *
 * The trigger is an icon button with a real accessible name (`label`): "⋮" on
 * its own tells a screen-reader user nothing, and a `title` alone is not a name
 * on every platform (WCAG 2.2 AA, 4.1.2).
 *
 * **An item that opens a dialog** (`specs/181-guest-complaints/` design review A-1). Radix
 * closes the menu in the same event that selects an item, and gives focus back to the trigger
 * only later — in a timer queued when the content unmounts, after its exit animation. An
 * item's action that mounts a dialog at once had the dialog take focus first and then lose
 * it to the trigger behind the scrim: Tab left the modal, Enter reopened the menu instead of
 * answering, and the destructive dialog's "open on *Cancel*" was defeated (WCAG 2.4.3,
 * 2.1.2). So an item's action is **deferred** to the menu's `onCloseAutoFocus`: focus is put
 * on the trigger there, and the action runs after it, so the dialog's focus trap finds the
 * trigger as its opener and returns focus to it on close. A plain close keeps Radix's own
 * trigger focus; an `asChild` navigation item has no action and is untouched.
 */

/**
 * The hit area of a 32 px (`h-8 w-8`) icon-only button on a touch screen. The visual chrome
 * stays 32 px; on a coarse pointer a transparent pseudo-element reaching 6 px past each edge
 * makes the target 44 × 44 (`.claude/skills/ux-laws/SKILL.md` §Fitts, #1567). Shared with
 * `LineGroupsEditor`'s heading controls; not part of the barrel.
 */
export const COARSE_POINTER_ICON_HIT_AREA =
  "relative pointer-coarse:before:absolute pointer-coarse:before:-inset-1.5 pointer-coarse:before:content-['']";

/** The action an item chose, run once the menu has let go of focus. */
const DeferredActionContext = createContext<MutableRefObject<(() => void) | null> | null>(null);

export interface RowActionMenuProps {
  /** Accessible name for the trigger — say what it opens, e.g. "Actions for Winter feed". */
  label: string;
  children: ReactNode;
  /** Disables the trigger outright; pair with `title` to say why. */
  disabled?: boolean;
  title?: string | undefined;
  /**
   * Shows `label` as the trigger's text, in an outline button with a chevron, instead of the
   * icon alone — for a menu outside a table row, where an icon-only ⋮ hides the only actions
   * of a page (Picture Superiority: icon plus label on a path that matters). The text is then
   * the accessible name.
   */
  showLabel?: boolean;
  /**
   * `false`: a non-modal menu — it locks neither the page's scroll nor the pointer outside it
   * (a scroll lock can reset a scrolled page whose root clips horizontally), so opening or closing
   * it does not move the page. While it is open a transparent layer covers the page under the
   * panel: the first press outside the panel — mouse, touch or pen, on the trigger itself too —
   * only closes the menu and returns focus to the trigger; it activates nothing under it (a
   * button, a link, a field). A wheel or a touch scroll that starts outside still scrolls the page.
   * Escape, the arrow keys, the deferred item actions and the return of focus to the trigger
   * behave as in the modal menu. Default `true`: modal, unchanged.
   */
  modal?: boolean;
}

/** How long the layer of a press that closed a non-modal menu stays after `pointerup`, for its `click`. */
const SHIELD_CLICK_GRACE_MS = 1000;
/** The `data-` attribute marking a non-modal menu's outside-press layer. */
const SHIELD_ATTRIBUTE = 'data-row-action-menu-shield';

export function RowActionMenu({
  label,
  children,
  disabled = false,
  title,
  showLabel = false,
  modal = true,
}: RowActionMenuProps): ReactNode {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const shield = useOutsidePressShield(!modal);
  return (
    <>
    <DropdownMenu modal={modal} {...shield.rootProps}>
      <DropdownMenuTrigger asChild>
        {showLabel ? (
          <Button
            ref={triggerRef}
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            {...(title === undefined ? {} : { title })}
          >
            {label}
            <ChevronDown size={16} aria-hidden="true" />
          </Button>
        ) : (
          <Button
            ref={triggerRef}
            type="button"
            size="icon"
            variant="ghost"
            className={cn('h-8 w-8', COARSE_POINTER_ICON_HIT_AREA)}
            aria-label={label}
            disabled={disabled}
            {...(title === undefined ? {} : { title })}
          >
            <MoreVertical size={16} aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DeferredActionMenuContent triggerRef={triggerRef} {...shield.contentProps}>
        {children}
      </DeferredActionMenuContent>
    </DropdownMenu>
    {shield.layer}
    </>
  );
}

type OutsideInteraction = { target: EventTarget | null; preventDefault: () => void };

/**
 * A non-modal menu's outside press (`modal={false}`). Radix closes a non-modal menu on a press
 * outside it and lets that press through, so the same tap also pressed the button under it, and
 * leaves the focus where the press put it. Here the menu is controlled, and while it is open a
 * transparent fixed layer lies under the panel (above the page, its bars included). A press on it
 * closes the menu at `pointerdown`, the focus going back to the trigger, and the layer stays until
 * that press has ended — its `click`, a `pointercancel` (a touch scroll), or a short grace after
 * `pointerup` — so neither its `pointerup` nor its `click` reaches what is under it. The layer takes
 * no scroll lock and no `touch-action`: a wheel or a touch pan over it scrolls the page as before.
 * `enabled` false: nothing, and the modal menu keeps its own outside handling.
 */
function useOutsidePressShield(enabled: boolean): {
  rootProps: { open?: boolean; onOpenChange?: (open: boolean) => void };
  contentProps: { onInteractOutside?: (event: OutsideInteraction) => void };
  layer: ReactNode;
} {
  const [open, setOpen] = useState(false);
  // The press that closed the menu, until it ends: the layer outlives the menu by that long.
  const [pressing, setPressing] = useState(false);
  const grace = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (grace.current !== null) clearTimeout(grace.current);
    },
    [],
  );
  if (!enabled) return { rootProps: {}, contentProps: {}, layer: null };

  const endPress = (): void => {
    if (grace.current !== null) clearTimeout(grace.current);
    grace.current = null;
    setPressing(false);
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    // No focus change and no compatibility mouse events: the press is the layer's alone.
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setPressing(true);
    // Closed by the caller, not as an outside interaction: Radix then returns focus to the trigger.
    setOpen(false);
  };
  const layer =
    (open || pressing) && typeof document !== 'undefined'
      ? createPortal(
          <div
            {...{ [SHIELD_ATTRIBUTE]: '' }}
            aria-hidden="true"
            className="fixed inset-0 z-[49]"
            onPointerDown={onPointerDown}
            onMouseDown={(event): void => event.preventDefault()}
            onPointerUp={(): void => {
              if (grace.current !== null) clearTimeout(grace.current);
              grace.current = setTimeout(endPress, SHIELD_CLICK_GRACE_MS);
            }}
            onPointerCancel={endPress}
            onClick={(event): void => {
              event.preventDefault();
              event.stopPropagation();
              endPress();
            }}
            onContextMenu={(event): void => event.preventDefault()}
          />,
          document.body,
        )
      : null;
  return {
    rootProps: { open, onOpenChange: setOpen },
    contentProps: {
      onInteractOutside: (event): void => {
        // The layer's own press is handled above: not an outside interaction for Radix.
        if (event.target instanceof Element && event.target.closest(`[${SHIELD_ATTRIBUTE}]`)) event.preventDefault();
      },
    },
    layer,
  };
}

/**
 * The menu panel that runs an item's action only once the menu has let go of
 * focus (see above). Shared with `DetailHeaderActions`, whose "More" menu holds
 * the same dialog-opening entries; not part of the barrel.
 */
export function DeferredActionMenuContent({
  triggerRef,
  children,
  onInteractOutside,
}: {
  triggerRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
  /** A non-modal `RowActionMenu`'s layer: its own press is not an outside interaction. */
  onInteractOutside?: ((event: OutsideInteraction) => void) | undefined;
}): ReactNode {
  const deferred = useRef<(() => void) | null>(null);
  return (
    <DropdownMenuContent
      align="end"
      {...(onInteractOutside === undefined ? {} : { onInteractOutside })}
      onCloseAutoFocus={(event) => {
        const run = deferred.current;
        if (!run) return;
        deferred.current = null;
        // Radix's own trigger focus is skipped; the action runs with the trigger focused.
        event.preventDefault();
        triggerRef.current?.focus();
        run();
      }}
    >
      <DeferredActionContext.Provider value={deferred}>{children}</DeferredActionContext.Provider>
    </DropdownMenuContent>
  );
}

/** What every menu entry takes. */
interface RowActionMenuItemBase {
  children: ReactNode;
}

/** An entry that does something — the ordinary kind. */
export interface RowActionMenuActionItemProps extends RowActionMenuItemBase {
  onSelect?: (() => void) | undefined;
  /**
   * Radix's own disabled entry: skipped by the arrow keys and the pointer, announced unavailable,
   * and nothing more. One meaning — **unavailable for now, on this screen** (a session already
   * running, a request in flight), where the screen itself says why or the operator can see it.
   * Pair it with `title` at most. For a cause the operator cannot remove here, use the
   * `disabledReason` kind instead, which a keyboard and a screen reader can reach.
   */
  disabled?: boolean;
  title?: string | undefined;
  /** Irreversible actions (delete, revoke). Renders in the destructive colour. */
  destructive?: boolean;
  /**
   * Render as something other than a button — a `<Link>` or an `<a download>`.
   * Radix forwards its item behaviour onto the child, so navigation entries
   * keep working with middle-click and "open in new tab" instead of being
   * buttons that call `navigate()`.
   */
  asChild?: boolean;
  /** Only the empty string, which is no reason: the entry is then an ordinary one. */
  disabledReason?: '' | undefined;
}

/**
 * An entry that is unavailable **for this reason**, said to the operator
 * (`specs/202-product-visibility-rules/` FR-102). Unlike `disabled`, which Radix skips on the arrow
 * keys and which takes no pointer, the entry stays in the menu's keyboard order, is announced
 * unavailable (`aria-disabled`), shows the reason as a second line and carries it as its
 * description, and does nothing when chosen — the menu stays open on it. Its accessible name is
 * still `children` alone. It takes no action, link, title or destructive styling, so the types
 * refuse them. An empty reason is no reason: the entry renders as an ordinary, live one.
 *
 * Keep the reason to one short line (a hint, ≤ 80 characters): the menu grows to fit its widest
 * entry, and the line wraps only at `max-w-64`, so a long reason makes a tall, wide menu.
 */
export interface RowActionMenuUnavailableItemProps extends RowActionMenuItemBase {
  disabledReason: string;
  onSelect?: never;
  disabled?: never;
  title?: never;
  destructive?: never;
  asChild?: never;
}

export type RowActionMenuItemProps = RowActionMenuActionItemProps | RowActionMenuUnavailableItemProps;

export function RowActionMenuItem(props: RowActionMenuItemProps): ReactNode {
  const deferred = useContext(DeferredActionContext);
  const labelId = useId();
  const reasonId = useId();
  if (props.disabledReason !== undefined && props.disabledReason !== '') {
    return (
      <DropdownMenuItem
        aria-disabled="true"
        aria-labelledby={labelId}
        aria-describedby={reasonId}
        // Choosing it does nothing, and keeps the menu open on the reason.
        onSelect={(event): void => event.preventDefault()}
        className="flex-col items-start gap-0.5"
      >
        {/* Only the label is dimmed: the reason is text to read, and keeps its contrast. */}
        <span id={labelId} className="opacity-50">
          {props.children}
        </span>
        <span id={reasonId} className="max-w-64 whitespace-normal text-xs text-muted-foreground">
          {props.disabledReason}
        </span>
      </DropdownMenuItem>
    );
  }
  const { children, onSelect, disabled = false, title, destructive = false, asChild = false } =
    props as RowActionMenuActionItemProps;
  const select = (): void => {
    if (!onSelect) return;
    // Inside a `RowActionMenu`: run after the menu has closed and focus is settled.
    if (deferred) deferred.current = onSelect;
    else onSelect();
  };
  return (
    <DropdownMenuItem
      asChild={asChild}
      destructive={destructive}
      disabled={disabled}
      {...(title === undefined ? {} : { title })}
      {...(onSelect === undefined ? {} : { onSelect: select })}
    >
      {children}
    </DropdownMenuItem>
  );
}

export function RowActionMenuSeparator(): ReactNode {
  return <DropdownMenuSeparator />;
}
