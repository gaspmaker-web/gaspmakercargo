import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getRequestUser } from '@/lib/getRequestUser';
import { buildPickupQuote } from '@/lib/pickup-quote';
import { ensureStripeCustomerSession } from '@/lib/stripe-customer-session';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Paso de pago del retiro: solo lee. Devuelve el desglose y los datos para pagar. No crea nada.
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const body: any = await req.json().catch(() => ({}));
    const q: any = await buildPickupQuote({ userId: user.id, packageIds: body?.packageIds });
    if (!q.ok) return fail(q.status, q.code, q.message, q.extra || {});

    const dbUser: any = await prisma.user.findUnique({ where: { id: user.id }, select: { suiteNo: true, walletBalance: true } });
    const zellePhone = String(q.rates?.['zelle_phone__text'] || '').trim() || null;
    const customerSessionClientSecret = q.data.free ? null : await ensureStripeCustomerSession(user.id);

    return NextResponse.json({
      ...q.data,
      zellePhone,
      suiteNo: dbUser?.suiteNo || null,
      walletBalance: Number(dbUser?.walletBalance || 0),
      customerSessionClientSecret,
    });
  } catch (e: any) {
    console.error('[warehouse-pickup/summary]', e);
    return fail(500, 'INTERNAL', e?.message || 'Error interno');
  }
}