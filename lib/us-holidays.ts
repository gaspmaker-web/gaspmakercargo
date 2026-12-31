// Feriados federales de EE. UU. calculados por regla (no por fecha fija escrita a mano).
// Funciona para cualquier año. Devuelve fechas 'YYYY-MM-DD'.

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

// Día del mes del n-ésimo `weekday` (0=dom … 6=sáb) de un mes (1-12)
function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return 1 + ((weekday - firstDow + 7) % 7) + (n - 1) * 7;
}

// Día del mes del último `weekday` de un mes (1-12)
function lastWeekday(year: number, month: number, weekday: number): number {
  const last = new Date(Date.UTC(year, month, 0));
  return last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7);
}

export function usFederalHolidays(year: number): Record<string, string> {
  const h: Record<string, string> = {};
  h[ymd(year, 1, 1)] = 'NEW_YEARS_DAY';
  h[ymd(year, 1, nthWeekday(year, 1, 1, 3))] = 'MLK_DAY';
  h[ymd(year, 2, nthWeekday(year, 2, 1, 3))] = 'PRESIDENTS_DAY';
  h[ymd(year, 5, lastWeekday(year, 5, 1))] = 'MEMORIAL_DAY';
  h[ymd(year, 6, 19)] = 'JUNETEENTH';
  h[ymd(year, 7, 4)] = 'INDEPENDENCE_DAY';
  h[ymd(year, 9, nthWeekday(year, 9, 1, 1))] = 'LABOR_DAY';
  h[ymd(year, 11, nthWeekday(year, 11, 4, 4))] = 'THANKSGIVING';
  h[ymd(year, 12, 25)] = 'CHRISTMAS_DAY';
  return h;
}

export function isUsFederalHoliday(date: string): boolean {
  const year = Number(date.slice(0, 4));
  if (!Number.isFinite(year)) return false;
  return Object.prototype.hasOwnProperty.call(usFederalHolidays(year), date);
}