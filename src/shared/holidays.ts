/**
 * Days when a city doesn't behave like its usual weekday or weekend: public holidays and
 * the stretches around them (the week between Christmas and New Year, Ferragosto). The
 * baselines skip them, and the unlisted calendar doesn't record surges on them, because on
 * those days the whole city is "unusual" and nothing local explains it.
 */

/** `n`th `weekday` (0 = Sunday) of a month, as a day of the month; n = -1 for the last one. */
function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay();
  return lastDay - ((last - weekday + 7) % 7);
}

/** Western Easter Sunday as [month, day] (anonymous Gregorian algorithm). */
export function easter(year: number): [number, number] {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}

function addDays(year: number, month: number, day: number, days: number): [number, number] {
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return [d.getUTCMonth() + 1, d.getUTCDate()];
}

const key = (month: number, day: number) => month * 100 + day;

function holidays(year: number, country: string): Set<number> {
  const days = new Set<number>();
  const range = (month: number, from: number, to: number) => {
    for (let d = from; d <= to; d++) days.add(key(month, d));
  };
  // Christmas to New Year everywhere we have cities.
  range(12, 24, 31);
  days.add(key(1, 1));
  if (country === "US") {
    days.add(key(1, nthWeekday(year, 1, 1, 3))); // Martin Luther King Jr. Day
    days.add(key(2, nthWeekday(year, 2, 1, 3))); // Presidents' Day
    days.add(key(5, nthWeekday(year, 5, 1, -1))); // Memorial Day
    days.add(key(6, 19)); // Juneteenth
    days.add(key(7, 4));
    days.add(key(9, nthWeekday(year, 9, 1, 1))); // Labor Day
    const thanksgiving = nthWeekday(year, 11, 4, 4);
    range(11, thanksgiving, thanksgiving + 1);
  }
  if (country === "IT") {
    range(1, 2, 6); // through Epiphany
    const [em, ed] = easter(year);
    days.add(key(em, ed));
    days.add(key(...addDays(year, em, ed, 1))); // Pasquetta
    days.add(key(4, 25)); // Liberation Day
    days.add(key(5, 1));
    days.add(key(6, 2)); // Republic Day
    range(8, 10, 20); // Ferragosto week: the city empties
    days.add(key(11, 1));
    range(12, 7, 8); // Sant'Ambrogio (Milan) and the Immaculate Conception
  }
  return days;
}

/** The holiday dates between two local dates (inclusive), e.g. to leave them out of an average. */
export function holidaysBetween(from: string, to: string, country: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    if (isHoliday(date, country)) out.push(date);
  }
  return out;
}

/** Whether a local date ("2026-12-27") is a holiday in that country. */
export function isHoliday(date: string, country: string): boolean {
  const [year, month, day] = date.split("-").map(Number);
  return holidays(year, country).has(key(month, day));
}
