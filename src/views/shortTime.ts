/** A stored UTC time as the user reads it: their local time, short ("Dec 29, 2:56 PM"), with the year when it is not this one. */
export function shortTime(at: string | number, now: number = Date.now()): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) {
    return String(at);
  }
  const year = d.getFullYear() === new Date(now).getFullYear() ? {} : ({ year: 'numeric' } as const);
  // ICU puts a narrow no-break space before AM/PM; a plain space reads the same and compares simply.
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...year }).replace(/\u202f/g, ' ');
}

/** Every ISO-8601 date-time inside `text` (a stored value, possibly JSON) as {@link shortTime}. */
export const shortTimesIn = (text: string, now?: number): string =>
  text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/g, (iso) => shortTime(iso, now));
