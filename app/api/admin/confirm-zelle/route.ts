import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function POST(req: Request) {
  try {
    const { auth } = await import("@/auth");
    const prisma = (await import("@/lib/prisma")).default;

    const session = await auth();
    if (!session?.user || (session.user.role !== 'ADMIN')) {
      return NextResponse.json({ message: "No autorizado." }, { status: 401 });
    }

    const { consolidationId, amountReceived } = await req.json();

    const consolidation = await prisma.consolidatedShipment.findUnique({
      where: { id: consolidationId },
      include: { user: true }
    });

    if (!consolidation) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (consolidation.status !== 'PENDIENTE_ZELLE') return NextResponse.json({ error: "Not a Zelle payment" }, { status: 400 });

        // El admin debe escribir el monto que llegó al banco; si no coincide con lo declarado, no se confirma
    const declared = round2(Number(consolidation.totalAmount || 0));
    if (amountReceived === undefined || amountReceived === null || amountReceived === '') {
      return NextResponse.json({ error: 'AMOUNT_REQUIRED' }, { status: 400 });
    }
    const received = round2(Number(amountReceived));
    if (!(received > 0)) return NextResponse.json({ error: 'INVALID_AMOUNT' }, { status: 400 });
    if (Math.abs(received - declared) > 0.01) {
      return NextResponse.json({ error: 'AMOUNT_MISMATCH', declared, received }, { status: 409 });
    }

    // Billetera y código que se validaron al avisar el pago
    const walletUsed = round2(Number(consolidation.walletUsed || 0));
    const promoDiscount = round2(Number(consolidation.promoDiscount || 0));
    const pending: any = (consolidation.paymentBreakdown as any)?.pending || {};

    // Zelle no tiene comisión de procesamiento: subtotal = total = lo recibido
    const paymentBreakdown = {
      version: 1,
      source: 'manual_zelle',
      plan: consolidation.user?.planType === 'VIP_WHOLESALE' ? 'VIP' : 'STANDARD',
      currency: 'usd',
      received: { declaredAmount: declared, receivedAmount: received },
      charged: {
        cardUsd: 0,
        zelleUsd: received,
        walletUsd: walletUsed,
        promoUsd: promoDiscount,
        processingFee: 0,
        subtotalPaid: received,
      },
      promo: pending.promoCode ? { id: pending.promoId || null, code: pending.promoCode } : null,
      confirmedBy: session.user.id,
      confirmedAt: new Date().toISOString(),
    };

    // Confirmar pago (una sola vez). walletUsed y promoDiscount se conservan.
    const claim = await prisma.consolidatedShipment.updateMany({
      where: { id: consolidationId, status: 'PENDIENTE_ZELLE' },
      data: {
        status: 'PAGADO',
        paidAt: new Date(),
        totalAmount: received,
        subtotalAmount: received,
        processingFee: 0,
        amountCharged: received,
        paymentBreakdown,
      },
    });
    if (claim.count === 0) return NextResponse.json({ success: true }); // ya estaba confirmado

    // Paquete suelto pagado por Zelle desde el modal de un paquete: pasa a despacho igual que con tarjeta.
    // Solo si es un único paquete que nunca se procesó (las facturas de consolidación no entran aquí).
    try {
      const singlePkgs = await prisma.package.findMany({
        where: { consolidatedShipmentId: consolidationId },
        select: { id: true, status: true },
      });
      if (consolidation.serviceType !== 'PICKUP' && singlePkgs.length === 1 && ['RECIBIDO_MIAMI', 'EN_ALMACEN'].includes(singlePkgs[0].status)) {
        await prisma.$transaction([
          prisma.consolidatedShipment.update({ where: { id: consolidationId }, data: { status: 'EN_PROCESO_ENVIO' } }),
          prisma.package.update({
            where: { id: singlePkgs[0].id },
            data: {
              status: 'EN_PROCESO_ENVIO',
              stripePaymentId: `zelle:${consolidationId}`,
              shippingTotalPaid: received,
              selectedCourier: consolidation.selectedCourier,
              courierService: consolidation.courierService,
              easypostRateId: consolidation.easypostRateId,
              easypostShipmentId: consolidation.easypostShipmentId,
              shippingAddress: consolidation.shippingAddress,
            },
          }),
        ]);
      }
    } catch (e) {
      console.error('[confirm-zelle] no se pudo pasar el paquete suelto a despacho', consolidationId, e);
    }

    // Deuda de almacenaje pagada por Zelle: se liberan los paquetes guardados al avisar el pago.
    // consolidation se leyó antes de confirmar, así que aún trae la lista original.
    if (consolidation.serviceType === 'STORAGE_FEE') {
      try {
        const ids: string[] = Array.isArray((consolidation.paymentBreakdown as any)?.storagePackageIds)
          ? (consolidation.paymentBreakdown as any).storagePackageIds
          : [];
        if (ids.length) {
          await prisma.package.updateMany({
            where: { id: { in: ids }, userId: consolidation.userId },
            data: { storageDebt: 0, storagePaidUntil: new Date() },
          });
        } else {
          console.error('[confirm-zelle] STORAGE_FEE sin paquetes guardados', consolidationId);
        }
      } catch (e) {
        console.error('[confirm-zelle] no se pudieron liberar los paquetes de la deuda', consolidationId, e);
      }
    }

    // Retiro en bodega pagado por Zelle: los paquetes pasan a esperar el retiro, igual que al pagar con tarjeta.
    // Solo toca paquetes que siguen en bodega; los retiros viejos (ya en PENDIENTE_RETIRO) no cambian.
    if (consolidation.serviceType === 'PICKUP') {
      try {
        await prisma.package.updateMany({
          where: { consolidatedShipmentId: consolidationId, status: { in: ['RECIBIDO_MIAMI', 'EN_ALMACEN'] } },
          data: {
            status: 'PENDIENTE_RETIRO',
            selectedCourier: 'CLIENTE_RETIRO',
            courierService: consolidation.courierService,
            storageDebt: 0,
            storagePaidUntil: new Date(),
          },
        });
      } catch (e) {
        console.error('[confirm-zelle] no se pudo dejar el retiro en espera', consolidationId, e);
      }
    }

    // 💰🎟️ Cerrar billetera + historial y canje del código
    const walletShortfall = walletUsed > 0 && Number(consolidation.user?.walletBalance || 0) < walletUsed;
    const { settleDiscounts } = await import('@/lib/payment-discounts');
    await settleDiscounts({
      userId: consolidation.userId,
      paymentIntentId: `zelle:${consolidationId}`,
      metadata: {
        walletUsed: String(walletUsed),
        promoId: String(pending.promoId || ''),
        promoDiscount: String(promoDiscount),
      },
      type: 'ZELLE_PAYMENT',
      note: `Zelle payment ${consolidationId}`,
    });

    if (walletShortfall) {
      const admins = await prisma.user.findMany({ where: { role: 'ADMIN' }, select: { id: true } });
      await Promise.all(admins.map(a =>
        prisma.notification.create({
          data: {
            userId: a.id,
            title: '⚠️ Wallet shortfall on Zelle payment',
            message: `${consolidation.user?.email}: wallet no longer covers $${walletUsed.toFixed(2)} for ${consolidation.gmcShipmentNumber}. The payment was confirmed; the wallet was NOT deducted. Review it.`,
            type: 'INFO',
            href: '/dashboard-admin/consolidaciones',
          },
        })
      ));
    }

    // Notificar al cliente
    await prisma.notification.create({
      data: {
        userId: consolidation.userId,
        title: '✅ Zelle Payment Confirmed',
        message: `Your Zelle payment of $${received.toFixed(2)} has been confirmed.`,
        type: 'INFO',
        href: '/dashboard-cliente/pagar-facturas'
      }
    });

    return NextResponse.json({ success: true, walletShortfall });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}