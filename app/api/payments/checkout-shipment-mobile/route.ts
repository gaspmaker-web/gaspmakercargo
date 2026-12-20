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

    const { shipmentId, amountNet, packageIds, promoCode, useWallet } = await req.json();

    if (!shipmentId) {
      return NextResponse.json({ message: "Missing required fields." }, { status: 400 });
    }

    // 🔒 El monto sale de la base de datos, no de lo que mande el cliente
    const shipment = await prisma.consolidatedShipment.findUnique({
      where: { id: shipmentId },
      select: { id: true, userId: true, status: true, paidAt: true, totalAmount: true },
    });
    if (!shipment || shipment.userId !== userId) {
      return NextResponse.json({ message: "Shipment not found." }, { status: 404 });
    }
    if (shipment.paidAt || shipment.status === 'PAGADO') {
      return NextResponse.json({ message: "Shipment already paid." }, { status: 409 });
    }

    const price = Number(shipment.totalAmount);
    if (!(price > 0)) {
      return NextResponse.json({ message: "Shipment has no amount to pay." }, { status: 400 });
    }
    if (amountNet && Math.abs(Number(amountNet) - price) > 0.01) {
      console.warn(`⚠️ checkout-shipment-mobile: la app envió ${amountNet} pero el envío ${shipmentId} vale ${price}. Se usa el de la base de datos.`);
    }

    // 🔒 Los paquetes deben ser del usuario
    const ids: string[] = Array.isArray(packageIds) ? packageIds.filter((x: any) => typeof x === 'string') : [];
    if (ids.length > 0) {
      const own = await prisma.package.count({ where: { id: { in: ids }, userId } });
      if (own !== ids.length) {
        return NextResponse.json({ message: "Invalid packages." }, { status: 403 });
      }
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
      description: `Shipment payment — $${discounts.finalAmount.toFixed(2)}`,
      metadata: {
        type:       'SHIPMENT_PAYMENT',
        shipmentId,
        userId,
        packageIds: ids.join(','),
        price:      String(price),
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
    console.error("❌ checkout-shipment-mobile:", error);
    return NextResponse.json({ message: error.message || "Server error" }, { status: 500 });
  }
}
