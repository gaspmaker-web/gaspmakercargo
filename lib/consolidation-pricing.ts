import { businessToday } from '@/lib/business-date';

// lib/consolidation-pricing.ts
// Precio de consolidaciones AÉREAS y MARÍTIMAS. Función pura: no toca la base de datos.
// TODO sale de tenant_rates (lo que devuelve getTenantRates). No hay valores de respaldo:
// si falta una tarifa necesaria, devuelve su nombre en `missing` y no calcula nada.
//
// Forma de las claves (igual que getTenantRates):
//   numérico: "concepto" o "concepto__PAIS"        texto: "concepto__PAIS__text"
//
// Regla documentada: un mínimo ausente (min_rate / min_rate_mid) significa "sin mínimo".

export type TenantRates = Record<string, number | string>;

export interface PricingPiece {
  weight: number | string;
  length: number | string;
  width: number | string;
  height: number | string;
}

export interface PricingPackage {
  createdAt: string | Date;
  isDocument?: boolean; // los documentos del buzón no cobran cargo por paquete
}

export interface AirPriceInput {
  pieces: PricingPiece[];
  packages: PricingPackage[];
  countryCode: string;
  tenantRates: TenantRates;
  isVip?: boolean; // user.planType === 'VIP_WHOLESALE'
  noConsolidationFee?: boolean; // user.noConsolidationFee
  timeZone?: string; // zona horaria para el "día del mes" de los días gratis VIP
  today?: string; // YYYY-MM-DD, solo para pruebas del PSS
}

export interface AirPriceResult {
  totalRealWeight: number;
  chargeableWeight: number;
  airFreight: number;
  vipWholesaleApplied: boolean;
  chargeablePackages: number;
  handlingRate: number;
  consolidationFee: number;
  subtotal: number;
  processingFee: number;
  total: number; // lo que paga el cliente con tarjeta (subtotal + procesamiento)
  countryCode: string;
}

export interface AirPriceOutcome {
  ok: boolean;
  missing: string[]; // tarifas que faltan en la base
  result: AirPriceResult | null;
}

export function readers(tenantRates: TenantRates) {
  const missing: string[] = [];
  const keyOf = (concept: string, cc?: string) => (cc ? `${concept}__${cc}` : concept);
  const has = (concept: string, cc?: string) => {
    const v = tenantRates[keyOf(concept, cc)];
    return v !== undefined && v !== null;
  };
  const need = (concept: string, cc?: string): number => {
    const k = keyOf(concept, cc);
    if (!has(concept, cc)) {
      if (!missing.includes(k)) missing.push(k);
      return 0;
    }
    return Number(tenantRates[k]);
  };
  const optional = (concept: string, cc?: string): number =>
    has(concept, cc) ? Number(tenantRates[keyOf(concept, cc)]) : 0;
  const text = (concept: string, cc?: string): string => {
    const v = tenantRates[`${keyOf(concept, cc)}__text`];
    return typeof v === 'string' ? v : '';
  };
  return { missing, has, need, optional, text };
}

type Readers = ReturnType<typeof readers>;

function dayOfMonth(date: string | Date, timeZone?: string): number {
  const part = new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric' }).format(new Date(date));
  return parseInt(part, 10);
}

// ---------- Piezas comunes a aéreo y marítimo: cargo por paquete y procesamiento ----------

interface FeeRates {
  handlingRate: number;
  freeStart: number;
  freeEnd: number;
  feePct: number;
  feeFixed: number;
}

function readFeeRates(r: Readers, isVip: boolean, exempt: boolean): FeeRates {
  return {
    handlingRate: exempt ? 0 : isVip ? r.need('handling_vip') : r.need('handling_standard'),
    freeStart: isVip && !exempt ? r.need('vip_free_days_start') : 0,
    freeEnd: isVip && !exempt ? r.need('vip_free_days_end') : 0,
    feePct: isVip ? r.need('processing_fee_vip_pct') : r.need('processing_fee_pct'),
    feeFixed: isVip ? 0 : r.need('stripe_fixed_fee'),
  };
}

// Sin documentos; el VIP no paga los paquetes recibidos en la ventana de días gratis
function countChargeablePackages(
  packages: PricingPackage[],
  isVip: boolean,
  exempt: boolean,
  fees: FeeRates,
  timeZone?: string
): number {
  let count = 0;
  for (const p of (packages || []).filter((x) => !x.isDocument)) {
    if (isVip && !exempt) {
      const day = dayOfMonth(p.createdAt, timeZone);
      if (day >= fees.freeStart && day <= fees.freeEnd) continue;
    }
    count++;
  }
  return count;
}

