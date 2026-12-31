import { NextResponse } from 'next/server';
import { getRequestUser } from '@/lib/getRequestUser';
import { getTenantStripe } from '@/lib/tenant-stripe';
import { finalizeSingleShipmentPayment } from '@/lib/single-shipment-payment';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string) =>
  NextResponse.json({ code, message }, { status });

// Confirma el pago de un paquete y crea el envío. Si el webhook llega primero, devuelve ese mismo envío.
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { paymentIntentId } = (await req.json()) || {};
    if (!paymentIntentId || typeof paymentIntentId !== 'string') return fail(400, 'MISSING_DATA', 'Faltan datos requeridos');

    const stripe = await getTenantStripe(process.env.TENANT_SLUG || 'gaspmaker');
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (pi.metadata?.userId !== user.id) return fail(403, 'FORBIDDEN', 'Pago no válido');

    const result = await finalizeSingleShipmentPayment(pi, 'confirm');
    if (!result.ok) {
      const err = result as { ok: false; status: number; code: string; message: string };
      return fail(err.status, err.code, err.message);
    }
    return NextResponse.json({ success: true, shipmentId: result.shipmentId });
  } catch (error: any) {
    console.error('[shipments/confirm-single]', error);
    return fail(500, 'INTERNAL', error?.message || 'Error interno');
  }
}
