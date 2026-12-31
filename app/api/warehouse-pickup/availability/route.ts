import { NextResponse } from 'next/server';
import { getRequestUser } from '@/lib/getRequestUser';
import { loadTenantRates } from '@/lib/pickup-quote';
import { buildPickupSchedule } from '@/lib/warehouse-schedule';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Días y horas disponibles para retirar en la bodega. Solo lee.
export async function GET(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { rates } = await loadTenantRates();
    const r: any = buildPickupSchedule(rates);
    if (!r.ok) return fail(500, r.code, r.message, { missing: r.missing });
    return NextResponse.json(r.schedule);
  } catch (e) {
    console.error('[warehouse-pickup/availability]', e);
    return fail(500, 'SERVER_ERROR', 'Error del servidor');
  }
}