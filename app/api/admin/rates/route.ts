// app/api/admin/rates/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import prisma from '@/lib/prisma';
import { invalidateTenantRatesCache } from '@/lib/tenant-rates';

export const dynamic = 'force-dynamic';

// GET — cargar todas las tarifas del tenant
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const { getTenant } = await import('@/lib/tenant');
    const tenant = await getTenant();
    if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 });

const tenantFull = await prisma.tenant.findUnique({
  where: { id: tenant.id },
  select: {
    easypost_api_key: true,
    stripe_publishable_key: true,
    stripe_secret_key: true,
    stripe_mailbox_basic_price_id: true,
    stripe_mailbox_premium_price_id: true,
  }
});

const rates = await prisma.tenantRate.findMany({
  where: { tenantId: tenant.id },
  orderBy: [{ concept: 'asc' }, { countryCode: 'asc' }],
});

const mailboxPriceIds = {
  stripe_mailbox_basic_price_id: tenantFull?.stripe_mailbox_basic_price_id || '',
  stripe_mailbox_premium_price_id: tenantFull?.stripe_mailbox_premium_price_id || '',
};

// Las claves secretas nunca salen completas: solo un indicador con los últimos 4 caracteres.
const maskKey = (v?: string | null) => (v ? `****${v.slice(-4)}` : '');
return NextResponse.json({
  rates,
  apiKeys: {
    easypost_api_key: maskKey(tenantFull?.easypost_api_key),
    stripe_publishable_key: tenantFull?.stripe_publishable_key || '',
    stripe_secret_key: maskKey(tenantFull?.stripe_secret_key),
  },
  mailboxPriceIds,
});

  } catch (error) {
    console.error('Error loading rates:', error);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}

// POST — guardar/actualizar tarifas
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const { getTenant } = await import('@/lib/tenant');
    const tenant = await getTenant();
    if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 });

    const body = await req.json();
    const { rates, apiKeys, mailboxPriceIds } = body;

// Upsert tarifas
  if (rates && Array.isArray(rates)) {
  await prisma.$transaction(async (tx) => {
    for (const rate of rates) {
      const existing = await tx.tenantRate.findFirst({
        where: {
          tenantId: tenant.id,
          concept: rate.concept,
          countryCode: rate.countryCode ?? null,
        }
      });

      if (existing) {
        await tx.tenantRate.update({
          where: { id: existing.id },
          data: {
            value: rate.value,
            ...(rate.textValue !== undefined && { textValue: rate.textValue }),
          }
        });
      } else {
        await tx.tenantRate.create({
          data: {
            tenantId: tenant.id,
            concept: rate.concept,
            countryCode: rate.countryCode ?? null,
            value: rate.value,
            ...(rate.textValue !== undefined && { textValue: rate.textValue }),
          }
        });
      }
    }
  }, { timeout: 30000 });
}

// Actualizar API keys si vienen. Las secretas solo se reemplazan si el admin escribe una nueva:
// vacío o enmascarado (****) significa "conservar la actual".
if (apiKeys) {
  const isNewSecret = (v: unknown) => typeof v === 'string' && v.trim() !== '' && !v.startsWith('****');
  await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      ...(isNewSecret(apiKeys.easypost_api_key) && { easypost_api_key: apiKeys.easypost_api_key.trim() }),
      ...(apiKeys.stripe_publishable_key !== undefined && { stripe_publishable_key: apiKeys.stripe_publishable_key }),
      ...(isNewSecret(apiKeys.stripe_secret_key) && { stripe_secret_key: apiKeys.stripe_secret_key.trim() }),
    }
  });
}

// Actualizar Stripe Price IDs del buzón
if (mailboxPriceIds) {
  await prisma.tenant.update({
    where: { id: tenant.id },
    data: {
      ...(mailboxPriceIds.stripe_mailbox_basic_price_id !== undefined && { 
        stripe_mailbox_basic_price_id: mailboxPriceIds.stripe_mailbox_basic_price_id || null 
      }),
      ...(mailboxPriceIds.stripe_mailbox_premium_price_id !== undefined && { 
        stripe_mailbox_premium_price_id: mailboxPriceIds.stripe_mailbox_premium_price_id || null 
      }),
    }
  });
}

    // Invalidar cache Redis
    await invalidateTenantRatesCache(tenant.id);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Error saving rates:', error);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
// DELETE — eliminar una tarifa por país
export async function DELETE(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  try {
    const { getTenant } = await import('@/lib/tenant');
    const tenant = await getTenant();
    if (!tenant) return NextResponse.json({ error: 'Tenant no encontrado' }, { status: 404 });

    const { concept, countryCode } = await req.json();

    // Sin concepto ni país, el filtro borraría todas las tarifas globales. Se exige al menos uno.
    if (!concept && !countryCode) {
      return NextResponse.json({ error: 'concept or countryCode is required' }, { status: 400 });
    }

    await prisma.tenantRate.deleteMany({
      where: {
        tenantId: tenant.id,
        ...(concept ? { concept } : {}),
        countryCode: countryCode ?? null,
      }
    });
    await invalidateTenantRatesCache(tenant.id);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('Error deleting rate:', error);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}