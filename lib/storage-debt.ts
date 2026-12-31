import type Stripe from 'stripe';
import prisma from '@/lib/prisma';
import { computePickupFees } from '@/lib/pickup-fees';
import { loadTenantRates, PICKUP_READY_STATUSES } from '@/lib/pickup-quote';
import { packIds, unpackIds } from '@/lib/warehouse-pickup-payment';

// Pago de la deuda de almacenaje de los paquetes bloqueados (solo almacenaje; el manejo se cobra al retirar o enviar).
// Pagar libera los paquetes: el almacenaje vuelve a contar desde hoy (storagePaidUntil).
export const STORAGE_DEBT_PAYMENT_TYPE = 'WEB_STORAGE_DEBT_PAYMENT';

const round2 = (n: number) => parseFloat(n.toFixed(2));

export interface StorageDebtLine { id: string; tracking: string; description: string; storageFee: number }

export type StorageDebtQuote =
  | { ok: true; tenantId: string; rates: Record<string, any>; packageIds: string[]; lines: StorageDebtLine[]; total: number }
  | { ok: false; status: number; code: string; message: string; missing?: string[] };

// Solo lee. Los paquetes bloqueados son los de bodega cuyo almacenaje llegó al umbral de tenant_rates.
export async function buildStorageDebtQuote(userId: string): Promise<StorageDebtQuote> {
  const { tenantId, rates } = await loadTenantRates();
  if (!tenantId) return { ok: false, status: 500, code: 'TENANT_NOT_FOUND', message: 'No se pudo identificar el negocio' };

  const threshold = rates['storage_block_threshold'];
  if (typeof threshold !== 'number' || !Number.isFinite(threshold)) {
    return { ok: false, status: 500, code: 'MISSING_RATES', message: 'Falta configurar en tarifas: storage_block_threshold', missing: ['storage_block_threshold'] };
  }

  const packages: any[] = await prisma.package.findMany({
    where: { userId, status: { in: PICKUP_READY_STATUSES }, consolidatedShipmentId: null },
  });

  const now = new Date();
  const lines: StorageDebtLine[] = [];
  for (const pkg of packages) {
    const fees: any = computePickupFees([pkg], rates, now, { allowMissingWeight: true });
    if (!fees.ok) return { ok: false, status: 500, code: fees.code, message: fees.message, missing: fees.missing };
    if (fees.totalStorage >= threshold) {
      lines.push({
        id: pkg.id,
        tracking: pkg.gmcTrackingNumber || pkg.carrierTrackingNumber || pkg.id,
        description: pkg.description || '',
        storageFee: fees.totalStorage,
      });
    }
  }
  return {
    ok: true,
    tenantId,
    rates,
    packageIds: lines.map(l => l.id),
    lines,
    total: round2(lines.reduce((acc, l) => acc + l.storageFee, 0)),
  };
}

export function buildStorageDebtMetadata(a: {
  userId: string;
  tenantId: string | null;
  packageIds: string[];
  listPrice: number;
  discountMetadata: Record<string, string>;
}): Record<string, string> {
  return {
    type: STORAGE_DEBT_PAYMENT_TYPE,
    userId: a.userId,
    tenantId: a.tenantId || '',
    listPrice: String(a.listPrice),
    pkgCount: String(a.packageIds.length),
    ...packIds(a.packageIds),
    ...a.discountMetadata,
  };
}

export type StorageFinalizeResult =
  | { ok: true; shipmentId: string; created: boolean }
  | { ok: false; status: number; code: string; message: string };

// Registra el pago y libera los paquetes. Lo usan confirm y el webhook. Es idempotente por pago.
export async function finalizeStorageDebtPayment(pi: Stripe.PaymentIntent, via: 'confirm' | 'webhook'): Promise<StorageFinalizeResult> {
  const md = (pi.metadata || {}) as Record<string, string>;
  const ids = unpackIds(md);
  if (md.type !== STORAGE_DEBT_PAYMENT_TYPE || !md.userId || !ids.length) {
    return { ok: false, status: 403, code: 'INVALID_PAYMENT', message: 'Pago no válido' };
  }
  if (pi.status !== 'succeeded') {
    return { ok: false, status: 400, code: 'PAYMENT_NOT_COMPLETED', message: 'Pago no completado' };
  }

  const charged = Math.round(pi.amount) / 100;
  const walletUsed = Number(md.walletUsed || 0);
  const paymentBreakdown: any = {
    version: 1,
    source: 'web_storage_debt',
    paymentIntentId: pi.id,
    currency: pi.currency,
    amountInCents: pi.amount,
    received: { listPrice: Number(md.listPrice), packageCount: ids.length, via },
    charged: { cardUsd: charged, walletUsd: walletUsed, promoUsd: 0, processingFee: 0, subtotalPaid: charged },
  };

  const outcome: any = await prisma.$transaction(async (tx: any) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${pi.id}))`;
    const existing = await tx.consolidatedShipment.findFirst({ where: { paymentId: pi.id }, select: { id: true } });
    if (existing) return { kind: 'exists', id: existing.id };

    const owned = await tx.package.count({ where: { id: { in: ids }, userId: md.userId } });
    if (owned !== ids.length) return { kind: 'invalid' };

    const record = await tx.consolidatedShipment.create({
      data: {
        userId: md.userId,
        tenant_id: md.tenantId || null,
        gmcShipmentNumber: `STORAGE-${Math.floor(100000 + Math.random() * 900000)}`,
        status: 'PAGADO',
        destinationCountryCode: 'USA',
        serviceType: 'STORAGE_FEE',
        courierService: 'Storage fee',
        paymentId: pi.id,
        paidAt: new Date(),
        totalAmount: charged,
        subtotalAmount: charged,
        processingFee: 0,
        amountCharged: charged,
        walletUsed,
        promoDiscount: 0,
        paymentBreakdown,
      },
    });
    await tx.package.updateMany({
      where: { id: { in: ids }, userId: md.userId },
      data: { storageDebt: 0, storagePaidUntil: new Date() },
    });
    return { kind: 'created', id: record.id };
  }, { timeout: 20000 });

  if (outcome.kind === 'invalid') {
    console.error(`⚠️ storage-debt: pago ${pi.id} con paquetes que no pertenecen al usuario ${md.userId}`);
    return { ok: false, status: 403, code: 'INVALID_PAYMENT', message: 'Pago no válido' };
  }
  if (outcome.kind === 'exists') return { ok: true, shipmentId: outcome.id, created: false };

  try {
    const { settleDiscounts } = await import('@/lib/payment-discounts');
    await settleDiscounts({
      userId: md.userId,
      paymentIntentId: pi.id,
      metadata: md,
      type: 'STORAGE_PAYMENT' as any,
      note: `Storage debt ${outcome.id} (${via})`,
    });
  } catch (e) {
    console.error(`⚠️ storage-debt: el pago ${outcome.id} se registró pero falló liquidar billetera (pi=${pi.id})`, e);
  }
  return { ok: true, shipmentId: outcome.id, created: true };
}
