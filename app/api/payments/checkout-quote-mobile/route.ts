import { NextResponse } from "next/server";

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const { auth } = await import("@/auth");
    const prisma = (await import("@/lib/prisma")).default;
    const Stripe = (await import("stripe")).default;

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string, {
      apiVersion: '2024-06-20' as any,
    });

    const session = await auth();
    let userId = session?.user?.id;

    if (!userId) {
      const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');
      if (authHeader?.startsWith('Bearer ')) {
        const { jwtVerify } = await import("jose");
        const tk = authHeader.slice(7);
        const secret = new TextEncoder().encode(process.env.NEXTAUTH_SECRET || "secret");
        try {
          const { payload } = await jwtVerify(tk, secret);
          userId = (payload as any).id || (payload as any).userId;
        } catch {}
      }
    }
    if (!userId) return NextResponse.json({ message: "No autorizado" }, { status: 401 });

    const { consolidationId, carrier, service, price, packageIds, promoCode, useWallet } = await req.json();

    if (!consolidationId || !carrier || !service || !price) {
      return NextResponse.json({ message: "Missing required fields." }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { stripeCustomerId: true, email: true, name: true }
    });

    let customerId = user?.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user?.email || undefined,
        name:  user?.name  || undefined,
        metadata: { userId },
      });
      customerId = customer.id;
      await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: customerId } });
    }

    // 🎟️💰 Descuentos (código + saldo), siempre validados en el servidor
    const { computeDiscounts } = await import('@/lib/payment-discounts');
    const discounts = await computeDiscounts({
      userId,
      subtotal: price,
      promoCode,
      useWallet: useWallet === true,
      scope: 'SHIPPING',
      feeIncluded: true,
    });
    if (!discounts.ok) {
      const err = discounts as { ok: false; status: number; message: string };
      return NextResponse.json({ message: err.message }, { status: err.status });
    }

    const amountCents = Math.round(discounts.finalAmount * 100);
    if (amountCents < 50) return NextResponse.json({ message: "Amount too low." }, { status: 400 });

    const ephemeralKeyObj = await stripe.ephemeralKeys.create(
      { customer: customerId },
      { apiVersion: '2024-06-20' }
    );

    const pi = await stripe.paymentIntents.create({
      amount:      amountCents,
      currency:    'usd',
      customer:    customerId,
      description: `Shipment quote — ${carrier} ${service}`,
      metadata: {
        type:            'CONSOLIDATION_QUOTE',
        consolidationId,
        carrier,
        service,
        price:           String(price),
        userId,
        packageCount:    String(Array.isArray(packageIds) ? packageIds.length : 0),
        ...discounts.metadata,
      },
    });

    return NextResponse.json({
      clientSecret:    pi.client_secret,
      paymentIntentId: pi.id,
      ephemeralKey:    ephemeralKeyObj.secret,
      customerId,
      amountCharged:   discounts.finalAmount,
      promoDiscount:   discounts.promoDiscount,
      walletUsed:      discounts.walletUsed,
    });

  } catch (error: any) {
    console.error("❌ checkout-quote-mobile:", error);
    return NextResponse.json({ message: error.message || "Server error" }, { status: 500 });
  }
}
