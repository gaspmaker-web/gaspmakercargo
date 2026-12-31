// Cálculo puro del retiro en bodega (almacenaje + manejo). Sin base de datos: recibe paquetes y tarifas.
// Misma fórmula que usa la app publicada, pero con todas las cifras leídas de tenant_rates.

export interface PickupPackageInput {
  id: string;
  gmcTrackingNumber?: string | null;
  carrierTrackingNumber?: string | null;
  courier?: string | null;
  description?: string | null;
  weightLbs?: any;
  lengthIn?: any;
  widthIn?: any;
  heightIn?: any;
  createdAt: Date | string;
  storagePaidUntil?: Date | string | null;
}

export interface PickupLine {
  id: string;
  tracking: string;
  description: string;
  weightLbs: number;
  storageFee: number;
  handlingFee: number;
}

export type FeesResult =
  | { ok: true; lines: PickupLine[]; totalStorage: number; totalHandling: number; grandTotal: number }
  | { ok: false; code: 'MISSING_RATES' | 'WEIGHT_REQUIRED'; message: string; missing?: string[]; packageIds?: string[] };

const NUMERIC_RATES = [
  'storage_per_cuft_per_month', 'storage_free_days',
  'handling_mini_0_10lbs', 'handling_standard_11_50lbs', 'handling_heavy_51_150lbs', 'handling_pallet_150plus',
  'package_default_length_in', 'package_default_width_in', 'package_default_height_in',
] as const;

const DAY_MS = 1000 * 60 * 60 * 24;
const round2 = (n: number) => parseFloat(n.toFixed(2));

const isDocument = (p: PickupPackageInput) =>
  p.courier === 'Buzón Virtual' ||
  (p.carrierTrackingNumber || '').startsWith('DOC-') ||
  (p.gmcTrackingNumber || '').startsWith('GMC-DOC-') ||
  p.description === 'Documento Físico (Enviado desde Buzón)';

export function computePickupFees(packages: PickupPackageInput[], rates: Record<string, any>, now: Date = new Date(), opts: { allowMissingWeight?: boolean } = {}): FeesResult {
  const missing = NUMERIC_RATES.filter(k => typeof rates?.[k] !== 'number' || !Number.isFinite(rates[k]));
  if (missing.length) {
    return { ok: false, code: 'MISSING_RATES', missing: [...missing], message: `Falta configurar en tarifas: ${missing.join(', ')}` };
  }

  const perCuftMonth = rates['storage_per_cuft_per_month'] as number;
  const freeDays = rates['storage_free_days'] as number;
  const defL = rates['package_default_length_in'] as number;
  const defW = rates['package_default_width_in'] as number;
  const defH = rates['package_default_height_in'] as number;

  const noWeight = packages.filter(p => !isDocument(p) && !(Number(p.weightLbs) > 0)).map(p => p.id);
  if (noWeight.length && !opts.allowMissingWeight) {
    return { ok: false, code: 'WEIGHT_REQUIRED', packageIds: noWeight, message: 'Hay paquetes sin peso registrado; no se puede calcular el manejo' };
  }

  const handlingFor = (w: number) =>
    w <= 10 ? rates['handling_mini_0_10lbs']
    : w <= 50 ? rates['handling_standard_11_50lbs']
    : w <= 150 ? rates['handling_heavy_51_150lbs']
    : rates['handling_pallet_150plus'];

  let totalStorage = 0;
  let totalHandling = 0;
  const lines: PickupLine[] = [];

  for (const pkg of packages) {
    const arrival = new Date(pkg.createdAt);
    const paidUntil = pkg.storagePaidUntil ? new Date(pkg.storagePaidUntil) : null;
    const length = Number(pkg.lengthIn) || defL;
    const width = Number(pkg.widthIn) || defW;
    const height = Number(pkg.heightIn) || defH;
    const dailyRate = (((length * width * height) / 1728) * perCuftMonth) / 30;

    let storageFee = 0;
    if (paidUntil) {
      const daysPending = Math.floor((now.getTime() - paidUntil.getTime()) / DAY_MS);
      if (daysPending > 0) storageFee = daysPending * dailyRate;
    } else {
      const daysInWarehouse = Math.ceil(Math.abs(now.getTime() - arrival.getTime()) / DAY_MS);
      if (daysInWarehouse > freeDays) storageFee = (daysInWarehouse - freeDays) * dailyRate;
    }

    const w = Number(pkg.weightLbs) || 0;
    const handlingFee = isDocument(pkg) || (opts.allowMissingWeight && !(w > 0)) ? 0 : (handlingFor(w) as number);

    totalStorage += storageFee;
    totalHandling += handlingFee;
    lines.push({
      id: pkg.id,
      tracking: pkg.gmcTrackingNumber || pkg.carrierTrackingNumber || pkg.id,
      description: pkg.description || '',
      weightLbs: w,
      storageFee: round2(storageFee),
      handlingFee: round2(handlingFee),
    });
  }

  return {
    ok: true,
    lines,
    totalStorage: round2(totalStorage),
    totalHandling: round2(totalHandling),
    grandTotal: round2(totalStorage + totalHandling),
  };
}