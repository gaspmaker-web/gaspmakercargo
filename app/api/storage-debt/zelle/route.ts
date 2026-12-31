import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getRequestUser } from '@/lib/getRequestUser';
import { buildStorageDebtQuote } from '@/lib/storage-debt';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Borra el registro si algo falla antes de que quede bien guardado (no hay paquetes conectados ni dinero movido)
async function discard(id: string) {
  try {
    await prisma.consolidatedShipment.deleteMany({ where: { id, status: { in: ['PENDIENTE_PAGO', 'PENDIENTE_ZELLE'] } } });
  } catch (e) {
    console.error('[storage-debt/zelle] no se pudo limpiar el registro', id, e);
  }
}

// El cliente avisa que envió el Zelle de su deuda de almacenaje. El monto lo calcula el servidor.
// Los paquetes se liberan cuando el admin confirma el dinero (admin/confirm-zelle).
export async function POST(req: Request) {
  let createdId: string | null = null;
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { useWallet, expectedAmount } = ((await req.json().catch(() => ({}))) || {}) as any;

    const q: any = await buildStorageDebtQuote(user.id);
    if (!q.ok) return fail(q.status, q.code, q.message, { missing: q.missing });
    if (!q.packageIds.length || q.total <= 0) return fail(409, 'NOTHING_TO_PAY', 'No hay deuda de almacenaje');
    if (!String(q.rates?.['zelle_phone__text'] || '').trim()) return fail(422, 'ZELLE_NOT_AVAILABLE', 'Zelle no está disponible');

    const pending = await prisma.consolidatedShipment.findFirst({
      where: { userId: user.id, serviceType: 'STORAGE_FEE', status: 'PENDIENTE_ZELLE' },
      select: { id: true },
    });
    if (pending) return fail(409, 'ZELLE_ALREADY_PENDING', 'Ya tienes un pago por Zelle pendiente de confirmación');

    const shipment = await prisma.consolidatedShipment.create({
      data: {
        userId: user.id,
        tenant_id: q.tenantId,
        gmcShipmentNumber: `STORAGE-${Math.floor(100000 + Math.random() * 900000)}`,
        status: 'PENDIENTE_PAGO',
        destinationCountryCode: 'USA',
        serviceType: 'STORAGE_FEE',
        courierService: 'Storage fee',
        totalAmount: q.total,
        subtotalAmount: q.total,
        processingFee: 0,
      },
    });
    createdId = shipment.id;

    const { POST: zellePost } = await import('@/app/api/payments/zelle-pending/route');
    const zr = await zellePost(new Request(new URL('/api/payments/zelle-pending', req.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        billIds: [shipment.id],
        subtotal: q.total,
        expectedAmount,
        useWallet: useWallet === true,
        scope: 'STORAGE',
      }),
    }));
    const zd: any = await zr.json().catch(() => ({}));
    if (!zr.ok) {
      await discard(shipment.id);
      createdId = null;
      return fail(zr.status, 'ZELLE_FAILED', zd?.error || 'No se pudo registrar el Zelle', { amountDue: zd?.amountDue });
    }

    // zelle-pending reescribe paymentBreakdown: los paquetes a liberar se guardan después
    const cur: any = await prisma.consolidatedShipment.findUnique({ where: { id: shipment.id }, select: { paymentBreakdown: true } });
    await prisma.consolidatedShipment.update({
      where: { id: shipment.id },
      data: { paymentBreakdown: { ...((cur?.paymentBreakdown as any) || {}), storagePackageIds: q.packageIds } },
    });
    createdId = null;
    return NextResponse.json({ success: true, shipmentId: shipment.id, amountDue: zd?.amountDue });
  } catch (e: any) {
    if (createdId) await discard(createdId);
    console.error('[storage-debt/zelle]', e);
    return fail(500, 'INTERNAL', e?.message || 'Error interno');
  }
}
