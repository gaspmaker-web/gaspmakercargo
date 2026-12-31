import { NextResponse } from 'next/server';
import { getRequestUser } from '@/lib/getRequestUser';
import { getTenantStripe } from '@/lib/tenant-stripe';
import { buildPickupQuote } from '@/lib/pickup-quote';
import { ensureStripeCustomerId } from '@/lib/stripe-customer-session';
import { buildPickupPaymentMetadata, checkSlot } from '@/lib/warehouse-pickup-payment';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Cobro con tarjeta del retiro en bodega. El precio, el código y la billetera los calcula el servidor.
// No se crea nada aquí: el retiro nace cuando el pago se confirma (confirm o webhook).
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { packageIds, scheduledDate, scheduledTime, promoCode, useWallet } = ((await req.json().catch(() => ({}))) || {}) as any;

    const q: any = await buildPickupQuote({ userId: user.id, packageIds });
    if (!q.ok) return fail(q.status, q.code, q.message, q.extra || {});

    const slot: any = checkSlot(q.rates, scheduledDate, scheduledTime);
    if (!slot.ok) return fail(slot.status, slot.code, slot.message, slot.extra || {});

    if (q.data.free) return fail(409, 'NOTHING_TO_PAY', 'No hay nada que cobrar en este retiro');

    const { computeDiscounts } = await import('@/lib/payment-discounts');
    // El retiro no lleva comisión de procesamiento (igual que la app)
    const discounts = await computeDiscounts({
      userId: user.id,
      subtotal: q.data.grandTotal,
      promoCode: promoCode || null,
      useWallet: useWallet === true,
      scope: 'PICKUP',
      feeIncluded: false,
    });
    if (!discounts.ok) {
      const err = discounts as { ok: false; status: number; message: string };
      return fail(err.status, 'DISCOUNT_ERROR', err.message);
    }

    const amountCents = Math.round(discounts.finalAmount * 100);
    if (amountCents < 50) return fail(400, 'AMOUNT_TOO_LOW', 'Amount too low.');

    const stripe = await getTenantStripe(process.env.TENANT_SLUG || 'gaspmaker');
    const customerId = await ensureStripeCustomerId(user.id);

    const metadata = buildPickupPaymentMetadata({
      userId: user.id,
      tenantId: q.tenantId,
      packageIds: q.data.packageIds,
      scheduledDate,
      scheduledTime,
      listPrice: q.data.grandTotal,
      discountMetadata: discounts.metadata,
    });

    const pi = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: 'usd',
      customer: customerId,
      // Debe coincidir con setupFutureUsage de Elements; la casilla del formulario decide si la tarjeta se guarda
      setup_future_usage: 'on_session',
      payment_method_types: ['card'],
      description: `Warehouse pickup — $${discounts.finalAmount.toFixed(2)}`,
      metadata,
    });

    return NextResponse.json({
      clientSecret: pi.client_secret,
      paymentIntentId: pi.id,
      amountCharged: discounts.finalAmount,
      promoDiscount: discounts.promoDiscount,
      walletUsed: discounts.walletUsed,
    });
  } catch (e: any) {
    console.error('[warehouse-pickup/pay]', e);
    return fail(500, 'INTERNAL', e?.message || 'Error interno');
  }
}