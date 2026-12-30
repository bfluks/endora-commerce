import type { ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useTranslation } from '../i18n/useTranslation.js';

export interface TouchReorderButtonsProps {
  onMoveUp: () => void;
  onMoveDown: () => void;
  disableUp?: boolean;
  disableDown?: boolean;
  disabled?: boolean;
  /**
   * The row's name. Given, each button says which row it moves
   * (`reorder.moveRowUp`, `reorder.moveRowDown`); left out, the buttons are
   * *Move up* and *Move down*.
   */
  name?: string;
}

/**
 * Touch-friendly alternative to HTML5 drag-and-drop (feature 029).
 *
 * A button that cannot move its row is `aria-disabled`, never `disabled`, and
 * ignores the press: a row that reaches the first or last place, or a reorder
 * in flight, happens under the finger or keyboard focus on that very button,
 * and a `disabled` one would drop that focus to the page (WCAG 2.4.3).
 */
export function TouchReorderButtons(props: TouchReorderButtonsProps): ReactNode {
  const { onMoveUp, onMoveDown, disableUp, disableDown, disabled, name } = props;
  const t = useTranslation('core');
  const upInert = Boolean(disabled || disableUp);
  const downInert = Boolean(disabled || disableDown);

  return (
    <div className="b2b-touch-reorder" role="group" aria-label={t('reorder.groupLabel')}>
      <button
        type="button"
        className="b2b-touch-reorder__btn"
        onClick={(): void => {
          if (!upInert) onMoveUp();
        }}
        aria-disabled={upInert || undefined}
        aria-label={name === undefined ? t('reorder.moveUp') : t('reorder.moveRowUp', { name })}
      >
        <ChevronUp size={18} />
      </button>
      <button
        type="button"
        className="b2b-touch-reorder__btn"
        onClick={(): void => {
          if (!downInert) onMoveDown();
        }}
        aria-disabled={downInert || undefined}
        aria-label={name === undefined ? t('reorder.moveDown') : t('reorder.moveRowDown', { name })}
      >
        <ChevronDown size={18} />
      </button>
    </div>
  );
}
