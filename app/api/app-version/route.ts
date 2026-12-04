import { NextResponse } from 'next/server';
export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/prisma';

export async function GET() {
  try {
    const { getTenant } = await import('@/lib/tenant');
    const tenant = await getTenant();
    if (!tenant) return NextResponse.json({ error: 'No tenant' }, { status: 404 });

    const rates = await prisma.tenantRate.findMany({
      where: {
        tenantId: tenant.id,
        concept: { in: ['min_app_version', 'ios_store_url', 'android_store_url'] },
      },
    });

    console.log('APP VERSION RATES FROM DB:', JSON.stringify(rates));
    const get = (concept: string) => rates.find(r => r.concept === concept)?.textValue || null;

    return NextResponse.json({
      minVersion: get('min_app_version') || '1.0.0',
      iosUrl: get('ios_store_url') || null,
      androidUrl: get('android_store_url') || null,
    });
  } catch (e) {
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
