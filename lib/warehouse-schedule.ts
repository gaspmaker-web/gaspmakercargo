import { isUsFederalHoliday } from '@/lib/us-holidays';

// Calendario del retiro en bodega. Todo sale de tenant_rates; si falta algo, se detiene y se nombra el valor.
// Valores numéricos: tenantRates['concepto'] · valores de texto: tenantRates['concepto__text']

export interface PickupDay {
  date: string;      // 'YYYY-MM-DD' (hora de la bodega)
  weekday: number;   // 0=domingo … 6=sábado
  slots: string[];   // 'HH:MM'
}

export interface PickupSchedule {
  timezone: string;
  openTime: string;
  closeTime: string;
  slotMinutes: number;
  openDays: number[];
  days: PickupDay[];
}

export type ScheduleResult =
  | { ok: true; schedule: PickupSchedule }
  | { ok: false; code: 'MISSING_RATES' | 'INVALID_CONFIG'; message: string; missing?: string[] };

const NUMERIC = ['warehouse_pickup_slot_minutes', 'warehouse_pickup_days_ahead', 'warehouse_block_us_holidays'] as const;
const TEXT = ['warehouse_pickup_open_days', 'warehouse_pickup_open_time', 'warehouse_pickup_close_time', 'warehouse_timezone'] as const;

const pad = (n: number) => String(n).padStart(2, '0');
const toMinutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const fromMinutes = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Fecha y hora actuales en la zona de la bodega
export function nowInZone(timezone: string, now: Date = new Date()): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find(p => p.type === t)?.value || '0';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

export function buildPickupSchedule(rates: Record<string, any>, now: Date = new Date()): ScheduleResult {
  const missing: string[] = [];
  for (const k of NUMERIC) if (typeof rates?.[k] !== 'number' || !Number.isFinite(rates[k])) missing.push(k);
  for (const k of TEXT) if (typeof rates?.[`${k}__text`] !== 'string' || !String(rates[`${k}__text`]).trim()) missing.push(k);
  if (missing.length) {
    return { ok: false, code: 'MISSING_RATES', missing, message: `Falta configurar en tarifas: ${missing.join(', ')}` };
  }

  const timezone = String(rates['warehouse_timezone__text']).trim();
  const openTime = String(rates['warehouse_pickup_open_time__text']).trim();
  const closeTime = String(rates['warehouse_pickup_close_time__text']).trim();
  const slotMinutes = Number(rates['warehouse_pickup_slot_minutes']);
  const daysAhead = Number(rates['warehouse_pickup_days_ahead']);
  const blockHolidays = Number(rates['warehouse_block_us_holidays']) === 1;
  const openDays = String(rates['warehouse_pickup_open_days__text']).split(',').map(s => Number(s.trim()));
  const closedExtra = new Set(
    String(rates['warehouse_pickup_closed_dates__text'] || '').split(',').map(s => s.trim()).filter(s => DATE_RE.test(s))
  );

  const bad: string[] = [];
  try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); } catch { bad.push('warehouse_timezone'); }
  if (!TIME_RE.test(openTime)) bad.push('warehouse_pickup_open_time');
  if (!TIME_RE.test(closeTime)) bad.push('warehouse_pickup_close_time');
  if (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 240) bad.push('warehouse_pickup_slot_minutes');
  if (!Number.isInteger(daysAhead) || daysAhead < 1 || daysAhead > 60) bad.push('warehouse_pickup_days_ahead');
  if (!openDays.length || openDays.some(d => !Number.isInteger(d) || d < 0 || d > 6)) bad.push('warehouse_pickup_open_days');
  if (!bad.length && toMinutes(closeTime) <= toMinutes(openTime)) bad.push('warehouse_pickup_close_time');
  if (bad.length) return { ok: false, code: 'INVALID_CONFIG', missing: bad, message: `Configuración inválida en tarifas: ${bad.join(', ')}` };

  const allSlots: string[] = [];
  for (let m = toMinutes(openTime); m < toMinutes(closeTime); m += slotMinutes) allSlots.push(fromMinutes(m));

  const today = nowInZone(timezone, now);
  const [ty, tm, td] = today.date.split('-').map(Number);
  const days: PickupDay[] = [];
  for (let i = 0; i < daysAhead; i++) {
    const d = new Date(Date.UTC(ty, tm - 1, td + i));
    const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const weekday = d.getUTCDay();
    if (!openDays.includes(weekday)) continue;
    if (closedExtra.has(date)) continue;
    if (blockHolidays && isUsFederalHoliday(date)) continue;
    // Hoy solo quedan las horas que todavía no pasaron
    const slots = i === 0 ? allSlots.filter(s => toMinutes(s) > today.minutes) : allSlots;
    if (slots.length) days.push({ date, weekday, slots });
  }

  return { ok: true, schedule: { timezone, openTime, closeTime, slotMinutes, openDays, days } };
}

// El servidor vuelve a comprobar la cita elegida: no se confía en lo que manda el navegador
export function isSlotAvailable(schedule: PickupSchedule, date: string, time: string): boolean {
  const day = schedule.days.find(d => d.date === date);
  return !!day && day.slots.includes(time);
}