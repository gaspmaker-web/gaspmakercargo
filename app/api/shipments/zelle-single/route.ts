import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getRequestUser } from '@/lib/getRequestUser';
import { resolveSingleRate, dbServiceTypeFor, shippingAddressText } from '@/lib/single-quote';

export const dynamic = 'force-dynamic';

const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}) =>
  NextResponse.json({ code, message, ...extra }, { status });

// Si algo falla después de crear el envío, se borra para no dejar basura (solo si sigue sin pagar)
async function discard(id: string) {
  try {
    await prisma.$transaction(async (tx: any) => {
      const s = await tx.consolidatedShipment.findUnique({ where: { id }, select: { status: true } });
      if (!s || s.status !== 'PENDIENTE_PAGO') return;
      await tx.package.updateMany({ where: { consolidatedShipmentId: id }, data: { consolidatedShipmentId: null } });
      await tx.consolidatedShipment.delete({ where: { id } });
    });
  } catch (e) {
    console.error('[shipments/zelle-single] no se pudo limpiar el envío', id, e);
  }
}

// El cliente avisa que envió el Zelle de UN paquete. El envío se crea directamente para verificación
// del admin; el cálculo de billetera, código y notificaciones es el de zelle-pending (una sola lógica).
export async function POST(req: Request) {
  let createdId: string | null = null;
  try {
    const user = await getRequestUser(req);
    if (!user?.id) return fail(401, 'UNAUTHORIZED', 'No autorizado');

    const { packageId, serviceType, shippingAddressId, carrier, service, promoCode, useWallet, expectedAmount } = (await req.json()) || {};
    if (!packageId || !shippingAddressId || !carrier || !service) return fail(400, 'MISSING_DATA', 'Faltan datos requeridos');
    if (serviceType !== 'AERIAL' && serviceType !== 'OCEAN') return fail(400, 'UNSUPPORTED_SERVICE', 'Servicio no soportado');

    const r: any = await resolveSingleRate({ userId: user.id, packageId, serviceType, shippingAddressId, carrier, service, baseUrl: req.url });
    if (!r.ok) return fail(r.status, r.code, r.message, r.extra || {});
    const { rate, pkg, address } = r;

    const { getTenantId } = await import('@/lib/tenant-cache');
    const { getTenantRates } = await import('@/lib/tenant-rates');
    const tenantId = await getTenantId(process.env.TENANT_SLUG || 'gaspmaker');
    if (!tenantId) return fail(500, 'TENANT_NOT_FOUND', 'No se pudo identificar el negocio');
    const tenantRates: any = await getTenantRates(tenantId);
    if (!String(tenantRates?.['zelle_phone__text'] || '').trim()) {
      return fail(422, 'ZELLE_NOT_AVAILABLE', 'Zelle no está disponible');
    }

    const shipment = await prisma.consolidatedShipment.create({
      data: {
        userId: user.id,
        tenant_id: tenantId,
        gmcShipmentNumber: `GMC-SHIP-${Math.floor(100000 + Math.random() * 900000)}`,
        status: 'PENDIENTE_PAGO',
        serviceType: dbServiceTypeFor(serviceType, r.data.deliveryMode),
        selectedCourier: rate.carrier,
        courierService: rate.service,
        easypostRateId: rate.id || null,
        easypostShipmentId: rate.shipmentId || null,
        shippingAddress: shippingAddressText(address),
        destinationCountryCode: address.countryCode || address.country || null,
        weightLbs: Number(pkg.weightLbs) || null,
        declaredValue: Number(pkg.declaredValue) || 0,
        totalAmount: rate.totalZelle,
        subtotalAmount: rate.totalZelle,
        processingFee: 0,
        packages: { connect: [{ id: pkg.id }] },
      },
    });
    createdId = shipment.id;

    const { POST: zellePost } = await import('@/app/api/payments/zelle-pending/route');
    const zr = await zellePost(new Request(new URL('/api/payments/zelle-pending', req.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        billIds: [shipment.id],
        subtotal: rate.totalZelle,
        expectedAmount,
        promoCode: promoCode || undefined,
        useWallet: useWallet === true,
        selectedCourier: rate.carrier,
        courierService: rate.service,
      }),
    }));
    const zd: any = await zr.json().catch(() => ({}));
    if (!zr.ok) {
      await discard(shipment.id);
      createdId = null;
      return fail(zr.status, 'ZELLE_FAILED', zd?.error || 'No se pudo registrar el Zelle', { amountDue: zd?.amountDue });
    }
    createdId = null;
    return NextResponse.json({ success: true, shipmentId: shipment.id, amountDue: zd?.amountDue });
  } catch (error: any) {
    if (createdId) await discard(createdId);
    console.error('[shipments/zelle-single]', error);
    return fail(500, 'INTERNAL', error?.message || 'Error interno');
  }
}
