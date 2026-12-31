import prisma from '@/lib/prisma';
import { quoteSingleShipment } from '@/lib/shipment-quote';
import { isLocalDeliveryZone, zoneInputFromAddress } from '@/lib/local-delivery-zone';

// Paquetes que ya no se pueden cotizar ni enviar
const BLOCKED_STATUSES = ['EN_PROCESO_ENVIO', 'PENDIENTE_RETIRO', 'ENTREGADO'];

export type SingleQuoteInput = {
  userId: string;
  packageId: string;
  serviceType: 'AERIAL' | 'OCEAN';
  shippingAddressId: string;
  baseUrl: string;
};

export type SingleQuoteFailure = { ok: false; status: number; code: string; message: string; extra: Record<string, any> };

export type SingleQuoteSuccess = {
  ok: true;
  data: {
    packageId: string;
    serviceType: string;
    shippingAddressId: string;
    isVip: boolean;
    deliveryMode: 'LOCAL' | 'INTERNATIONAL';
    rates: any[];
  };
  pkg: any;
  address: any;
};

export type SingleQuoteResult = SingleQuoteFailure | SingleQuoteSuccess;

const SERVICE_TYPE_DB: Record<string, string> = {
  AERIAL: 'CONSOLIDATION',
  OCEAN: 'OCEAN_CONSOLIDATION',
  LOCAL: 'LOCAL_DELIVERY',
};

// Tipo de servicio con el que se guarda el envío en la base
export function dbServiceTypeFor(serviceType: string, deliveryMode: string): string {
  return deliveryMode === 'LOCAL' ? SERVICE_TYPE_DB.LOCAL : SERVICE_TYPE_DB[serviceType];
}

// Texto de la dirección tal como lo guardan los demás flujos
export function shippingAddressText(addr: any): string {
  return `${addr.fullName} | ${addr.address}, ${addr.cityZip || addr.city}, ${addr.country} | Tel: ${addr.phone || 'N/A'}`;
}

