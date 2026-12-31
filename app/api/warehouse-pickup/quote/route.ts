import { NextResponse } from 'next/server';
import { getRequestUser } from '@/lib/getRequestUser';
import { buildPickupQuote } from '@/lib/pickup-quote';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Cotiza el retiro en bodega (almacenaje + manejo). Solo lee: no crea nada.
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const body: any = await req.json().catch(() => ({}));
    const r: any = await buildPickupQuote({ userId: user.id, packageIds: body?.packageIds });
    if (!r.ok) return fail(r.status, r.code, r.message, r.extra || {});
    return NextResponse.json(r.data);
  } catch (e) {
    console.error('[warehouse-pickup/quote]', e);
    return fail(500, 'SERVER_ERROR', 'Error del servidor');
  }
}