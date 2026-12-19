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

    const { paymentIntentId } = await req.json();
    if (!paymentIntentId) return NextResponse.json({ message: "Missing paymentIntentId" }, { status: 400 });

    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (pi.status !== 'succeeded') {
      return NextResponse.json({ message: "Payment not completed" }, { status: 400 });
    }

    // El pago debe pertenecer al usuario que lo confirma
    if (pi.metadata.userId && pi.metadata.userId !== userId) {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    const { consolidationId, carrier, service, price, promoId, promoDiscount, walletUsed } = pi.metadata;

    // Reclamo atómico: solo la primera confirmación ejecuta los efectos (saldo, canje de código)
    const claim = await prisma.consolidatedShipment.updateMany({
      where: { id: consolidationId, status: { not: 'PAGADO' } },
      data: {
        selectedCourier: carrier,
        courierService:  service,
        totalAmount:     parseFloat(price),
        status:          'PAGADO',
        paidAt:          new Date(),
      },
    });

    if (claim.count === 0) {
      const exists = await prisma.consolidatedShipment.findUnique({
        where: { id: consolidationId },
        select: { id: true },
      });
      if (!exists) return NextResponse.json({ message: "Shipment not found" }, { status: 404 });
      return NextResponse.json({ ok: true }); // ya estaba confirmado
    }

    // 💰 Restar saldo usado + dejar rastro en el historial
    const walletUsedNum = Number(walletUsed || 0);
    if (walletUsedNum > 0) {
      const dec = await prisma.user.updateMany({
        where: { id: userId, walletBalance: { gte: walletUsedNum } },
        data: { walletBalance: { decrement: walletUsedNum } },
      });
      if (dec.count === 0) {
        console.error(`⚠️ confirm-quote-mobile: saldo insuficiente al confirmar. user=${userId} pi=${pi.id} walletUsed=${walletUsedNum}`);
      } else {
        await prisma.walletTransaction.create({
          data: {
            userId,
            amount: -walletUsedNum,
            type: 'QUOTE_PAYMENT',
            reference: pi.id,
            note: `Quote payment ${consolidationId}`,
          },
        });
      }
    }

    // 🎟️ Registrar el uso del código (solo después de cobrar con éxito)
    if (promoId) {
      try {
        const { recordRedemption } = await import('@/lib/promo');
        await recordRedemption({
          promoId,
          userId,
          amount: Number(promoDiscount || 0),
          invoiceRef: pi.id,
        });
      } catch (promoErr) {
        console.error('⚠️ Cobro exitoso pero no se pudo registrar el promo code:', promoErr);
      }
    }

    return NextResponse.json({ ok: true });

  } catch (error: any) {
    console.error("❌ confirm-quote-mobile:", error);
    return NextResponse.json({ message: error.message || "Server error" }, { status: 500 });
  }
}
