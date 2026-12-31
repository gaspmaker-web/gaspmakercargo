import { NextResponse } from 'next/server';
import { getRequestUser } from '@/lib/getRequestUser';
import { buildPickupQuote } from '@/lib/pickup-quote';
import { checkSlot, finalizeFreePickup } from '@/lib/warehouse-pickup-payment';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Retiro sin nada que cobrar (por ejemplo, solo documentos). Solo se acepta si el servidor calcula total cero.
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { packageIds, scheduledDate, scheduledTime } = ((await req.json().catch(() => ({}))) || {}) as any;

    const q: any = await buildPickupQuote({ userId: user.id, packageIds });
    if (!q.ok) return fail(q.status, q.code, q.message, q.extra || {});

    const slot: any = checkSlot(q.rates, scheduledDate, scheduledTime);
    if (!slot.ok) return fail(slot.status, slot.code, slot.message, slot.extra || {});

    if (!q.data.free) return fail(409, 'PAYMENT_REQUIRED', 'Este retiro tiene un costo y requiere pago');

    const done: any = await finalizeFreePickup({
      userId: user.id,
      tenantId: q.tenantId,
      packageIds: q.data.packageIds,
      scheduledDate,
      scheduledTime,
    });
    if (!done.ok) return fail(done.status, done.code, done.message);
    return NextResponse.json({ success: true, shipmentId: done.shipmentId });
  } catch (e: any) {
    console.error('[warehouse-pickup/free]', e);
    return fail(500, 'INTERNAL', e?.message || 'Error interno');
  }
}