import { NextResponse } from "next/server";
import { businessToday } from '@/lib/business-date';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const { auth } = await import("@/auth");
    const prisma = (await import("@/lib/prisma")).default;
    const { getTenantId } = await import('@/lib/tenant-cache');
    const { getTenantRates } = await import('@/lib/tenant-rates');
    const tenantSlug = process.env.TENANT_SLUG || 'gaspmaker';
    const tenantId = await getTenantId(tenantSlug);
    const tenantRates = tenantId ? await getTenantRates(tenantId) : {};

    const rate = (concept: string, countryCode?: string, fallback: number = 0): number => {
      const key = countryCode ? `${concept}__${countryCode}` : concept;
      const val = tenantRates[key] ?? fallback;
      return Number(val);
    };
      const rateText = (concept: string, countryCode?: string, fallback: string = ''): string => {
      const key = countryCode ? `${concept}__${countryCode}__text` : `${concept}__text`;
      const val = tenantRates[key];
      return typeof val === 'string' ? val : fallback;
    };

    const session = await auth();

    if (!session || (session.user.role !== 'ADMIN' && session.user.role !== 'WAREHOUSE')) {
      return NextResponse.json({ message: "No autorizado." }, { status: 401 });
    }

    const { 
        consolidationId, 
        finalWeight, 
        finalDimensions, 
        finalValue,
        isAura,
        auraPieces,
        extraCharges,
          containerType: clientContainerType,
        containerFee: clientContainerFee,
        containerQuantities
    } = await req.json();

    // 📦 El total de contenedores lo calcula el servidor con tenant_rates.
    // Si llegan cantidades, mandan ellas; lo que calculó el navegador se ignora.
    // Sin cantidades (petición antigua) se conserva el comportamiento anterior.
    const CONTAINER_RATE_KEYS: Record<string, string> = {
        EH: 'container_eh',
        E: 'container_e',
        D: 'container_d',
        JUMBO_FIBER: 'container_jumbo_fiber',
        REGULAR: 'container_caja_regular',
    };
    let containerFee: any = clientContainerFee;
    let containerType: any = clientContainerType;

    if (containerQuantities && typeof containerQuantities === 'object') {
        const missingContainerRates: string[] = [];
        const selectedTypes: string[] = [];
        let computedFee = 0;

        for (const [id, qtyRaw] of Object.entries(containerQuantities)) {
            const qty = Number(qtyRaw) || 0;
            if (qty <= 0) continue;
            const key = CONTAINER_RATE_KEYS[id];
            if (!key) {
                return NextResponse.json({ message: `Unknown container type: ${id}` }, { status: 400 });
            }
            const price = rate(key);
            if (!(price > 0)) {
                missingContainerRates.push(key);
                continue;
            }
            computedFee += qty * price;
            selectedTypes.push(id);
        }

        if (missingContainerRates.length > 0) {
            console.error(`consolidate-confirm: faltan tarifas (${missingContainerRates.join(', ')})`);
            return NextResponse.json(
                { message: `Missing rate(s): ${missingContainerRates.join(', ')}` },
                { status: 500 }
            );
        }

        containerFee = selectedTypes.length > 0 ? parseFloat(computedFee.toFixed(2)) : 0;
        containerType = selectedTypes.length > 0 ? selectedTypes.join(',') : null;
    }

    const consolidationWithPkgs = await prisma.consolidatedShipment.findUnique({
        where: { id: consolidationId },
        include: { packages: { select: { extraCharges: true } } }
    });
    const pkgExtraCharges = (consolidationWithPkgs?.packages || []).reduce((acc: any, pkg: any) => {
        const ec = pkg.extraCharges as any;
        if (!ec) return acc;
        return {
            hazmatPrepFee: acc.hazmatPrepFee || !!ec.hazmatPrepFee,
            hazmatShippingLineFee: acc.hazmatShippingLineFee || !!ec.hazmatShippingLineFee,
            airHazmat: acc.airHazmat || !!ec.airHazmat,
            eei: acc.eei || !!ec.eei,
            containerFee: acc.containerFee || ec.containerFee || 0,
            containerType: acc.containerType || ec.containerType || null,
        };
    }, { hazmatPrepFee: false, hazmatShippingLineFee: false, airHazmat: false, eei: false, containerFee: 0, containerType: null });

    const mergedExtraCharges = {
        ...pkgExtraCharges,
        ...(extraCharges || {}),
    };

    let updateData: any = {
        totalAmount: 0,
        status: "PENDIENTE_PAGO",
        extraCharges: mergedExtraCharges
    };

    if (isAura && auraPieces && auraPieces.length > 0) {
        const dimFactor = rate('dim_factor');
        if (!(dimFactor > 0)) {
            console.error('consolidate-confirm: falta la tarifa dim_factor en tenant_rates');
            return NextResponse.json({ message: 'Missing rate: dim_factor' }, { status: 500 });
        }
        let totalRealWeight = 0;
        let totalVolWeight = 0;
        auraPieces.forEach((p: any) => {
            const w = parseFloat(p.weight) || 0;
            const l = parseFloat(p.length) || 0;
            const wd = parseFloat(p.width) || 0;
            const h = parseFloat(p.height) || 0;
            totalRealWeight += w;
            totalVolWeight += (l * wd * h) / dimFactor;
        });
        const chargeableWeight = Math.max(totalRealWeight, totalVolWeight);

        updateData.weightLbs = totalRealWeight;
        updateData.lengthIn = parseFloat(auraPieces[0].length) || 0;
        updateData.widthIn = parseFloat(auraPieces[0].width) || 0;
        updateData.heightIn = parseFloat(auraPieces[0].height) || 0;
        updateData.declaredValue = finalValue ? parseFloat(finalValue) : 0;
        updateData.auraDetails = auraPieces;

        const consolidation = await prisma.consolidatedShipment.findUnique({
            where: { id: consolidationId },
            select: { serviceType: true, destinationCountryCode: true, packages: { select: { id: true } } }
        });

        if (consolidation?.serviceType === 'OCEAN_CONSOLIDATION' && containerType && containerFee) {
            const l = parseFloat(auraPieces[0].length) || 1;
            const w = parseFloat(auraPieces[0].width) || 1;
            const h = parseFloat(auraPieces[0].height) || 1;
            const totalCuft = (l * w * h) / 1728;

            const countryCode = (consolidation.destinationCountryCode || '').toUpperCase();
            const safeCuft = Math.max(1, totalCuft);
            let fleteBase = 0;
            if (safeCuft <= 5)       fleteBase = rate('ocean_min_1_5cuft',   countryCode, 77);
            else if (safeCuft <= 10) fleteBase = rate('ocean_min_6_10cuft',  countryCode, 123);
            else if (safeCuft <= 15) fleteBase = rate('ocean_min_11_15cuft', countryCode, 155);
            else if (safeCuft <= 20) fleteBase = rate('ocean_min_16_20cuft', countryCode, 195);
            else if (safeCuft <= 25) fleteBase = rate('ocean_min_21_25cuft', countryCode, 255);
            else                     fleteBase = parseFloat((safeCuft * rate('ocean_per_cuft', countryCode, 10.20)).toFixed(2));

            const containerCost = parseFloat(containerFee) || 0;
            const subtotal = fleteBase + containerCost;

            updateData.subtotalAmount = subtotal;
            updateData.processingFee = 0;
            updateData.totalAmount = 0;
            updateData.extraCharges = {
                ...(extraCharges || {}),
                containerType,
                containerFee: containerCost,
                fleteBase,
                totalCuft: parseFloat(totalCuft.toFixed(2))
            };

        } else if (consolidation?.serviceType !== 'OCEAN_CONSOLIDATION' && consolidation?.serviceType !== 'LOCAL_DELIVERY') {
            // ✈️ AÉREO — Calcular precio automáticamente desde tarifas de la DB
            const countryCode = (consolidation?.destinationCountryCode || '').toUpperCase();
            const airPerLb = rate('air_per_lb', countryCode, 0);
            const minRate = rate('min_rate', countryCode, 0);
            const minRateMid = rate('min_rate_mid', countryCode, 0);

            if (airPerLb > 0) {
                const applicableMin = chargeableWeight <= 10
                    ? minRate
                    : chargeableWeight <= 36
                    ? minRateMid
                    : 0;
                let priceAir = Math.max(chargeableWeight * airPerLb, applicableMin);

                // 📈 PSS
                const pssActive = rate('pss_active', undefined, 0);
                const pssPercentage = rate('pss_percentage', undefined, 0);
                const pssStartDate = rateText('pss_start_date', undefined, '').replace(/^0$/, '');
                const pssEndDate = rateText('pss_end_date', undefined, '').replace(/^0$/, '');
                if (pssActive === 1 && pssPercentage > 0) {
                    const today = businessToday(rateText('business_timezone', undefined, ''));
                    const inRange = (!pssStartDate && !pssEndDate) ||
                        ((!pssStartDate || today >= pssStartDate) && (!pssEndDate || today <= pssEndDate));
                    if (inRange) {
                        priceAir = parseFloat((priceAir * (1 + pssPercentage)).toFixed(2));
                    }
                }

                // 📦 $0.60 por paquete
                const numPackages = consolidation?.packages?.length || 1;
                const consolidationFee = parseFloat((numPackages * 0.60).toFixed(2));
                const subtotalBeforeStripe = parseFloat((priceAir + consolidationFee).toFixed(2));

                // 💳 Stripe 4.4% + $0.30
                const stripeFee = parseFloat(((subtotalBeforeStripe * 0.044) + 0.30).toFixed(2));

                updateData.subtotalAmount = subtotalBeforeStripe;
                updateData.processingFee = stripeFee;
                updateData.totalAmount = 0;
                updateData.extraCharges = {
                    ...(mergedExtraCharges),
                     ...(containerType && containerFee ? { containerType, containerFee: parseFloat(containerFee) || 0 } : {}),
                    airFreight: parseFloat(priceAir.toFixed(2)),
                    consolidationFee,
                    stripeFee,
                    chargeableWeight: parseFloat(chargeableWeight.toFixed(2)),
                    countryCode,
                };
            }

        } else if (containerType && containerFee) {
            updateData.extraCharges = {
                ...(extraCharges || {}),
                containerType,
                containerFee: parseFloat(containerFee) || 0
            };
        }

    } else {
        updateData.weightLbs = parseFloat(finalWeight);
        updateData.lengthIn = finalDimensions?.length || 0;
        updateData.widthIn = finalDimensions?.width || 0;
        updateData.heightIn = finalDimensions?.height || 0;
        updateData.declaredValue = finalValue ? parseFloat(finalValue) : 0;
    }

    const updatedConsolidation = await prisma.consolidatedShipment.update({
      where: { id: consolidationId },
      data: updateData,
    });

    try {
      const { sendSMS, SMS_TEMPLATES } = await import('@/lib/sms');
      const fullConsolidation = await prisma.consolidatedShipment.findUnique({
        where: { id: consolidationId },
        include: { user: true }
      });
      if (fullConsolidation?.user?.phone && fullConsolidation.user.smsConsent) {
        const amount = updatedConsolidation.subtotalAmount?.toFixed(2) || '0.00';
        await sendSMS(
          fullConsolidation.user.phone,
          SMS_TEMPLATES.consolidationReady(amount, fullConsolidation.user.preferredLocale || 'en')
        );
      }
    } catch (smsError) {
      console.error('SMS error:', smsError);
    }

    return NextResponse.json({ success: true, data: updatedConsolidation });

  } catch (error: any) {
    console.error("Error confirmando consolidación:", error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}
