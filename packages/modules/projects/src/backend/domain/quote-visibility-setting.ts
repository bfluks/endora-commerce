import { QUOTE_REQUEST_VISIBILITY_SETTING_CODE, quoteRequestVisibilitySettingSchema } from '@endora-commerce/contracts';
import type { SettingsReadPort } from '@endora-commerce/platform/kernel';

/**
 * Whether `quote_requests` narrows administrators to their own quotes
 * (`specs/222-quote-request-visibility/` FR-014), read by the code and schema contracts publish —
 * the same file as `crm`'s, not an import of it (Constitution I).
 *
 * Who sees which quote is that module's answer, given by its read port; this only says whether
 * the rule is on, so that with the setting `everyone` an administrator of full reach costs no
 * read of quotes (`specs/223-project-value-and-parties/` research R-1, *Who is checked*). Asked
 * only while `quote_requests` is present. A value that cannot be read, or one outside the enum,
 * throws through the schema and fails the request: nothing is shown unchecked.
 */
export async function areQuotesNarrowed(settings: Pick<SettingsReadPort, 'get'>): Promise<boolean> {
  const visibility = await settings.get(QUOTE_REQUEST_VISIBILITY_SETTING_CODE, null, quoteRequestVisibilitySettingSchema);
  return visibility !== 'everyone';
}
