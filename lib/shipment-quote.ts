// lib/shipment-quote.ts
// Cotización de UN paquete: flete + manejo + seguro + cargos especiales + procesamiento.
// Función pura: no toca la base de datos. TODO sale de tenant_rates (lo que devuelve getTenantRates).
// No hay valores de respaldo: si falta una tarifa necesaria, devuelve su nombre en `missing`
// y no calcula nada.

import { readers, TenantRates } from './consolidation-pricing';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// Banderas de cargos especiales del paquete -> nombre de la tarifa en tenant_rates
const SPECIAL_CHARGE_RATES: Record<string, string> = {
  hazmatPrepFee: 'hazmat_prep_fee',
  hazmatShippingLineFee: 'hazmat_shipping_line_fee',
  airHazmat: 'air_hazmat_fee',
  eei: 'eei_fee',
};

export interface ProcessingResult {
  totalCard: number; // lo que paga con tarjeta (subtotal + procesamiento)
  processingFee: number;
  totalZelle: number; // Zelle no paga comisión de procesamiento
  pct: number;
  fixed: number;
}
export interface ProcessingOutcome {
  ok: boolean;
  missing: string[];
  result: ProcessingResult | null;
}

function applyProcessing(subtotal: number, pct: number, fixed: number): ProcessingResult {
  const sub = round2(Number(subtotal) || 0);
  if (sub <= 0) return { totalCard: 0, processingFee: 0, totalZelle: 0, pct, fixed };
  const totalCard = parseFloat(((sub + fixed) / (1 - pct)).toFixed(2));
  return { totalCard, processingFee: round2(totalCard - sub), totalZelle: sub, pct, fixed };
}

// Comisión de procesamiento sobre un subtotal ya armado.
// Cliente estándar: porcentaje + cargo fijo. VIP: solo su porcentaje y sin cargo fijo.
export function addProcessing(subtotal: number, isVip: boolean, tenantRates: TenantRates): ProcessingOutcome {
  const r = readers(tenantRates);
  const pct = isVip ? r.need('processing_fee_vip_pct') : r.need('processing_fee_pct');
  const fixed = isVip ? 0 : r.need('stripe_fixed_fee');
  if (r.missing.length > 0) return { ok: false, missing: r.missing, result: null };
  if (!(pct >= 0 && pct < 1)) return { ok: false, missing: ['processing_fee_pct (valor inválido)'], result: null };
  return { ok: true, missing: [], result: applyProcessing(subtotal, pct, fixed) };
}

export interface QuoteInput {
  freight: number; // flete que devuelve /api/rates para la tarifa escogida
  isGmcCarrier: boolean; // con Gasp Maker Cargo no se cobra manejo aparte
  isVip: boolean; // se decide en el servidor por el plan del usuario, nunca por el cliente
  packageHandlingFee: number; // pkg.handlingFee guardado en el paquete
  declaredValue: number;
  extraCharges: Record<string, any> | null; // pkg.extraCharges
  tenantRates: TenantRates;
}
export interface QuoteLine {
  key: string;
  amount: number;
}
export interface QuoteResult extends ProcessingResult {
  freight: number;
  handling: number;
  insurance: number;
  specialCharges: QuoteLine[];
  specialTotal: number;
  subtotal: number; // flete + manejo + seguro + cargos especiales
}
export interface QuoteOutcome {
  ok: boolean;
  missing: string[];
  result: QuoteResult | null;
}

export function quoteSingleShipment(input: QuoteInput): QuoteOutcome {
  const r = readers(input.tenantRates);
  const isVip = !!input.isVip;

  const insurancePct = r.need('insurance_pct');
  const insuranceMin = r.need('insurance_min_declared_value');

  const flags = input.extraCharges || {};
  const specialCharges: QuoteLine[] = [];
  for (const [flag, concept] of Object.entries(SPECIAL_CHARGE_RATES)) {
    if (flags[flag]) specialCharges.push({ key: flag, amount: r.need(concept) });
  }
  const container = Number(flags.containerFee) || 0; // el monto ya lo fijó el admin en el paquete
  if (container > 0) specialCharges.push({ key: 'containerFee', amount: round2(container) });

  const pct = isVip ? r.need('processing_fee_vip_pct') : r.need('processing_fee_pct');
  const fixed = isVip ? 0 : r.need('stripe_fixed_fee');

  if (r.missing.length > 0) return { ok: false, missing: r.missing, result: null };
  if (!(pct >= 0 && pct < 1)) return { ok: false, missing: ['processing_fee_pct (valor inválido)'], result: null };

  const freight = round2(Number(input.freight) || 0);
  const handling = input.isGmcCarrier ? 0 : round2(Number(input.packageHandlingFee) || 0);
  const declared = Number(input.declaredValue) || 0;
  const insurance = declared > insuranceMin ? round2(declared * insurancePct) : 0;
  const specialTotal = round2(specialCharges.reduce((a, l) => a + l.amount, 0));
  const subtotal = round2(freight + handling + insurance + specialTotal);

  const proc = applyProcessing(subtotal, pct, fixed);
  return { ok: true, missing: [], result: { freight, handling, insurance, specialCharges, specialTotal, subtotal, ...proc } };
}