// Misma fórmula que el cliente: total = (subtotal + fijo) / (1 - porcentaje)
function withProcessing(subtotal: number, fees: FeeRates) {
  const total = parseFloat(((subtotal + fees.feeFixed) / (1 - fees.feePct)).toFixed(2));
  const processingFee = parseFloat((total - subtotal).toFixed(2));
  return { total, processingFee };
}

// ============================================================
// AÉREO
// ============================================================

export function calcAirPrice(input: AirPriceInput): AirPriceOutcome {
  const r = readers(input.tenantRates);
  const cc = (input.countryCode || '').toUpperCase();
  const isVip = !!input.isVip;
  const exempt = !!input.noConsolidationFee;

  // --- Tarifas necesarias (todas desde la base) ---
  const dimFactor = r.need('dim_factor');
  const airPerLb = r.need('air_per_lb', cc);
  const minRate = r.optional('min_rate', cc);
  const minRateMid = r.optional('min_rate_mid', cc);

  const pssActive = r.need('pss_active');
  const pssPct = pssActive === 1 ? r.need('pss_percentage') : 0;
  const pssStart = r.text('pss_start_date');
  const pssEnd = r.text('pss_end_date');

  let vipRate = 0;
  let vipMinWeight = 0;
  if (isVip && r.has('vip_wholesale_rate_air', cc)) {
    vipRate = r.need('vip_wholesale_rate_air', cc);
    if (vipRate > 0) vipMinWeight = r.need('vip_wholesale_min_weight', cc);
  }
  const fees = readFeeRates(r, isVip, exempt);

  if (r.missing.length > 0) return { ok: false, missing: r.missing, result: null };
  if (airPerLb <= 0) return { ok: false, missing: [`air_per_lb__${cc}`], result: null };
  if (!(fees.feePct >= 0 && fees.feePct < 1) || !(dimFactor > 0)) {
    return { ok: false, missing: ['processing_fee_pct / dim_factor (valor inválido)'], result: null };
  }

  // --- Peso ---
  let totalRealWeight = 0;
  let totalVolWeight = 0;
  for (const p of input.pieces) {
    const w = parseFloat(String(p.weight)) || 0;
    const l = parseFloat(String(p.length)) || 0;
    const wd = parseFloat(String(p.width)) || 0;
    const h = parseFloat(String(p.height)) || 0;
    totalRealWeight += w;
    totalVolWeight += (l * wd * h) / dimFactor;
  }
  const chargeableWeight = Math.max(totalRealWeight, totalVolWeight);

  // --- Flete ---
  const vipWholesaleApplied = isVip && vipRate > 0 && chargeableWeight >= vipMinWeight;
  let priceAir: number;
  if (vipWholesaleApplied) {
    priceAir = chargeableWeight * vipRate; // tarifa mayorista VIP: reemplaza al precio normal, sin mínimo
  } else {
    const applicableMin = chargeableWeight <= 10 ? minRate : chargeableWeight <= 36 ? minRateMid : 0;
    priceAir = Math.max(chargeableWeight * airPerLb, applicableMin);
  }

  // --- PSS (recargo de temporada), solo dentro de su ventana de fechas ---
  if (pssActive === 1 && pssPct > 0) {
        const today = input.today || businessToday(input.timeZone);
    const inRange =
      (!pssStart && !pssEnd) ||
      ((!pssStart || today >= pssStart) && (!pssEnd || today <= pssEnd));
    if (inRange) priceAir = parseFloat((priceAir * (1 + pssPct)).toFixed(2));
  }

  // --- Cargo por paquete y procesamiento ---
  const chargeablePackages = countChargeablePackages(input.packages, isVip, exempt, fees, input.timeZone);
  const consolidationFee = parseFloat((chargeablePackages * fees.handlingRate).toFixed(2));
  const airFreight = parseFloat(priceAir.toFixed(2));
  const subtotal = parseFloat((airFreight + consolidationFee).toFixed(2));
  const { total, processingFee } = withProcessing(subtotal, fees);

  return {
    ok: true,
    missing: [],
    result: {
      totalRealWeight,
      chargeableWeight: parseFloat(chargeableWeight.toFixed(2)),
      airFreight,
      vipWholesaleApplied,
      chargeablePackages,
      handlingRate: fees.handlingRate,
      consolidationFee,
      subtotal,
      processingFee,
      total,
      countryCode: cc,
    },
  };
}

// ============================================================
// MARÍTIMO. Mismas reglas del cotizador del cliente (/api/rates):
// pies cúbicos de TODAS las tarimas, escalones, y por pie cúbico pasando del último.
// Cobra cargo por paquete y procesamiento igual que el aéreo. Sin PSS.
// ============================================================

const CUBIC_INCHES_PER_CUBIC_FOOT = 12 * 12 * 12; // conversión de unidades, no es una tarifa

