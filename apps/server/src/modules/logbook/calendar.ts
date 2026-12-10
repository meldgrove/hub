/*
 * Working days for deadlines: Monday to Friday. Dates are calendar days
 * written as YYYY-MM-DD. A deadline ends at 23:59 on its date in the time
 * zone of the process settings.
 */

function toUtcNoon(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

export function plusDays(date: string, days: number): string {
  const value = toUtcNoon(date);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function isWorkingDay(date: string): boolean {
  const weekday = toUtcNoon(date).getUTCDay();
  return weekday !== 0 && weekday !== 6;
}

/** The date `days` working days after `date`; `date` itself does not count. */
export function addWorkingDays(date: string, days: number): string {
  let current = date;
  let remaining = days;
  while (remaining > 0) {
    current = plusDays(current, 1);
    if (isWorkingDay(current)) remaining -= 1;
  }
  return current;
}

const formats = new Map<string, Intl.DateTimeFormat>();

/** The calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function dateIn(at: Date, timeZone: string): string {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formats.set(timeZone, format);
  }
  return format.format(at);
}

/** True once the deadline day has ended in the time zone. */
export function isDeadlinePassed(deadline: string, now: Date, timeZone: string): boolean {
  return dateIn(now, timeZone) > deadline;
}

/** The time zone of this process (`TZ`, or the system's): the default for deadlines. */
export function processTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
