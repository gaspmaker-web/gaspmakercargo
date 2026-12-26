import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Divisor volumétrico aéreo (tenant_rates.dim_factor). Solo lectura, para ADMIN y WAREHOUSE.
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
    const rates: any = tenantId ? await getTenantRates(tenantId) : {};

    const dimFactor = Number(rates['dim_factor']);
    if (!(dimFactor > 0)) {
      console.error('dim-factor: falta la tarifa dim_factor en tenant_rates');
      return NextResponse.json({ message: 'Missing rate: dim_factor' }, { status: 500 });
    }
    return NextResponse.json({ dimFactor });
  } catch (error: any) {
    console.error('dim-factor:', error);
    return NextResponse.json({ message: error.message || 'Server error' }, { status: 500 });
  }
}