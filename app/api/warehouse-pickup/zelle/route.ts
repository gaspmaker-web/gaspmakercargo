import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getRequestUser } from '@/lib/getRequestUser';
import { buildPickupQuote } from '@/lib/pickup-quote';
import { checkSlot } from '@/lib/warehouse-pickup-payment';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Si algo falla después de crear el registro, se borra para no dejar basura (solo si sigue sin pagar)
async function discard(id: string) {
  try {
    await prisma.$transaction(async (tx: any) => {
      const s = await tx.consolidatedShipment.findUnique({ where: { id }, select: { status: true } });
      if (!s || s.status !== 'PENDIENTE_PAGO') return;
      await tx.package.updateMany({ where: { consolidatedShipmentId: id }, data: { consolidatedShipmentId: null } });
      await tx.consolidatedShipment.delete({ where: { id } });
    });
  } catch (e) {
    console.error('[warehouse-pickup/zelle] no se pudo limpiar el registro', id, e);
  }
}

// El cliente avisa que envió el Zelle de su retiro. El cálculo de billetera, código y avisos es el de
// zelle-pending (una sola lógica). Los paquetes pasan a esperar el retiro cuando el admin confirma el dinero.
export async function POST(req: Request) {
  let createdId: string | null = null;
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { packageIds, scheduledDate, scheduledTime, promoCode, useWallet, expectedAmount } = ((await req.json().catch(() => ({}))) || {}) as any;

    const q: any = await buildPickupQuote({ userId: user.id, packageIds });
    if (!q.ok) return fail(q.status, q.code, q.message, q.extra || {});

    const slot: any = checkSlot(q.rates, scheduledDate, scheduledTime);
    if (!slot.ok) return fail(slot.status, slot.code, slot.message, slot.extra || {});

    if (q.data.free) return fail(409, 'NOTHING_TO_PAY', 'No hay nada que cobrar en este retiro');
    if (!String(q.rates?.['zelle_phone__text'] || '').trim()) return fail(422, 'ZELLE_NOT_AVAILABLE', 'Zelle no está disponible');

    const cita = `Cita: ${scheduledDate} ${scheduledTime}`;
    const total = q.data.grandTotal;
    const shipment = await prisma.consolidatedShipment.create({
      data: {
        userId: user.id,
        tenant_id: q.tenantId,
        gmcShipmentNumber: `PICKUP-${Math.floor(100000 + Math.random() * 900000)}`,
        status: 'PENDIENTE_PAGO',
        destinationCountryCode: 'USA',
        serviceType: 'PICKUP',
        courierService: cita,
        totalAmount: total,
        subtotalAmount: total,
        processingFee: 0,
        weightLbs: q.packages.reduce((acc: number, p: any) => acc + (Number(p.weightLbs) || 0), 0),
        packages: { connect: q.data.packageIds.map((id: string) => ({ id })) },
      },
    });
    createdId = shipment.id;

    const { POST: zellePost } = await import('@/app/api/payments/zelle-pending/route');
    const zr = await zellePost(new Request(new URL('/api/payments/zelle-pending', req.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        billIds: [shipment.id],
        subtotal: total,
        expectedAmount,
        promoCode: promoCode || undefined,
        useWallet: useWallet === true,
        selectedCourier: 'CLIENTE_RETIRO',
        courierService: cita,
        scope: 'PICKUP',
      }),
    }));
    const zd: any = await zr.json().catch(() => ({}));
    if (!zr.ok) {
      await discard(shipment.id);
      createdId = null;
      return fail(zr.status, 'ZELLE_FAILED', zd?.error || 'No se pudo registrar el Zelle', { amountDue: zd?.amountDue });
    }
    createdId = null;
    return NextResponse.json({ success: true, shipmentId: shipment.id, amountDue: zd?.amountDue });
  } catch (e: any) {
    if (createdId) await discard(createdId);
    console.error('[warehouse-pickup/zelle]', e);
    return fail(500, 'INTERNAL', e?.message || 'Error interno');
  }
}