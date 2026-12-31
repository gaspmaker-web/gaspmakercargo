import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getRequestUser } from '@/lib/getRequestUser';
import { getTenantStripe } from '@/lib/tenant-stripe';
import { resolveSingleRate } from '@/lib/single-quote';
import { buildSinglePaymentMetadata } from '@/lib/single-shipment-payment';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Cobro con tarjeta de UN paquete. El precio, el código y la billetera los calcula el servidor.
// No se crea ningún envío aquí: el envío nace cuando el pago se confirma (confirm-single o webhook).
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { packageId, serviceType, shippingAddressId, carrier, service, promoCode, useWallet } = (await req.json()) || {};
    if (!packageId || !shippingAddressId || !carrier || !service) return fail(400, 'MISSING_DATA', 'Faltan datos requeridos');
    if (serviceType !== 'AERIAL' && serviceType !== 'OCEAN') return fail(400, 'UNSUPPORTED_SERVICE', 'Servicio no soportado');

    const r: any = await resolveSingleRate({ userId: user.id, packageId, serviceType, shippingAddressId, carrier, service, baseUrl: req.url });
    if (!r.ok) return fail(r.status, r.code, r.message, r.extra || {});
    const rate = r.rate;

    const { computeDiscounts } = await import('@/lib/payment-discounts');
    const discounts = await computeDiscounts({
      userId: user.id,
      subtotal: rate.totalCard,
      promoCode: promoCode || null,
      useWallet: useWallet === true,
      scope: 'SHIPPING',
      feeIncluded: true,
    });
    if (!discounts.ok) {
      const err = discounts as { ok: false; status: number; message: string };
      return fail(err.status, 'DISCOUNT_ERROR', err.message);
    }

    const amountCents = Math.round(discounts.finalAmount * 100);
    if (amountCents < 50) return fail(400, 'AMOUNT_TOO_LOW', 'Amount too low.');

    const { getTenantId } = await import('@/lib/tenant-cache');
    const tenantId = await getTenantId(process.env.TENANT_SLUG || 'gaspmaker');

    const stripe = await getTenantStripe(process.env.TENANT_SLUG || 'gaspmaker');
    const dbUser: any = await prisma.user.findUnique({ where: { id: user.id }, select: { stripeCustomerId: true, email: true, name: true } });
    let customerId = dbUser?.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: dbUser?.email || undefined,
        name: dbUser?.name || undefined,
        metadata: { userId: user.id },
      });
      customerId = customer.id;
      await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customerId } });
    }

    const metadata = buildSinglePaymentMetadata({
      userId: user.id,
      tenantId,
      serviceType,
      deliveryMode: r.data.deliveryMode,
      rate,
      pkg: r.pkg,
      address: r.address,
      discountMetadata: discounts.metadata,
    });

    const pi = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: 'usd',
      customer: customerId,
      // Debe coincidir con setupFutureUsage de Elements; la casilla del formulario decide si la tarjeta se guarda
      setup_future_usage: 'on_session',
      payment_method_types: ['card'],
      description: `Shipment payment — $${discounts.finalAmount.toFixed(2)}`,
      metadata,
    });

    return NextResponse.json({
      clientSecret: pi.client_secret,
      paymentIntentId: pi.id,
      amountCharged: discounts.finalAmount,
      promoDiscount: discounts.promoDiscount,
      walletUsed: discounts.walletUsed,
    });
  } catch (error: any) {
    console.error('[shipments/pay-single]', error);
    return fail(500, 'INTERNAL', error?.message || 'Error interno');
  }
}