// Cotización de UN paquete. El servidor es el único dueño del precio:
// el cliente solo dice qué paquete, qué servicio y a qué dirección.
export async function buildSingleQuote(input: SingleQuoteInput): Promise<SingleQuoteResult> {
  const { userId, packageId, serviceType, shippingAddressId, baseUrl } = input;
  const fail = (status: number, code: string, message: string, extra: Record<string, any> = {}): SingleQuoteFailure =>
    ({ ok: false, status, code, message, extra });

  const pkg: any = await prisma.package.findFirst({ where: { id: packageId, userId } });
  if (!pkg) return fail(404, 'PACKAGE_NOT_FOUND', 'Paquete no encontrado');
  if (pkg.consolidatedShipmentId || BLOCKED_STATUSES.includes(pkg.status)) {
    return fail(409, 'PACKAGE_PROCESSED', 'El paquete ya fue procesado');
  }
  if (!['RECIBIDO_MIAMI', 'EN_ALMACEN'].includes(pkg.status)) return fail(409, 'PACKAGE_NOT_READY', 'El paquete aún no está listo para enviar');
  if (Number(pkg.storageDebt) > 0) return fail(409, 'STORAGE_DEBT', 'El paquete tiene deuda de almacenaje');

  const isDocument = pkg.courier === 'Buzón Virtual' || (pkg.carrierTrackingNumber || '').startsWith('DOC-') || (pkg.gmcTrackingNumber || '').startsWith('GMC-DOC-');
  const hasInvoice = !!pkg.invoiceUrl && String(pkg.invoiceUrl).startsWith('http');
  if (!hasInvoice && !isDocument) return fail(422, 'INVOICE_REQUIRED', 'Falta la factura del paquete');
  const declaredValue = Number(pkg.declaredValue) || 0;
  if (!(declaredValue > 0) && !isDocument) return fail(422, 'VALUE_PENDING', 'El valor declarado aún no ha sido verificado');

  const addr: any = await prisma.address.findFirst({ where: { id: shippingAddressId, userId } });
  if (!addr) return fail(400, 'ADDRESS_NOT_FOUND', 'Dirección no válida');

  // El plan VIP se decide aquí, en el servidor
  const dbUser: any = await prisma.user.findUnique({ where: { id: userId }, select: { planType: true } });
  const isVip = dbUser?.planType === 'VIP_WHOLESALE';

  const countryCode = String(addr.countryCode || addr.country || '').toUpperCase();
  // Si la dirección está en la zona local, se cotiza entrega local (Aura) sea Aéreo o Marítimo
  const isLocalDelivery = isLocalDeliveryZone(zoneInputFromAddress(addr));
  if (serviceType === 'OCEAN' && !isLocalDelivery && !(Number(pkg.lengthIn) > 0 && Number(pkg.widthIn) > 0 && Number(pkg.heightIn) > 0)) {
    return fail(422, 'DIMENSIONS_REQUIRED', 'El paquete no tiene las medidas registradas');
  }
  const destination = {
    countryCode,
    country: countryCode,
    zip: addr.zip || '',
    city: addr.city || addr.cityZip || '',
    state: addr.state || '',
    address: addr.address,
    name: addr.fullName,
    phone: addr.phone || '',
  };

  // Tarifas de transportistas: se reutiliza /api/rates con datos tomados de la base
  const { POST: ratesPost } = await import('@/app/api/rates/route');
  const ratesBody: any = {
    weightLbs: pkg.weightLbs || 1,
    dimensions: { length: pkg.lengthIn, width: pkg.widthIn, height: pkg.heightIn },
    destination,
    serviceType: serviceType === 'OCEAN' && !isLocalDelivery ? 'OCEAN_CONSOLIDATION' : 'SHIPPING_INTL',
    isVip,
    isDocument,
  };
  const ratesRes = await ratesPost(new Request(new URL('/api/rates', baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ratesBody),
  }));
  const ratesData: any = await ratesRes.json();
  if (!ratesRes.ok) {
    return fail(502, 'RATES_ERROR', ratesData?.message || ratesData?.error || 'No se pudieron obtener las tarifas');
  }
  if (ratesData?.success === false && ratesData?.error) {
    return fail(422, String(ratesData.error), ratesData.message || 'No hay tarifas disponibles');
  }

  const all: any[] = Array.isArray(ratesData?.rates) ? ratesData.rates : [];
  const isOcean = (r: any) => /maritim|ocean/i.test(String(r.service || ''));
  const isGmc = (r: any) => /GASP|GMC/.test(String(r.carrier || '').toUpperCase()) || String(r.id || '').includes('gmc');
  const filtered = (serviceType === 'AERIAL' || isLocalDelivery)
    ? all.filter(r => !isOcean(r))
    : all.filter(r => isOcean(r));

  const { getTenantId } = await import('@/lib/tenant-cache');
  const { getTenantRates } = await import('@/lib/tenant-rates');
  const tenantId = await getTenantId(process.env.TENANT_SLUG || 'gaspmaker');
  if (!tenantId) return fail(500, 'TENANT_NOT_FOUND', 'No se pudo identificar el negocio');
  const tenantRates: any = await getTenantRates(tenantId);

  const extraCharges = typeof pkg.extraCharges === 'string' ? JSON.parse(pkg.extraCharges) : (pkg.extraCharges || {});

  const rates: any[] = [];
  for (const r of filtered) {
    const q = quoteSingleShipment({
      freight: Number(r.price) || 0,
      isGmcCarrier: isGmc(r),
      isVip,
      packageHandlingFee: Number(pkg.handlingFee) || 0,
      declaredValue,
      extraCharges,
      tenantRates,
    });
    if (!q.ok || !q.result) {
      return fail(500, 'MISSING_RATES', 'Faltan tarifas en la base: ' + q.missing.join(', '), { missing: q.missing });
    }
    rates.push({
      id: r.id,
      carrier: r.carrier,
      service: r.service,
      days: r.days,
      shipmentId: r.shipmentId || null,
      ...q.result,
    });
  }

  return {
    ok: true,
    data: { packageId: pkg.id, serviceType, shippingAddressId, isVip, deliveryMode: isLocalDelivery ? 'LOCAL' : 'INTERNATIONAL', rates },
    pkg,
    address: addr,
  };
}

// Cotiza y devuelve la tarifa elegida. Los ids de EasyPost cambian en cada cotización,
// por eso se busca por transportista y servicio, no por id.
export async function resolveSingleRate(input: SingleQuoteInput & { carrier: string; service: string }) {
  const q = await buildSingleQuote(input);
  if (!q.ok) return q as SingleQuoteFailure;
  const ok = q as SingleQuoteSuccess;
  const rate = ok.data.rates.find((r: any) => r.carrier === input.carrier && r.service === input.service);
  if (!rate) {
    return { ok: false, status: 409, code: 'RATE_NOT_AVAILABLE', message: 'La tarifa elegida ya no está disponible', extra: {} } as SingleQuoteFailure;
  }
  return { ...ok, rate };
}
