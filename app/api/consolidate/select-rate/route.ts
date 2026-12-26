import { NextResponse } from "next/server";

export const dynamic = 'force-dynamic';

async function getUserFromToken(req: Request) {
  const { jwtVerify } = await import("jose");
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7);
  const secret = new TextEncoder().encode(process.env.NEXTAUTH_SECRET || "secret");
  try {
    const { payload } = await jwtVerify(token, secret);
    return payload as any;
  } catch { return null; }
}

export async function POST(req: Request) {
  try {
    const { auth } = await import("@/auth");
    const prisma = (await import("@/lib/prisma")).default;

    const session = await auth();
    const mobileUser = !session?.user?.id ? await getUserFromToken(req) : null;
    if (!session?.user?.id && !mobileUser?.id) {
      return NextResponse.json({ message: "No autorizado." }, { status: 401 });
    }
    const userId = session?.user?.id || mobileUser?.id;

    const { consolidationId, carrier, service, price } = await req.json();

    if (!consolidationId || !carrier || !service || !price) {
      return NextResponse.json({ message: "Missing fields." }, { status: 400 });
    }

    const consolidation = await prisma.consolidatedShipment.findFirst({
      where: { id: consolidationId, userId }
    });
    if (!consolidation) {
      return NextResponse.json({ message: "Not found." }, { status: 404 });
    }

    // 🔥 Sumar extraCharges (hazmat, EEI, container) al precio del courier
    const extra = (consolidation.extraCharges as any) || {};
    const { getTenantRates } = await import('@/lib/tenant-rates');
    const tenantId = (consolidation as any).tenant_id || null;
    const tenantRates = tenantId ? await getTenantRates(tenantId) : {};

    // Las tarifas salen solo de la base. Si falta una que hace falta, se detiene.
    const missingRates: string[] = [];
    const getRate = (key: string): number => {
      const val = (tenantRates as any)[key];
      const n = val === undefined || val === null ? NaN : parseFloat(String(val));
      if (!Number.isFinite(n)) {
        missingRates.push(key);
        return 0;
      }
      return n;
    };

    let extraTotal = 0;
    if (extra.hazmatPrepFee)         extraTotal += getRate('hazmat_prep_fee');
    if (extra.hazmatShippingLineFee) extraTotal += getRate('hazmat_shipping_line_fee');
    if (extra.airHazmat)             extraTotal += getRate('air_hazmat_fee');
    if (extra.eei)                   extraTotal += getRate('eei_fee');
    if (extra.containerFee)          extraTotal += parseFloat(extra.containerFee) || 0;

    if (missingRates.length > 0) {
      console.error(`select-rate: faltan tarifas (${missingRates.join(', ')}) para tenant ${tenantId}`);
      return NextResponse.json(
        { message: `Missing rate(s): ${missingRates.join(', ')}` },
        { status: 500 }
      );
    }

    const courierPrice = parseFloat(price);
    const finalTotal = parseFloat((courierPrice + extraTotal).toFixed(2));

    const updated = await prisma.consolidatedShipment.update({
      where: { id: consolidationId },
      data: {
        selectedCourier: carrier,
        courierService: service,
        totalAmount: finalTotal,
        extraCharges: {
          ...extra,
          courierBase: courierPrice,
          extraChargesTotal: extraTotal,
          grandTotal: finalTotal,
        },
        ...(consolidation.status !== 'PAGADO' ? { status: 'PENDIENTE_PAGO' } : {}),
      }
    });

    return NextResponse.json({ success: true, totalAmount: updated.totalAmount });
  } catch (error: any) {
    console.error("Error selecting rate:", error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}
