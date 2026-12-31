import type Stripe from 'stripe';
import prisma from '@/lib/prisma';
import { buildPickupSchedule, isSlotAvailable } from '@/lib/warehouse-schedule';

export const WAREHOUSE_PICKUP_PAYMENT_TYPE = 'WAREHOUSE_PICKUP_PAYMENT';
const READY = ['RECIBIDO_MIAMI', 'EN_ALMACEN'];
const CHUNK = 450; // Stripe limita cada valor de metadata a 500 caracteres

// Los ids de los paquetes se reparten en varias claves (pkgs_0, pkgs_1…) para no pasar ese límite
export function packIds(ids: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  let cur = '';
  let n = 0;
  for (const id of ids) {
    const next = cur ? `${cur},${id}` : id;
    if (next.length > CHUNK) { out[`pkgs_${n++}`] = cur; cur = id; } else { cur = next; }
  }
  if (cur) out[`pkgs_${n}`] = cur;
  return out;
}

export function unpackIds(md: Record<string, string>): string[] {
  const ids: string[] = [];
  for (let i = 0; md[`pkgs_${i}`] !== undefined; i++) ids.push(...md[`pkgs_${i}`].split(',').filter(Boolean));
  return ids;
}

export function buildPickupPaymentMetadata(a: {
  userId: string;
  tenantId: string | null;
  packageIds: string[];
  scheduledDate: string;
  scheduledTime: string;
  listPrice: number;
  discountMetadata: Record<string, string>;
}): Record<string, string> {
  return {
    type: WAREHOUSE_PICKUP_PAYMENT_TYPE,
    userId: a.userId,
    tenantId: a.tenantId || '',
    scheduledDate: a.scheduledDate,
    scheduledTime: a.scheduledTime,
    listPrice: String(a.listPrice),
    pkgCount: String(a.packageIds.length),
    ...packIds(a.packageIds),
    ...a.discountMetadata,
  };
}

// El servidor vuelve a comprobar la cita: no se confía en lo que manda el navegador
export function checkSlot(rates: Record<string, any>, date: any, time: any):
  { ok: true } | { ok: false; status: number; code: string; message: string; extra?: Record<string, any> } {
  if (typeof date !== 'string' || typeof time !== 'string' || !date || !time) {
    return { ok: false, status: 400, code: 'MISSING_DATA', message: 'Falta elegir fecha y hora' };
  }
  const s: any = buildPickupSchedule(rates);
  if (!s.ok) return { ok: false, status: 500, code: s.code, message: s.message, extra: { missing: s.missing } };
  if (!isSlotAvailable(s.schedule, date, time)) {
    return { ok: false, status: 409, code: 'SLOT_NOT_AVAILABLE', message: 'Esa fecha u hora ya no está disponible' };
  }
  return { ok: true };
}

const citaText = (date: string, time: string) => `Cita: ${date} ${time}`;

// Crea el envío PICKUP pagado y deja los paquetes esperando el retiro. Debe llamarse dentro de una transacción.
// Devuelve null si algún paquete ya no está disponible.
async function createPickupShipment(tx: any, a: {
  userId: string;
  tenantId: string | null;
  packageIds: string[];
  scheduledDate: string;
  scheduledTime: string;
  paymentId: string | null;
  charged: number;
  walletUsed: number;
  promoDiscount: number;
  paymentBreakdown: any;
}): Promise<string | null> {
  const pkgs = await tx.package.findMany({
    where: { id: { in: a.packageIds }, userId: a.userId },
    select: { id: true, status: true, consolidatedShipmentId: true, weightLbs: true },
  });
  if (pkgs.length !== a.packageIds.length || pkgs.some((p: any) => p.consolidatedShipmentId || !READY.includes(p.status))) return null;

  const cita = citaText(a.scheduledDate, a.scheduledTime);
  const shipment = await tx.consolidatedShipment.create({
    data: {
      userId: a.userId,
      tenant_id: a.tenantId || null,
      gmcShipmentNumber: `PICKUP-${Math.floor(100000 + Math.random() * 900000)}`,
      status: 'PAGADO',
      destinationCountryCode: 'USA',
      serviceType: 'PICKUP',
      courierService: cita,
      paymentId: a.paymentId,
      paidAt: new Date(),
      totalAmount: a.charged,
      subtotalAmount: a.charged,
      processingFee: 0,
      amountCharged: a.charged,
      walletUsed: a.walletUsed,
      promoDiscount: a.promoDiscount,
      paymentBreakdown: a.paymentBreakdown,
      weightLbs: pkgs.reduce((acc: number, p: any) => acc + (Number(p.weightLbs) || 0), 0),
      packages: { connect: a.packageIds.map(id => ({ id })) },
    },
  });
  await tx.package.updateMany({
    where: { id: { in: a.packageIds } },
    data: { status: 'PENDIENTE_RETIRO', selectedCourier: 'CLIENTE_RETIRO', courierService: cita, storageDebt: 0, storagePaidUntil: new Date() },
  });
  return shipment.id;
}

export type FinalizeResult =
  | { ok: true; shipmentId: string; created: boolean }
  | { ok: false; status: number; code: string; message: string };

