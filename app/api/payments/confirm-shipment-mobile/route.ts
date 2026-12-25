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

    // 🔒 El pago debe ser de este usuario y de este tipo
    if (pi.metadata.userId !== userId || pi.metadata.type !== 'SHIPMENT_PAYMENT') {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    const { shipmentId, packageIds: pkgRaw, price } = pi.metadata;
    const packageIds = pkgRaw ? pkgRaw.split(',').filter(Boolean) : [];

    const { buildAppPaymentRecord } = await import('@/lib/app-payment-record');
    const rec = await buildAppPaymentRecord({
      prisma,
      pi,
      userId,
      source: 'app_shipment',
      received: { listPrice: Number(price), shipmentId },
    });

    // 🔒 Reclamo atómico: solo una confirmación puede marcar el envío como pagado
    const claim = await prisma.consolidatedShipment.updateMany({
      where: { id: shipmentId, userId, paidAt: null, status: { not: 'PAGADO' } },
      data: {
        status: 'PAGADO',
        paidAt: new Date(),
        totalAmount:      rec.chargedUsd,
        subtotalAmount:   rec.subtotalAmount,
        processingFee:    rec.processingFee,
        amountCharged:    rec.chargedUsd,
        walletUsed:       rec.walletUsed,
        promoDiscount:    rec.promoDiscount,
        paymentBreakdown: rec.paymentBreakdown,
      },
    });
    if (claim.count === 0) {
      // Ya estaba pagado (confirmación repetida) o no existe: no se liquida nada otra vez
      const exists = await prisma.consolidatedShipment.findUnique({
        where: { id: shipmentId },
        select: { id: true, userId: true },
      });
      if (!exists || exists.userId !== userId) {
        return NextResponse.json({ message: "Shipment not found." }, { status: 404 });
      }
      return NextResponse.json({ ok: true });
    }

    if (packageIds.length > 0) {
      await prisma.package.updateMany({
        where: { id: { in: packageIds }, userId },
        data: { status: 'PAGADO' },
      });
    }

    // 🎟️💰 Restar saldo (con historial) y registrar el canje del código
    const { settleDiscounts } = await import('@/lib/payment-discounts');
    await settleDiscounts({
      userId,
      paymentIntentId: pi.id,
      metadata: pi.metadata,
      type: 'SHIPMENT_PAYMENT',
      note: `Shipment payment ${shipmentId}`,
    });

    return NextResponse.json({ ok: true });

  } catch (error: any) {
    console.error("❌ confirm-shipment-mobile:", error);
    return NextResponse.json({ message: error.message || "Server error" }, { status: 500 });
  }
}
