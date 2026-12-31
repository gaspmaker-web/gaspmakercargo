import { NextResponse } from "next/server";
import { getRequestUser } from '@/lib/getRequestUser';
import { buildSingleQuote } from '@/lib/single-quote';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Cotización de UN paquete. El cálculo vive en lib/single-quote.ts (lo comparte con el pago).
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const body = await req.json();
    const { packageId, serviceType, shippingAddressId } = body || {};
    if (!packageId || !shippingAddressId) return fail(400, 'MISSING_DATA', 'Faltan datos requeridos');
    if (serviceType !== 'AERIAL' && serviceType !== 'OCEAN') {
      return fail(400, 'UNSUPPORTED_SERVICE', 'Servicio no soportado en esta cotización');
    }

    const result = await buildSingleQuote({ userId: user.id, packageId, serviceType, shippingAddressId, baseUrl: req.url });
    if (!result.ok) {
      const err = result as { ok: false; status: number; code: string; message: string; extra: Record<string, any> };
      return fail(err.status, err.code, err.message, err.extra);
    }
    return NextResponse.json(result.data);
  } catch (error: any) {
    console.error('[shipments/quote]', error);
    return fail(500, 'INTERNAL', error?.message || 'Error interno');
  }
}