// El límite de cada escalón está en el nombre de la tarifa
const OCEAN_TIERS = [
  { maxCuft: 5, key: 'ocean_min_1_5cuft' },
  { maxCuft: 10, key: 'ocean_min_6_10cuft' },
  { maxCuft: 15, key: 'ocean_min_11_15cuft' },
  { maxCuft: 20, key: 'ocean_min_16_20cuft' },
  { maxCuft: 25, key: 'ocean_min_21_25cuft' },
];

export interface OceanPriceInput {
  pieces: PricingPiece[]; // cada tarima con peso y medidas
  countryCode: string;
  tenantRates: TenantRates;
  packages?: PricingPackage[];
  isVip?: boolean;
  noConsolidationFee?: boolean;
  timeZone?: string;
  containerFee?: number; // ya calculado desde las tarifas de contenedor
}

export interface OceanPriceResult {
  totalCuft: number;
  chargeableWeight: number;
  fleteBase: number;
  vipWholesaleApplied: boolean;
  containerFee: number;
  chargeablePackages: number;
  handlingRate: number;
  consolidationFee: number;
  subtotal: number;
  processingFee: number;
  total: number;
  countryCode: string;
}

export interface OceanPriceOutcome {
  ok: boolean;
  missing: string[];
  result: OceanPriceResult | null;
}

export function calcOceanPrice(input: OceanPriceInput): OceanPriceOutcome {
  const r = readers(input.tenantRates);
  const cc = (input.countryCode || '').toUpperCase();
  const isVip = !!input.isVip;
  const exempt = !!input.noConsolidationFee;

  const perCuft = r.need('ocean_per_cuft', cc);
  const dimFactor = r.need('dim_factor');
  let vipRate = 0;
  let vipMinWeight = 0;
  if (isVip && r.has('vip_wholesale_rate_ocean', cc)) {
    vipRate = r.need('vip_wholesale_rate_ocean', cc);
    if (vipRate > 0) vipMinWeight = r.need('vip_wholesale_min_weight', cc);
  }
  const fees = readFeeRates(r, isVip, exempt);

  if (r.missing.length > 0) return { ok: false, missing: r.missing, result: null };
  if (!(perCuft > 0)) return { ok: false, missing: [`ocean_per_cuft__${cc}`], result: null };
  if (!(dimFactor > 0)) return { ok: false, missing: ['dim_factor (valor inválido)'], result: null };
  if (!(fees.feePct >= 0 && fees.feePct < 1)) {
    return { ok: false, missing: ['processing_fee_pct (valor inválido)'], result: null };
  }

  let totalCuft = 0;
  let totalReal = 0;
  let totalVol = 0;
  for (const p of input.pieces) {
    const w = parseFloat(String(p.weight)) || 0;
    const l = parseFloat(String(p.length)) || 0;
    const wd = parseFloat(String(p.width)) || 0;
    const h = parseFloat(String(p.height)) || 0;
    totalCuft += (l * wd * h) / CUBIC_INCHES_PER_CUBIC_FOOT;
    totalReal += w;
    totalVol += (l * wd * h) / dimFactor;
  }
  const chargeableWeight = Math.max(totalReal, totalVol);
  const safeCuft = Math.max(1, totalCuft);

  let fleteBase: number | null = null;
  for (const t of OCEAN_TIERS) {
    if (safeCuft <= t.maxCuft) {
      const price = r.optional(t.key, cc);
      if (price > 0) {
        fleteBase = price;
        break;
      }
    }
  }
  if (fleteBase === null) fleteBase = parseFloat((safeCuft * perCuft).toFixed(2));

  const vipWholesaleApplied = isVip && vipRate > 0 && chargeableWeight >= vipMinWeight;
  if (vipWholesaleApplied) fleteBase = parseFloat((safeCuft * vipRate).toFixed(2));

  const containerFee = Math.max(0, Number(input.containerFee) || 0);
  const chargeablePackages = countChargeablePackages(input.packages || [], isVip, exempt, fees, input.timeZone);
  const consolidationFee = parseFloat((chargeablePackages * fees.handlingRate).toFixed(2));
  const subtotal = parseFloat((fleteBase + containerFee + consolidationFee).toFixed(2));
  const { total, processingFee } = withProcessing(subtotal, fees);

  return {
    ok: true,
    missing: [],
    result: {
      totalCuft,
      chargeableWeight: parseFloat(chargeableWeight.toFixed(2)),
      fleteBase,
      vipWholesaleApplied,
      containerFee,
      chargeablePackages,
      handlingRate: fees.handlingRate,
      consolidationFee,
      subtotal,
      processingFee,
      total,
      countryCode: cc,
    },
  };
}