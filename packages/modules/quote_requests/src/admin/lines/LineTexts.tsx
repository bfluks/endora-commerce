import type { ReactNode } from 'react';
import { useTranslation } from '@endora-commerce/admin-kit/i18n';

/**
 * `specs/208-quote-line-editing/` (FR-001, FR-002) — a line's texts on the read view: the customer's
 * note, labelled as theirs, then the representative's description, labelled, which the customer reads on the
 * offer and the PDF. Both are plain text.
 */
export interface LineTextsProps {
  readonly lineNote: string | null | undefined;
  readonly lineDescription: string | null | undefined;
}

export function LineTexts({ lineNote, lineDescription }: LineTextsProps): ReactNode {
  const t = useTranslation('quote_requests');
  if (!lineNote && !lineDescription) return null;
  return (
    <>
      {lineNote ? (
        <div className="whitespace-pre-line break-words text-xs text-muted-foreground" data-line-note="">
          <span className="font-medium">{t('quoteLines.description.customerNoteLabel')}:</span> {lineNote}
        </div>
      ) : null}
      {lineDescription ? (
        <div className="mt-1 whitespace-pre-line break-words text-xs" data-line-description="">
          <span className="font-medium">{t('quoteLines.description.label')}:</span> {lineDescription}
        </div>
      ) : null}
    </>
  );
}
