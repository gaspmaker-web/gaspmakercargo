import prisma from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { getRequestUser } from '@/lib/getRequestUser';
import { getTenantStripe } from '@/lib/tenant-stripe';
import { ensureStripeCustomerId } from '@/lib/stripe-customer-session';
import { buildStorageDebtQuote, buildStorageDebtMetadata } from '@/lib/storage-debt';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Cobro con tarjeta de la deuda de almacenaje. El monto lo calcula el servidor; el navegador solo dice si usa billetera.
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { useWallet } = ((await req.json().catch(() => ({}))) || {}) as any;

    const q: any = await buildStorageDebtQuote(user.id);
    if (!q.ok) return fail(q.status, q.code, q.message, { missing: q.missing });
    if (!q.packageIds.length || q.total <= 0) return fail(409, 'NOTHING_TO_PAY', 'No hay deuda de almacenaje');
    const pendingZelle = await prisma.consolidatedShipment.findFirst({
      where: { userId: user.id, serviceType: 'STORAGE_FEE', status: 'PENDIENTE_ZELLE' },
      select: { id: true },
    });
    if (pendingZelle) return fail(409, 'ZELLE_ALREADY_PENDING', 'Ya tienes un pago por Zelle pendiente de confirmación');

    const { computeDiscounts } = await import('@/lib/payment-discounts');
    const discounts = await computeDiscounts({
      userId: user.id,
      subtotal: q.total,
      promoCode: null,
      useWallet: useWallet === true,
      scope: 'STORAGE',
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

    const metadata = buildStorageDebtMetadata({
      userId: user.id,
      tenantId: q.tenantId,
      packageIds: q.packageIds,
      listPrice: q.total,
      discountMetadata: discounts.metadata,
    });

    const pi = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: 'usd',
      customer: customerId,
      setup_future_usage: 'on_session',
      payment_method_types: ['card'],
      description: `Storage debt — $${discounts.finalAmount.toFixed(2)}`,
      metadata,
    });

    return NextResponse.json({
      clientSecret: pi.client_secret,
      paymentIntentId: pi.id,
      amountCharged: discounts.finalAmount,
      walletUsed: discounts.walletUsed,
    });
  } catch (e: any) {
    console.error('[storage-debt/pay]', e);
    return fail(500, 'INTERNAL', e?.message || 'Error interno');
  }
}
