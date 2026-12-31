// lib/local-delivery-zone.ts
// Única definición de "dirección de entrega local" (Miami / Broward).
// La usan /api/rates, la lista de direcciones y la cotización de envíos,
// para que web y app hablen el mismo idioma.

export interface ZoneInput {
  countryCode?: string | null;
  state?: string | null;
  zip?: string | null;
}

// Misma condición que usaba /api/rates, sin cambios.
export function isLocalDeliveryZone({ countryCode, state, zip }: ZoneInput): boolean {
  return countryCode === 'US' && (state === 'FL' || state === 'FLORIDA' || String(zip || '').startsWith('33'));
}

// Normaliza una dirección guardada para evaluarla con la función anterior.
export function zoneInputFromAddress(a: {
  countryCode?: string | null;
  country?: string | null;
  state?: string | null;
  zip?: string | null;
}): ZoneInput {
  return {
    countryCode: String(a.countryCode || a.country || '').trim().toUpperCase(),
    state: String(a.state || '').trim().toUpperCase(),
    zip: String(a.zip || '').trim(),
  };
}
