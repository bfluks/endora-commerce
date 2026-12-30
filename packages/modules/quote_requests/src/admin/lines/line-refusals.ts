import { QUOTE_LINE_DESCRIPTION_MAX, SEPARATOR_TITLE_MAX } from '@endora-commerce/contracts';
import { separatorTitleError } from './separators.js';

/**
 * `specs/208-quote-line-editing/` (US1-5, FR-020; contracts/admin-ui.md §3) — what a refused save
 * (`400`) of *Modify* or the create screen says about a line's description or a separator, mapped to
 * the row it names and a translated message. Shared by both screens so they say the same thing.
 *
 * `details[].path` `items.<i>.lineDescription` names the `i`-th line **sent**, `separators.<i>` (or
 * `separators.<i>.<field>`) the `i`-th separator sent — never a row's place on screen, so the caller
 * passes the keys in the order the body carried them. The server's own wording (a Zod `issue`) is
 * never shown: a separator's message follows its title's rule where one applies, otherwise a
 * general translated sentence.
 */
export interface LineRefusalDetail {
  readonly path?: unknown;
}

export interface LineRefusalContext {
  /** The line keys in the order `items` sent them. */
  readonly sentLineKeys: readonly string[];
  /** The separator keys in the order `separators` sent them. */
  readonly sentSeparatorKeys: readonly string[];
  /** A separator's title as it is now, by key. */
  readonly separatorTitleOf: (key: string) => string | undefined;
  /** The `quote_requests` bundle's translator. */
  readonly t: (key: string, params?: Record<string, string | number>) => string;
}

export interface LineRefusals {
  /** By line key: the message under its description. */
  readonly descriptions: ReadonlyMap<string, string>;
  /** By separator key: the message under its title. */
  readonly separators: ReadonlyMap<string, string>;
}

const DESCRIPTION_PATH = /^items\.(\d{1,6})\.lineDescription$/;
const SEPARATOR_PATH = /^separators\.(\d{1,6})(?:\.\w+)?$/;

export function lineRefusalsOf(details: unknown, context: LineRefusalContext): LineRefusals {
  const descriptions = new Map<string, string>();
  const separators = new Map<string, string>();
  if (!Array.isArray(details)) return { descriptions, separators };
  for (const entry of details as unknown[]) {
    const path = typeof entry === 'object' && entry !== null ? (entry as LineRefusalDetail).path : undefined;
    if (typeof path !== 'string') continue;
    const description = DESCRIPTION_PATH.exec(path);
    if (description) {
      const key = context.sentLineKeys[Number(description[1])];
      if (key !== undefined) {
        descriptions.set(key, context.t('quoteLines.description.tooLong', { max: QUOTE_LINE_DESCRIPTION_MAX }));
      }
      continue;
    }
    const separator = SEPARATOR_PATH.exec(path);
    if (separator) {
      const key = context.sentSeparatorKeys[Number(separator[1])];
      if (key === undefined) continue;
      const title = context.separatorTitleOf(key);
      const rule = title === undefined ? null : separatorTitleError(title);
      separators.set(
        key,
        rule === 'required'
          ? context.t('quoteLines.separator.titleRequired')
          : rule === 'tooLong'
            ? context.t('quoteLines.separator.titleTooLong', { max: SEPARATOR_TITLE_MAX })
            : context.t('quoteLines.separator.refused'),
      );
    }
  }
  return { descriptions, separators };
}

/**
 * Focus and scroll to the first field in error inside `root`, in document order: an element marked
 * `aria-invalid="true"`, else the first empty required group-name field. Returns whether one was
 * found. Used after a refused save, on the client or by the server, so the operator lands on what
 * to fix even when it is off screen.
 */
export function focusFirstInvalidField(root: HTMLElement | null): boolean {
  if (!root) return false;
  const invalid = root.querySelector<HTMLElement>(
    'input[aria-invalid="true"], textarea[aria-invalid="true"], [role="combobox"][aria-invalid="true"]',
  );
  const emptyRequired = invalid
    ? null
    : [...root.querySelectorAll<HTMLInputElement>('input[required]')].find((input) => input.value.trim() === '');
  const target = invalid ?? emptyRequired ?? null;
  if (!target) return false;
  target.scrollIntoView?.({ block: 'center', inline: 'nearest' });
  target.focus({ preventScroll: true });
  return true;
}
