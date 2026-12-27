import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Tarifas que necesita la pantalla de consolidación. Solo lectura, ADMIN y WAREHOUSE.
// No hay valores de respaldo: si falta alguna, responde 500 y nombra cuáles.
const REQUIRED_RATES = [
  'hazmat_prep_fee',
  'hazmat_shipping_line_fee',
  'air_hazmat_fee',
  'eei_fee',
  'container_eh',
  'container_e',
  'container_d',
  'container_jumbo_fiber',
  'container_caja_regular',
] as const;

export async function GET() {
  try {
    const { auth } = await import('@/auth');
    const session = await auth();
    if (!session || (session.user.role !== 'ADMIN' && session.user.role !== 'WAREHOUSE')) {
      return NextResponse.json({ message: 'No autorizado.' }, { status: 401 });
    }

    const { getTenantId } = await import('@/lib/tenant-cache');
    const { getTenantRates } = await import('@/lib/tenant-rates');
    const tenantId = await getTenantId(process.env.TENANT_SLUG || 'gaspmaker');
    const all: any = tenantId ? await getTenantRates(tenantId) : {};

    const missing = ['dim_factor', ...REQUIRED_RATES].filter((k) => !(Number(all[k]) > 0));
    if (missing.length > 0) {
      console.error(`consolidation-rates: faltan tarifas (${missing.join(', ')})`);
      return NextResponse.json({ message: `Missing rate(s): ${missing.join(', ')}` }, { status: 500 });
    }

    const rates: Record<string, number> = {};
    for (const k of REQUIRED_RATES) rates[k] = Number(all[k]);

    return NextResponse.json({ dimFactor: Number(all['dim_factor']), rates });
  } catch (error: any) {
    console.error('consolidation-rates:', error);
    return NextResponse.json({ message: error.message || 'Server error' }, { status: 500 });
  }
}