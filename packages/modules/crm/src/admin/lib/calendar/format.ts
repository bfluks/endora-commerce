/**
 * How CRM's calendar writes a time, in the language on screen and the
 * browser's zone; the labels of a day are admin-kit's
 * (`specs/226-department-tasks/` research R8). `Intl.DateTimeFormat` objects
 * are not cheap to build, so each is made once per language.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(locale: string, name: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${name}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, found);
  }
  return found;
}

/** "10:00" / "10:00 AM" — the hour and the minute of an instant. */
export function timeLabel(date: Date, locale: string): string {
  return formatter(locale, 'time', { hour: '2-digit', minute: '2-digit' }).format(date);
}

/** "Oct 8, 2026, 10:00" — a date and a time in one, for a list row or a reminder. */
export function dateTimeLabel(date: Date, locale: string): string {
  return formatter(locale, 'dateTime', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** The browser's zone as a person names it: "Europe/Warsaw (CEST)". */
export function timeZoneLabel(locale: string, at: Date = new Date()): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const short = new Intl.DateTimeFormat(locale, { timeZoneName: 'short' })
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')?.value;
  return short && short !== zone ? `${zone.replace(/_/g, ' ')} (${short})` : zone.replace(/_/g, ' ');
}
