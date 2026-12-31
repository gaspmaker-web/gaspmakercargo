import { NextResponse } from 'next/server';
import { getRequestUser } from '@/lib/getRequestUser';
import { getTenantStripe } from '@/lib/tenant-stripe';
import { finalizeWarehousePickupPayment } from '@/lib/warehouse-pickup-payment';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Confirma el retiro después de que Stripe cobró. Si esta llamada no llega, el webhook hace lo mismo.
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { paymentIntentId } = ((await req.json().catch(() => ({}))) || {}) as any;
    if (!paymentIntentId || typeof paymentIntentId !== 'string') return fail(400, 'MISSING_DATA', 'Falta el pago');

    const stripe = await getTenantStripe(process.env.TENANT_SLUG || 'gaspmaker');
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (pi.metadata?.userId !== user.id) return fail(403, 'INVALID_PAYMENT', 'Pago no válido');

    const done: any = await finalizeWarehousePickupPayment(pi, 'confirm');
    if (!done.ok) return fail(done.status, done.code, done.message);
    return NextResponse.json({ success: true, shipmentId: done.shipmentId });
  } catch (e: any) {
    console.error('[warehouse-pickup/confirm]', e);
    return fail(500, 'INTERNAL', e?.message || 'Error interno');
  }
}