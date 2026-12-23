import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Id del formulario -> nombre de la tarifa en tenant_rates (el precio sale de la base)
const CONTAINER_RATE_KEYS: Record<string, string> = {
  EH: 'container_eh',
  E: 'container_e',
  D: 'container_d',
  JUMBO_FIBER: 'container_jumbo_fiber',
  REGULAR: 'container_caja_regular',
};
const SPECIAL_FLAGS = ['hazmatPrepFee', 'hazmatShippingLineFee', 'airHazmat', 'eei'];
const NOT_EDITABLE_TYPES = ['LOCAL_DELIVERY', 'PICKUP', 'STORE_PICKUP'];

// Mismas reglas que usa la web para reconocer documentos del buzón (no cobran cargo por paquete)
const isDocumentPackage = (p: any) =>
  p.courier === 'Buzón Virtual' ||
  (p.carrierTrackingNumber || '').startsWith('DOC-') ||
  (p.gmcTrackingNumber || '').startsWith('GMC-DOC-') ||
  p.description === 'Documento Físico (Enviado desde Buzón)';

// Corrige los DATOS de una consolidación aérea o marítima pendiente de pago y vuelve a calcular
// el monto de referencia (subtotalAmount y processingFee) con lib/consolidation-pricing.ts,
// todo desde tenant_rates.
export async function POST(req: Request) {
  try {
    const { auth } = await import('@/auth');
    const prisma = (await import('@/lib/prisma')).default;
    const session = await auth();

    if (!session || (session.user.role !== 'ADMIN' && session.user.role !== 'WAREHOUSE')) {
      return NextResponse.json({ message: 'No autorizado.' }, { status: 401 });
    }

    const body = await req.json();
    const { consolidationId, pieces, declaredValue, extraCharges, containerQuantities, containerType } = body;

    if (!consolidationId || !Array.isArray(pieces) || pieces.length === 0) {
      return NextResponse.json({ message: 'Faltan datos: consolidationId y al menos una caja.' }, { status: 400 });
    }

    const shipment: any = await prisma.consolidatedShipment.findUnique({
      where: { id: consolidationId },
      select: {
        id: true, status: true, paidAt: true, serviceType: true, gmcShipmentNumber: true,
        destinationCountryCode: true, tenant_id: true,
        weightLbs: true, declaredValue: true, auraDetails: true, extraCharges: true,
        subtotalAmount: true, processingFee: true,
             user: {
          select: {
            planType: true,
            noConsolidationFee: true,
            addresses: { where: { isDefault: true }, take: 1, select: { country: true, countryCode: true } },
          },
        },
        packages: true,
      },
    });

    if (!shipment) return NextResponse.json({ message: 'Consolidación no encontrada.' }, { status: 404 });
    if (shipment.status !== 'PENDIENTE_PAGO' || shipment.paidAt) {
      return NextResponse.json({ message: 'Solo se puede editar una consolidación pendiente de pago y sin pagar.' }, { status: 409 });
    }
    const isEditable =
      !NOT_EDITABLE_TYPES.includes(shipment.serviceType) && !(shipment.gmcShipmentNumber || '').startsWith('PICKUP');
    if (!isEditable) {
      return NextResponse.json({ message: 'Solo se pueden editar consolidaciones aéreas y marítimas.' }, { status: 400 });
    }
    const isOcean = shipment.serviceType === 'OCEAN_CONSOLIDATION';


    // --- Tarifas desde la base ---
    const { getTenantId } = await import('@/lib/tenant-cache');
    const { getTenantRates } = await import('@/lib/tenant-rates');
    const tenantId =
      shipment.tenant_id || (process.env.TENANT_SLUG ? await getTenantId(process.env.TENANT_SLUG) : null);
    if (!tenantId) {
      return NextResponse.json({ message: 'No se pudo determinar el tenant de esta consolidación.' }, { status: 500 });
    }
    const rates: any = await getTenantRates(tenantId);

        // --- País de destino, todo desde la base: primero el guardado en la consolidación,
    // luego el de la dirección predeterminada del cliente. Se usa el primero con tarifa para este servicio.
    const rateConcept = isOcean ? 'ocean_per_cuft' : 'air_per_lb';
    const addr = shipment.user?.addresses?.[0];
    const candidates = [shipment.destinationCountryCode, addr?.countryCode, addr?.country]
      .map((c: any) => String(c || '').toUpperCase())
      .filter((c: string) => /^[A-Z]{2,3}$/.test(c));
    const countryCode = candidates.find((c: string) => Number(rates[`${rateConcept}__${c}`]) > 0) || '';
    if (!countryCode) {
      return NextResponse.json(
        { message: `No hay tarifa para el destino de este cliente (${candidates.join(', ') || 'sin dirección'}). Revisa su dirección o las tarifas.` },
        { status: 400 }
      );
    }

    const dimFactor = Number(rates['dim_factor']);
    if (!(dimFactor > 0)) {
      return NextResponse.json({ message: 'Falta la tarifa dim_factor en la base (tenant_rates).' }, { status: 500 });
    }
    const timeZone = String(rates['business_timezone__text'] || '');
    if (!timeZone) {
      return NextResponse.json({ message: 'Falta la tarifa de texto business_timezone en la base (tenant_rates).' }, { status: 500 });
    }

    // --- Cajas / tarimas ---
    const parsed = pieces.map((p: any) => ({
      weight: parseFloat(p.weight),
      length: parseFloat(p.length) || 0,
      width: parseFloat(p.width) || 0,
      height: parseFloat(p.height) || 0,
    }));
    if (parsed.some((p: any) => !(p.weight > 0))) {
      return NextResponse.json({ message: 'Cada caja necesita un peso mayor a 0.' }, { status: 400 });
    }
    if (isOcean && parsed.some((p: any) => !(p.length > 0 && p.width > 0 && p.height > 0))) {
      return NextResponse.json({ message: 'Cada tarima necesita largo, ancho y alto.' }, { status: 400 });
    }
    const auraDetails = parsed.map((p: any) => ({
      weight: p.weight,
      realWeight: p.weight,
      length: p.length,
      width: p.width,
      height: p.height,
      billableWeight: parseFloat(Math.max(p.weight, (p.length * p.width * p.height) / dimFactor).toFixed(2)),
    }));
    const totalWeight = parsed.reduce((sum: number, p: any) => sum + p.weight, 0);

    // --- Contenedores (el precio sale de la base) ---
    const cleanQty: Record<string, number> = {};
    let containerFee = 0;
    for (const [id, q] of Object.entries(containerQuantities || {})) {
      const n = Math.floor(Number(q)) || 0;
      if (n <= 0) continue;
      const rateKey = CONTAINER_RATE_KEYS[id];
      if (!rateKey) return NextResponse.json({ message: `Contenedor desconocido: ${id}` }, { status: 400 });
      if (rates[rateKey] === undefined || rates[rateKey] === null) {
        return NextResponse.json({ message: `Falta la tarifa ${rateKey} en la base.` }, { status: 500 });
      }
      cleanQty[id] = n;
      containerFee += n * Number(rates[rateKey]);
    }
    containerFee = parseFloat(containerFee.toFixed(2));

    // --- Precio de referencia con el archivo de precios (mismas reglas que el cliente) ---
    const { calcAirPrice, calcOceanPrice } = await import('@/lib/consolidation-pricing');
    const isVip = shipment.user?.planType === 'VIP_WHOLESALE';
    const noConsolidationFee = !!shipment.user?.noConsolidationFee;
    const pricingPackages = (shipment.packages || []).map((p: any) => ({
      createdAt: p.createdAt,
      isDocument: isDocumentPackage(p),
    }));

    let subtotalAmount = 0;
    let processingFee = 0;
    let snapshot: any = {};

    if (isOcean) {
      const o = calcOceanPrice({
        pieces: parsed,
        packages: pricingPackages,
        countryCode,
        tenantRates: rates,
        isVip,
        noConsolidationFee,
        timeZone,
        containerFee,
      });
      if (!o.ok) {
        return NextResponse.json({ message: `Faltan tarifas en la base: ${o.missing.join(', ')}` }, { status: 500 });
      }
      subtotalAmount = o.result.subtotal;
      processingFee = o.result.processingFee;
      snapshot = {
        fleteBase: o.result.fleteBase,
        totalCuft: parseFloat(o.result.totalCuft.toFixed(2)),
        consolidationFee: o.result.consolidationFee,
        stripeFee: o.result.processingFee,
        countryCode: o.result.countryCode,
      };
    } else {
      const a = calcAirPrice({
        pieces: parsed,
        packages: pricingPackages,
        countryCode,
        tenantRates: rates,
        isVip,
        noConsolidationFee,
        timeZone,
      });
      if (!a.ok) {
        return NextResponse.json({ message: `Faltan tarifas en la base: ${a.missing.join(', ')}` }, { status: 500 });
      }
      subtotalAmount = a.result.subtotal;
      processingFee = a.result.processingFee;
      snapshot = {
        airFreight: a.result.airFreight,
        consolidationFee: a.result.consolidationFee,
        stripeFee: a.result.processingFee,
        chargeableWeight: a.result.chargeableWeight,
        countryCode: a.result.countryCode,
      };
    }

    // --- Cargos especiales, contenedor y registro de la edición dentro de extraCharges ---
    const prev: any = shipment.extraCharges || {};
    const previousState = {
      destinationCountryCode: shipment.destinationCountryCode,
      weightLbs: shipment.weightLbs,
      declaredValue: shipment.declaredValue,
      auraDetails: shipment.auraDetails,
      subtotalAmount: shipment.subtotalAmount,
      processingFee: shipment.processingFee,
      flags: SPECIAL_FLAGS.reduce((acc: any, f: string) => ({ ...acc, [f]: !!prev[f] }), {}),
      containerType: prev.containerType || null,
      containerFee: prev.containerFee || 0,
      containerQuantities: prev.containerQuantities || null,
    };

    const next: any = { ...prev };
    delete next.containerType;
    delete next.containerFee;
    delete next.containerQuantities;
    for (const k of ['airFreight', 'consolidationFee', 'stripeFee', 'chargeableWeight', 'fleteBase', 'totalCuft', 'countryCode']) {
      delete next[k];
    }
    Object.assign(next, snapshot);
    for (const f of SPECIAL_FLAGS) next[f] = !!(extraCharges && extraCharges[f]);
    if (Object.keys(cleanQty).length > 0) {
      next.containerType = containerType || Object.keys(cleanQty).join(',');
      next.containerFee = containerFee;
      next.containerQuantities = cleanQty;
    }
    next.editLog = [
      ...(Array.isArray(prev.editLog) ? prev.editLog : []),
      {
        at: new Date().toISOString(),
        by: (session.user as any).id || session.user.email || 'desconocido',
        previous: previousState,
      },
    ];

    // --- Guardado atómico: solo si sigue pendiente y sin pagar ---
    const result = await prisma.consolidatedShipment.updateMany({
      where: { id: consolidationId, status: 'PENDIENTE_PAGO', paidAt: null },
      data: {
        weightLbs: totalWeight,
        destinationCountryCode: countryCode,
        lengthIn: parsed[0].length,
        widthIn: parsed[0].width,
        heightIn: parsed[0].height,
        declaredValue: declaredValue ? parseFloat(declaredValue) : 0,
        auraDetails: auraDetails as any,
        extraCharges: next,
        subtotalAmount,
        processingFee,
      },
    });
    if (result.count === 0) {
      return NextResponse.json({ message: 'La consolidación cambió de estado mientras se editaba. Actualiza la página.' }, { status: 409 });
    }

    return NextResponse.json({ success: true, weightLbs: totalWeight, pieces: auraDetails.length, subtotalAmount });
  } catch (error: any) {
    console.error('Error editando consolidación:', error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}