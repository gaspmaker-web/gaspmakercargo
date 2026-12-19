import { NextResponse } from "next/server";

export const dynamic = 'force-dynamic';

const round2 = (n: number) => Math.round(n * 100) / 100;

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

    const basePrice = round2(Number(price));
    if (!(basePrice > 0)) {
      return NextResponse.json({ message: "Invalid price." }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { stripeCustomerId: true, email: true, name: true, walletBalance: true }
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

    // 🎟️ Código promocional (validado en el servidor)
    let promoId = '';
    let promoCodeUsed = '';
    let promoDiscount = 0;
    if (promoCode) {
      const { checkPromo, getCurrentTenantId } = await import('@/lib/promo');
      const promoResult = await checkPromo({
        code: String(promoCode),
        userId,
        subtotal: basePrice,
        tenantId: await getCurrentTenantId(),
      });
      if (!promoResult.ok) {
        return NextResponse.json({ message: (promoResult as { ok: false; reason: string }).reason }, { status: 400 });
      }
      promoId = promoResult.promoId;
      promoCodeUsed = promoResult.code;
      promoDiscount = round2(promoResult.discount);
    }

    // 💰 Saldo de la billetera (se lee de la base, nunca del cliente)
    let walletUsed = 0;
    const balance = Number(user?.walletBalance || 0);
    if (useWallet === true && balance > 0) {
      walletUsed = round2(Math.max(0, Math.min(balance, basePrice - promoDiscount - 0.50)));
    }

    const finalAmount = round2(basePrice - promoDiscount - walletUsed);
    const amountCents = Math.round(finalAmount * 100);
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
        promoId,
        promoCode:       promoCodeUsed,
        promoDiscount:   String(promoDiscount),
        walletUsed:      String(walletUsed),
        amountCharged:   String(finalAmount),
      },
    });

    return NextResponse.json({
      clientSecret:    pi.client_secret,
      paymentIntentId: pi.id,
      ephemeralKey:    ephemeralKeyObj.secret,
      customerId,
      amountCharged:   finalAmount,
      promoDiscount,
      walletUsed,
    });

  } catch (error: any) {
    console.error("❌ checkout-quote-mobile:", error);
    return NextResponse.json({ message: error.message || "Server error" }, { status: 500 });
  }
}
