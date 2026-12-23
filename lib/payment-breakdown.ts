// lib/payment-breakdown.ts
// Desglose de lo que realmente se cobró en un pago. Funciones puras: no tocan la base de datos.
// Las tarifas salen de tenant_rates (lo que devuelve getTenantRates). Sin valores de respaldo.
//
// Identidad que se conserva (igual que antes): subtotalPaid + processingFee = cardCharge
//   donde cardCharge es lo cobrado a la tarjeta (ya sin billetera ni promo).
// La billetera no paga comisión de Stripe: el procesamiento se calcula solo sobre la tarjeta.

import { readers, TenantRates } from './consolidation-pricing';

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface CardSplitOutcome {
  ok: boolean;
  missing: string[];
  result: { processingFee: number; subtotalPaid: number; pct: number; fixed: number } | null;
}

// Separa lo cobrado a la tarjeta en "servicio" y "procesamiento".
// Cliente estándar: pct + cargo fijo. VIP: solo su porcentaje (hoy 0) y sin cargo fijo.
export function splitCardCharge(input: {
  cardChargeUsd: number;
  isVip: boolean;
  tenantRates: TenantRates;
}): CardSplitOutcome {
  const r = readers(input.tenantRates);
  const pct = input.isVip ? r.need('processing_fee_vip_pct') : r.need('processing_fee_pct');
  const fixed = input.isVip ? 0 : r.need('stripe_fixed_fee');
  if (r.missing.length > 0) return { ok: false, missing: r.missing, result: null };
  if (!(pct >= 0 && pct < 1)) {
    return { ok: false, missing: ['processing_fee_pct (valor inválido)'], result: null };
  }

  const card = Number(input.cardChargeUsd) || 0;
  if (card <= 0) {
    return { ok: true, missing: [], result: { processingFee: 0, subtotalPaid: 0, pct, fixed } };
  }
  const processingFee = round2(card * pct + fixed);
  const subtotalPaid = round2(card - processingFee);
  return { ok: true, missing: [], result: { processingFee, subtotalPaid, pct, fixed } };
}

// Reparte un total entre varias facturas en proporción a sus montos.
// La suma da exactamente el total (los centavos sobrantes van a la última).
// Si todos los pesos son 0, reparte en partes iguales.
export function allocateProportionally(total: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const clean = weights.map((w) => (Number(w) > 0 ? Number(w) : 0));
  const hasWeight = clean.some((w) => w > 0);
  const w = hasWeight ? clean : clean.map(() => 1);
  const wsum = w.reduce((a, b) => a + b, 0);
  const cents = Math.round(total * 100);
  const out = w.map((x) => Math.floor((cents * x) / wsum + 1e-9));
  let rest = cents - out.reduce((a, b) => a + b, 0);
  for (let i = n - 1; rest > 0; i = (i - 1 + n) % n, rest--) out[i]++;
  return out.map((c) => c / 100);
}

export interface BreakdownInput {
  paymentIntentId: string;
  currency: string; // 'usd' | 'ttd'
  amountInCents: number;
  exchangeRate: number | null; // unidades de la moneda local por USD, si no se cobró en USD
  isVip: boolean;
  received: { amountNet: number; discountApplied: number; walletRequested: number };
  charged: { cardUsd: number; walletUsd: number; promoUsd: number; processingFee: number; subtotalPaid: number };
  tenantRates: TenantRates;
  bill?: { id: string; clientAmount: number | null; share: number; billCount: number };
}

// Objeto que se guarda en ConsolidatedShipment.paymentBreakdown. Lleva versión para poder cambiarlo luego.
export function buildPaymentBreakdown(i: BreakdownInput) {
  const snapshotKeys = ['processing_fee_pct', 'processing_fee_vip_pct', 'stripe_fixed_fee', 'ttd_exchange_rate'];
  const ratesUsed: Record<string, number> = {};
  for (const k of snapshotKeys) {
    const v = i.tenantRates[k];
    if (typeof v === 'number') ratesUsed[k] = v;
  }
  return {
    version: 1,
    source: 'web_charge',
    plan: i.isVip ? 'VIP' : 'STANDARD',
    paymentIntentId: i.paymentIntentId,
    currency: i.currency,
    amountInCents: i.amountInCents,
    exchangeRate: i.exchangeRate,
    received: i.received, // lo que mandó el navegador, para auditar
    charged: i.charged, // lo que realmente se cobró (calculado en el servidor)
    bill: i.bill || null,
    ratesUsed,
  };
}