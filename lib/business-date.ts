// Fecha de hoy (YYYY-MM-DD) en la zona horaria del negocio (tenant_rates.business_timezone).
// Sin zona de respaldo: si falta o es inválida, se detiene y nombra la tarifa.
export function businessToday(timeZone?: string): string {
  const tz = (timeZone || '').trim();
  if (!tz || tz === '0') throw new Error('Missing rate: business_timezone');
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    throw new Error(`Invalid business_timezone: ${tz}`);
  }
}