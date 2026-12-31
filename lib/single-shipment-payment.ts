import type Stripe from 'stripe';
import prisma from '@/lib/prisma';
import { dbServiceTypeFor, shippingAddressText } from '@/lib/single-quote';

export const SINGLE_SHIPMENT_PAYMENT_TYPE = 'SINGLE_SHIPMENT_PAYMENT';

// Todo lo que el cobro necesita para crear el envío queda en el metadata de Stripe,
// puesto por el servidor al crear el pago. El cliente nunca lo toca.
export function buildSinglePaymentMetadata(a: {
  userId: string;
  tenantId: string | null;
  serviceType: string;
  deliveryMode: string;
  rate: any;
  pkg: any;
  address: any;
  discountMetadata: Record<string, string>;
}): Record<string, string> {
  const { userId, tenantId, serviceType, deliveryMode, rate, pkg, address, discountMetadata } = a;
  return {
    type: SINGLE_SHIPMENT_PAYMENT_TYPE,
    userId,
    tenantId: tenantId || '',
    packageId: pkg.id,
    serviceType,
    dbServiceType: dbServiceTypeFor(serviceType, deliveryMode),
    deliveryMode,
    carrier: String(rate.carrier || ''),
    service: String(rate.service || ''),
    rateId: String(rate.id || ''),
    easypostShipmentId: String(rate.shipmentId || ''),
    shippingAddressText: shippingAddressText(address).slice(0, 480),
    destinationCountryCode: String(address.countryCode || address.country || ''),
    weightLbs: String(Number(pkg.weightLbs) || 0),
    declaredValue: String(Number(pkg.declaredValue) || 0),
    listPrice: String(rate.totalCard),
    subtotal: String(rate.subtotal),
    ...discountMetadata,
  };
}

export type FinalizeResult =
  | { ok: true; shipmentId: string; created: boolean }
  | { ok: false; status: number; code: string; message: string };

// Crea el envío pagado a partir de un cobro exitoso. Lo usan la ruta confirm-single
// y el webhook de Stripe. Es idempotente: un mismo pago nunca crea dos envíos.
export async function finalizeSingleShipmentPayment(pi: Stripe.PaymentIntent, via: 'confirm' | 'webhook'): Promise<FinalizeResult> {
  const md = (pi.metadata || {}) as Record<string, string>;
  if (md.type !== SINGLE_SHIPMENT_PAYMENT_TYPE || !md.userId || !md.packageId) {
    return { ok: false, status: 403, code: 'INVALID_PAYMENT', message: 'Pago no válido' };
  }
  if (pi.status !== 'succeeded') {
    return { ok: false, status: 400, code: 'PAYMENT_NOT_COMPLETED', message: 'Pago no completado' };
  }

  const { buildAppPaymentRecord } = await import('@/lib/app-payment-record');
  const rec = await buildAppPaymentRecord({
    prisma,
    pi,
    userId: md.userId,
    source: 'web_single_shipment',
    received: { listPrice: Number(md.listPrice), packageId: md.packageId, carrier: md.carrier, service: md.service, via },
  });

  const outcome: any = await prisma.$transaction(async (tx: any) => {
    // Un solo proceso a la vez por pago (confirmación y webhook pueden llegar juntos)
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${pi.id}))`;

    const existing = await tx.consolidatedShipment.findFirst({ where: { paymentId: pi.id }, select: { id: true } });
    if (existing) return { kind: 'exists', id: existing.id };

    const pkg = await tx.package.findFirst({
      where: { id: md.packageId, userId: md.userId },
      select: { id: true, status: true, consolidatedShipmentId: true },
    });
    if (!pkg || pkg.consolidatedShipmentId || !['RECIBIDO_MIAMI', 'EN_ALMACEN'].includes(pkg.status)) {
      return { kind: 'blocked' };
    }

    const shipment = await tx.consolidatedShipment.create({
      data: {
        userId: md.userId,
        tenant_id: md.tenantId || null,
        gmcShipmentNumber: `GMC-SHIP-${Math.floor(100000 + Math.random() * 900000)}`,
        status: 'EN_PROCESO_ENVIO',
        serviceType: md.dbServiceType,
        paymentId: pi.id,
        paidAt: new Date(),
        selectedCourier: md.carrier || null,
        courierService: md.service || null,
        easypostRateId: md.rateId || null,
        easypostShipmentId: md.easypostShipmentId || null,
        shippingAddress: md.shippingAddressText || null,
        destinationCountryCode: md.destinationCountryCode || null,
        weightLbs: Number(md.weightLbs) || null,
        declaredValue: Number(md.declaredValue) || 0,
        totalAmount: rec.chargedUsd,
        subtotalAmount: rec.subtotalAmount,
        processingFee: rec.processingFee,
        amountCharged: rec.chargedUsd,
        walletUsed: rec.walletUsed,
        promoDiscount: rec.promoDiscount,
        paymentBreakdown: rec.paymentBreakdown,
        packages: { connect: [{ id: pkg.id }] },
      },
    });

    await tx.package.update({
      where: { id: pkg.id },
      data: {
        status: 'EN_PROCESO_ENVIO',
        stripePaymentId: pi.id,
        shippingAddress: md.shippingAddressText || null,
        shippingTotalPaid: rec.chargedUsd,
        selectedCourier: md.carrier || null,
        courierService: md.service || null,
        easypostRateId: md.rateId || null,
        easypostShipmentId: md.easypostShipmentId || null,
      },
    });
    return { kind: 'created', id: shipment.id };
  }, { timeout: 20000 });

  if (outcome.kind === 'blocked') {
    // El dinero entró pero el paquete ya no se puede enviar: avisar a los admins para reembolsar
    console.error(`⚠️ single-shipment: pago ${pi.id} recibido pero el paquete ${md.packageId} ya fue procesado`);
    try {
      const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
      await Promise.all(admins.map((a: any) =>
        prisma.notification.create({
          data: {
            userId: a.id,
            title: '⚠️ Payment received for a package already processed',
            message: `Payment ${pi.id} ($${rec.chargedUsd.toFixed(2)}) was received but package ${md.packageId} can no longer be shipped. Review and refund.`,
            type: 'INFO',
            href: '/dashboard-admin/consolidaciones',
          },
        })
      ));
    } catch (e) {
      console.error('single-shipment: no se pudo avisar a los admins', e);
    }
    return { ok: false, status: 409, code: 'PACKAGE_ALREADY_PROCESSED', message: 'El paquete ya fue procesado' };
  }

  if (outcome.kind === 'exists') return { ok: true, shipmentId: outcome.id, created: false };

  // Solo quien crea el envío liquida billetera y código (una vez por pago)
  try {
    const { settleDiscounts } = await import('@/lib/payment-discounts');
    await settleDiscounts({
      userId: md.userId,
      paymentIntentId: pi.id,
      metadata: md,
      type: 'SHIPMENT_PAYMENT',
      note: `Shipment payment ${outcome.id} (${via})`,
    });
  } catch (e) {
    console.error(`⚠️ single-shipment: el envío ${outcome.id} se creó pero falló liquidar billetera/código (pi=${pi.id})`, e);
  }

  return { ok: true, shipmentId: outcome.id, created: true };
}
