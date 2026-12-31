import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getRequestUser } from '@/lib/getRequestUser';
import { buildStorageDebtQuote } from '@/lib/storage-debt';
import { ensureStripeCustomerSession } from '@/lib/stripe-customer-session';

export const dynamic = 'force-dynamic';

// Solo lee: paquetes bloqueados del cliente y lo que deben de almacenaje.
// Con ?session=1 (al abrir el modal de pago) también devuelve la billetera y la sesión de Stripe.
export async function GET(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return NextResponse.json({ code: 'UNAUTHORIZED', message: 'No autorizado' }, { status: 401 });
    const q: any = await buildStorageDebtQuote(user.id);
    if (!q.ok) return NextResponse.json({ code: q.code, message: q.message, missing: q.missing }, { status: q.status });

    const body: any = { packageIds: q.packageIds, lines: q.lines, total: q.total };
    if (new URL(req.url).searchParams.get('session') === '1' && q.total > 0) {
      const dbUser: any = await prisma.user.findUnique({ where: { id: user.id }, select: { walletBalance: true, suiteNo: true } });
      body.walletBalance = Number(dbUser?.walletBalance || 0);
      body.customerSessionClientSecret = await ensureStripeCustomerSession(user.id);
      body.suiteNo = dbUser?.suiteNo || null;
      body.zellePhone = String(q.rates?.['zelle_phone__text'] || '').trim() || null;
      body.zellePending = !!(await prisma.consolidatedShipment.findFirst({
        where: { userId: user.id, serviceType: 'STORAGE_FEE', status: 'PENDIENTE_ZELLE' },
        select: { id: true },
      }));
    }
    return NextResponse.json(body);
  } catch (e: any) {
    console.error('[storage-debt/quote]', e);
    return NextResponse.json({ code: 'INTERNAL', message: e?.message || 'Error interno' }, { status: 500 });
  }
}
