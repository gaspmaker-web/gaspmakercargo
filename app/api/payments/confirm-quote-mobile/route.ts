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

    const { consolidationId, carrier, service, price } = pi.metadata;

    // Lo que realmente se cobró (Stripe es la fuente) y lo que calculó el servidor al crear el pago
    const chargedUsd    = Math.round(pi.amount) / 100;
    const walletUsed    = Number(pi.metadata.walletUsed || 0);
    const promoDiscount = Number(pi.metadata.promoDiscount || 0);

    // Separar subtotal y comisión con las tarifas de la base (sin valores escritos a mano).
    // El pago ya se cobró: si falta una tarifa NO se detiene la confirmación, se deja la comisión vacía.
    let processingFee: number | undefined;
    let subtotalPaid: number | undefined;
    let planName = 'STANDARD';
    let ratesUsed: Record<string, any> = {};
    try {
      const { getCurrentTenantId } = await import('@/lib/promo');
      const { getTenantRates } = await import('@/lib/tenant-rates');
      const { splitCardCharge } = await import('@/lib/payment-breakdown');
      const tenantId = await getCurrentTenantId();
      const tenantRates: any = tenantId ? await getTenantRates(tenantId) : {};
      const payer = await prisma.user.findUnique({ where: { id: userId }, select: { planType: true } });
      const isVip = payer?.planType === 'VIP_WHOLESALE';
      planName = isVip ? 'VIP' : 'STANDARD';
      const split: any = splitCardCharge({ cardChargeUsd: chargedUsd, isVip, tenantRates });
      if (split.ok) {
        processingFee = split.result.processingFee;
        subtotalPaid = split.result.subtotalPaid;
        ratesUsed = {
          processing_fee_pct: tenantRates['processing_fee_pct'],
          processing_fee_vip_pct: tenantRates['processing_fee_vip_pct'],
          stripe_fixed_fee: tenantRates['stripe_fixed_fee'],
        };
      } else {
        console.error(`⚠️ confirm-quote-mobile: faltan tarifas (${(split.missing || []).join(', ')}) pi=${pi.id}. Se confirma sin desglose de comisión.`);
      }
    } catch (rateErr) {
      console.error('⚠️ confirm-quote-mobile: no se pudo calcular el desglose', rateErr);
    }

    const paymentBreakdown = {
      version: 1,
      source: 'app_quote',
      plan: planName,
      paymentIntentId: pi.id,
      currency: pi.currency,
      amountInCents: pi.amount,
      received: { listPrice: parseFloat(price), carrier, service },
      charged: {
        cardUsd: chargedUsd,
        walletUsd: walletUsed,
        promoUsd: promoDiscount,
        processingFee: processingFee ?? null,
        subtotalPaid: subtotalPaid ?? null,
      },
      promo: pi.metadata.promoCode ? { id: pi.metadata.promoId || null, code: pi.metadata.promoCode } : null,
      ratesUsed,
    };

    // Reclamo atómico: solo la primera confirmación ejecuta los efectos
    const claim = await prisma.consolidatedShipment.updateMany({
      where: { id: consolidationId, status: { not: 'PAGADO' } },
      data: {
        selectedCourier: carrier,
        courierService:  service,
        totalAmount:     chargedUsd,
        subtotalAmount:  subtotalPaid,
        processingFee:   processingFee,
        amountCharged:   chargedUsd,
        walletUsed:      walletUsed,
        promoDiscount:   promoDiscount,
        paymentBreakdown,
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

    // 💰🎟️ Cerrar descuentos: saldo + historial + canje del código
    const { settleDiscounts } = await import('@/lib/payment-discounts');
    await settleDiscounts({
      userId,
      paymentIntentId: pi.id,
      metadata: pi.metadata as Record<string, string>,
      type: 'QUOTE_PAYMENT',
      note: `Quote payment ${consolidationId}`,
    });

    return NextResponse.json({ ok: true });

  } catch (error: any) {
    console.error("❌ confirm-quote-mobile:", error);
    return NextResponse.json({ message: error.message || "Server error" }, { status: 500 });
  }
}