async function notifyAdmins(title: string, message: string) {
  try {
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
    await Promise.all(admins.map((x: any) =>
      prisma.notification.create({ data: { userId: x.id, title, message, type: 'INFO', href: '/dashboard-admin/consolidaciones' } })
    ));
  } catch (e) {
    console.error('warehouse-pickup: no se pudo avisar a los admins', e);
  }
}

// Crea el retiro a partir de un cobro exitoso. Lo usan confirm y el webhook. Es idempotente por pago.
export async function finalizeWarehousePickupPayment(pi: Stripe.PaymentIntent, via: 'confirm' | 'webhook'): Promise<FinalizeResult> {
  const md = (pi.metadata || {}) as Record<string, string>;
  const ids = unpackIds(md);
  if (md.type !== WAREHOUSE_PICKUP_PAYMENT_TYPE || !md.userId || !ids.length || !md.scheduledDate || !md.scheduledTime) {
    return { ok: false, status: 403, code: 'INVALID_PAYMENT', message: 'Pago no válido' };
  }
  if (pi.status !== 'succeeded') {
    return { ok: false, status: 400, code: 'PAYMENT_NOT_COMPLETED', message: 'Pago no completado' };
  }

  const charged = Math.round(pi.amount) / 100;
  const walletUsed = Number(md.walletUsed || 0);
  const promoDiscount = Number(md.promoDiscount || 0);
  // El retiro no lleva comisión de procesamiento
  const paymentBreakdown: any = {
    version: 1,
    source: 'web_warehouse_pickup',
    paymentIntentId: pi.id,
    currency: pi.currency,
    amountInCents: pi.amount,
    received: { listPrice: Number(md.listPrice), packageCount: ids.length, scheduledDate: md.scheduledDate, scheduledTime: md.scheduledTime, via },
    charged: { cardUsd: charged, walletUsd: walletUsed, promoUsd: promoDiscount, processingFee: 0, subtotalPaid: charged },
    promo: md.promoCode ? { id: md.promoId || null, code: md.promoCode } : null,
  };

  const outcome: any = await prisma.$transaction(async (tx: any) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${pi.id}))`;
    const existing = await tx.consolidatedShipment.findFirst({ where: { paymentId: pi.id }, select: { id: true } });
    if (existing) return { kind: 'exists', id: existing.id };

    const id = await createPickupShipment(tx, {
      userId: md.userId,
      tenantId: md.tenantId || null,
      packageIds: ids,
      scheduledDate: md.scheduledDate,
      scheduledTime: md.scheduledTime,
      paymentId: pi.id,
      charged,
      walletUsed,
      promoDiscount,
      paymentBreakdown,
    });
    return id ? { kind: 'created', id } : { kind: 'blocked' };
  }, { timeout: 20000 });

  if (outcome.kind === 'blocked') {
    console.error(`⚠️ warehouse-pickup: pago ${pi.id} recibido pero los paquetes ya no están disponibles`);
    await notifyAdmins(
      '⚠️ Payment received for a pickup that can no longer be scheduled',
      `Payment ${pi.id} ($${charged.toFixed(2)}) was received but some of the packages (${ids.length}) are no longer available for pickup. Review and refund.`
    );
    return { ok: false, status: 409, code: 'PACKAGES_ALREADY_PROCESSED', message: 'Los paquetes ya fueron procesados' };
  }
  if (outcome.kind === 'exists') return { ok: true, shipmentId: outcome.id, created: false };

  try {
    const { settleDiscounts } = await import('@/lib/payment-discounts');
    await settleDiscounts({
      userId: md.userId,
      paymentIntentId: pi.id,
      metadata: md,
      type: 'PICKUP_PAYMENT' as any,
      note: `Warehouse pickup ${outcome.id} (${via})`,
    });
  } catch (e) {
    console.error(`⚠️ warehouse-pickup: el retiro ${outcome.id} se creó pero falló liquidar billetera/código (pi=${pi.id})`, e);
  }
  return { ok: true, shipmentId: outcome.id, created: true };
}

// Retiro sin nada que cobrar (por ejemplo, solo documentos): se confirma sin pago
export async function finalizeFreePickup(a: {
  userId: string;
  tenantId: string | null;
  packageIds: string[];
  scheduledDate: string;
  scheduledTime: string;
}): Promise<FinalizeResult> {
  const lockKey = `free:${a.userId}:${[...a.packageIds].sort().join(',')}`;
  const paymentBreakdown: any = {
    version: 1,
    source: 'web_warehouse_pickup_free',
    received: { listPrice: 0, packageCount: a.packageIds.length, scheduledDate: a.scheduledDate, scheduledTime: a.scheduledTime },
    charged: { cardUsd: 0, walletUsd: 0, promoUsd: 0, processingFee: 0, subtotalPaid: 0 },
    promo: null,
  };
  const id: string | null = await prisma.$transaction(async (tx: any) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    return createPickupShipment(tx, {
      userId: a.userId, tenantId: a.tenantId, packageIds: a.packageIds,
      scheduledDate: a.scheduledDate, scheduledTime: a.scheduledTime,
      paymentId: null, charged: 0, walletUsed: 0, promoDiscount: 0, paymentBreakdown,
    });
  }, { timeout: 20000 });
  if (!id) return { ok: false, status: 409, code: 'PACKAGE_NOT_READY', message: 'Hay paquetes que ya no están disponibles para retiro' };
  return { ok: true, shipmentId: id, created: true };
}