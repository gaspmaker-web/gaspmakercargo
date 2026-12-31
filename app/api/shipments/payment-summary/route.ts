import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getRequestUser } from '@/lib/getRequestUser';
import { resolveSingleRate } from '@/lib/single-quote';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Paso 3 del modal: solo lee. Devuelve los montos de la tarifa elegida y los datos para pagar.
// No escribe nada en la base: si el cliente cierra el modal no queda rastro.
export async function POST(req: Request) {
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { packageId, serviceType, shippingAddressId, carrier, service } = (await req.json()) || {};
    if (!packageId || !shippingAddressId || !carrier || !service) return fail(400, 'MISSING_DATA', 'Faltan datos requeridos');
    if (serviceType !== 'AERIAL' && serviceType !== 'OCEAN') return fail(400, 'UNSUPPORTED_SERVICE', 'Servicio no soportado');

    const r: any = await resolveSingleRate({ userId: user.id, packageId, serviceType, shippingAddressId, carrier, service, baseUrl: req.url });
    if (!r.ok) return fail(r.status, r.code, r.message, r.extra || {});
    const rate = r.rate;

    const { getTenantId } = await import('@/lib/tenant-cache');
    const { getTenantRates } = await import('@/lib/tenant-rates');
    const tenantId = await getTenantId(process.env.TENANT_SLUG || 'gaspmaker');
    if (!tenantId) return fail(500, 'TENANT_NOT_FOUND', 'No se pudo identificar el negocio');
    const tenantRates: any = await getTenantRates(tenantId);

    const dbUser: any = await prisma.user.findUnique({
      where: { id: user.id },
      select: { suiteNo: true, walletBalance: true, stripeCustomerId: true, email: true, name: true },
    });
    const zellePhone = String(tenantRates?.['zelle_phone__text'] || '').trim() || null;

    // Sesión de cliente de Stripe: permite que el formulario muestre las tarjetas ya guardadas
    let customerSessionClientSecret: string | null = null;
    {
      try {
        const { getTenantStripe } = await import('@/lib/tenant-stripe');
        const stripe: any = await getTenantStripe(process.env.TENANT_SLUG || 'gaspmaker');
        // El cliente de Stripe debe existir para poder guardar tarjetas nuevas (mismo criterio que pay-single)
        let customerId: string | null = dbUser?.stripeCustomerId || null;
        if (!customerId) {
          const customer = await stripe.customers.create({
            email: dbUser?.email || undefined,
            name: dbUser?.name || undefined,
            metadata: { userId: user.id },
          });
          customerId = customer.id;
          await prisma.user.update({ where: { id: user.id }, data: { stripeCustomerId: customerId } });
        }
        const cs = await stripe.customerSessions.create({
          customer: customerId,
          components: {
            payment_element: {
              enabled: true,
              features: {
                payment_method_redisplay: 'enabled',
                payment_method_allow_redisplay_filters: ['always', 'limited', 'unspecified'],
                payment_method_save: 'enabled',
                payment_method_remove: 'disabled',
              },
            },
          },
        });
        customerSessionClientSecret = cs.client_secret || null;
      } catch (e) {
        console.error('[shipments/payment-summary] no se pudo crear la sesión de cliente de Stripe; se mostrará solo tarjeta nueva', e);
      }
    }

    return NextResponse.json({
      deliveryMode: r.data.deliveryMode,
      carrier: rate.carrier,
      service: rate.service,
      freight: rate.freight,
      handling: rate.handling,
      insurance: rate.insurance,
      specialTotal: rate.specialTotal,
      subtotal: rate.subtotal,
      processingFee: rate.processingFee,
      totalCard: rate.totalCard,
      totalZelle: rate.totalZelle,
      zellePhone,
      suiteNo: dbUser?.suiteNo || null,
      walletBalance: Number(dbUser?.walletBalance || 0),
      customerSessionClientSecret,
    });
  } catch (error: any) {
    console.error('[shipments/payment-summary]', error);
    return fail(500, 'INTERNAL', error?.message || 'Error interno');
  }
}
