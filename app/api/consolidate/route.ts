import { NextResponse } from "next/server";

// 👇 VACUNA 1: Optimización Serverless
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
    // 👇 VACUNA 2: Lazy Loading
    const { auth } = await import("@/auth");
    const prisma = (await import("@/lib/prisma")).default;
    const { jwtVerify } = await import("jose");
    const { customAlphabet } = await import("nanoid");
    
    // 🔥 CORRECCIÓN 1: Importamos 'getT' para las traducciones
    const { 
        sendConsolidationRequestEmail, 
        sendAdminConsolidationAlert, 
        sendNotification,
        getT 
    } = await import("@/lib/notifications");

    // Inicializamos nanoid
    const nanoid = customAlphabet('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', 8);

    const session = await auth();
    const mobileUser = !session?.user?.id ? await getUserFromToken(req) : null;
    if (!session?.user?.id && !mobileUser?.id) return NextResponse.json({ message: "No autorizado." }, { status: 401 });
    
    // 1. Obtener datos del Body
    const body = await req.json();
    const { 
        packageIds, 
        finalWeight, 
        finalDimensions, 
        finalValue, 
        userId: targetUserId,
        selectedRate 
    } = body;

    // 2. Lógica de Usuario vs Admin
    const userRole = session?.user?.role || mobileUser?.role || 'CLIENT';
    const isAdmin = userRole === 'ADMIN' || userRole === 'WAREHOUSE';
    const userId = (isAdmin && targetUserId) ? targetUserId : (session?.user?.id || mobileUser?.id);

    if (!packageIds || packageIds.length === 0) {
      return NextResponse.json({ message: "Selecciona al menos un paquete." }, { status: 400 });
    }

    // 🏢 Tenant filter
    const { getTenant } = await import('@/lib/tenant');
    const tenant = await getTenant(); 

    // --- TRANSACCIÓN ---
    const transactionResult = await prisma.$transaction(async (tx) => {
      
      const validPackages = await tx.package.findMany({
      where: {
  id: { in: packageIds },
  userId: userId,
  status: isAdmin ? undefined : { in: ["RECIBIDO_MIAMI","EN_ALMACEN","RECEIVED","PRE_ALERTADO","PRE_ALERTA","PENDIENTE","RECIBIDO","EN_BODEGA","DISPONIBLE"] },
},
        select: { id: true, weightLbs: true, description: true, gmcTrackingNumber: true }
      });

      if (validPackages.length !== packageIds.length) {
        throw new Error("Algunos paquetes no están disponibles.");
      }


      // Crear envío maestro
    const user = await tx.user.findUnique({ 
    where: { id: userId }, 
    select: { countryCode: true, name: true, email: true } 
});

const defaultAddress = await tx.address.findFirst({
    where: { userId: userId, isDefault: true },
    select: { country: true, countryCode: true }
});

const requestedAddressId = typeof body?.shippingAddressId === 'string' ? body.shippingAddressId : null;
const chosenAddress = requestedAddressId
  ? await tx.address.findFirst({
      where: { id: requestedAddressId, userId: userId },
      select: { fullName: true, address: true, cityZip: true, city: true, country: true, countryCode: true, phone: true },
    })
  : null;
const destAddress = chosenAddress || defaultAddress;
const shippingAddressText = chosenAddress
  ? `${chosenAddress.fullName} | ${chosenAddress.address}, ${chosenAddress.cityZip || chosenAddress.city}, ${chosenAddress.country} | Tel: ${chosenAddress.phone || 'N/A'}`
  : null;
const countryCode = (destAddress?.countryCode || destAddress?.country || user?.countryCode || 'GMC').toLowerCase();
      const masterTracking = `M-${countryCode}-${nanoid()}`;

      const initialStatus = (isAdmin && finalWeight) ? "EN_ALMACEN" : "SOLICITUD_CONSOLIDACION";

      const newConsolidatedShipment = await tx.consolidatedShipment.create({
        data: {
  gmcShipmentNumber: masterTracking,
  status: initialStatus,
  destinationCountryCode: countryCode,
  ...(shippingAddressText ? { shippingAddress: shippingAddressText } : {}),
  userId: userId,
  weightLbs: finalWeight ? parseFloat(finalWeight) : undefined,
  lengthIn: finalDimensions?.length ? parseFloat(finalDimensions.length) : undefined,
  widthIn: finalDimensions?.width ? parseFloat(finalDimensions.width) : undefined,
  heightIn: finalDimensions?.height ? parseFloat(finalDimensions.height) : undefined,
  declaredValue: finalValue ? parseFloat(finalValue) : 0,
  tenant_id: tenant?.id || null,
  serviceType: selectedRate ? (selectedRate.service?.toLowerCase().includes("maritim") || selectedRate.service?.toLowerCase().includes("ocean") ? "OCEAN_CONSOLIDATION" : "AIR") : (body.serviceType || body.type || "CONSOLIDATION"),
},
      });

      await tx.package.updateMany({
        where: { id: { in: packageIds } },
        data: {
          status: (isAdmin && finalWeight) ? "CONSOLIDADO" : "EN_PROCESO_CONSOLIDACION",
          consolidatedShipmentId: newConsolidatedShipment.id,
        },
      });

      // Retornamos datos
      return { shipment: newConsolidatedShipment, userData: user };
    });

    const { shipment, userData } = transactionResult;

    // ============================================================
    // 📧 NOTIFICACIONES (CORREGIDO Y MULTILINGÜE)
    // ============================================================
    if (shipment.status === "SOLICITUD_CONSOLIDACION" && userData?.email) {
        
        // 🔥 CORRECCIÓN 3: Detección de idioma y uso de diccionario
       const userLang = (userData as any).preferredLocale || (userData as any).language || 'en';
        const t = getT(userLang);

        // 1. Email al Cliente (Ahora pasa el idioma userLang)
        await sendConsolidationRequestEmail(
            userData.email, 
            userData.name || 'Cliente', 
            packageIds.length, 
            shipment.gmcShipmentNumber,
            userLang // 👈 Vital para que el email salga en Inglés/Español correcto
        );

        // 2. Alerta al Admin (Siempre llega en el idioma por defecto del admin o ES/EN)
        await sendAdminConsolidationAlert(
            userData.name || 'Cliente Desconocido', 
            packageIds.length, 
            shipment.gmcShipmentNumber
        );

        // 3. Notificación en Dashboard (Usando diccionario 't')
        await sendNotification({
            userId: userId,
            title: t.consolidationTitle, // Ej: "Consolidation Request Received"
            message: `${t.consolidationBody} (${packageIds.length} pkgs)`, // Ej: "We have received..."
            type: "INFO"
        });
    }

    return NextResponse.json({
        success: true,
        message: "Procesado correctamente.",
        masterTracking: shipment.gmcShipmentNumber
    }, { status: 201 });

  } catch (error: any) {
    console.error("Error en consolidación:", error);
    return NextResponse.json({ message: error.message }, { status: 400 });
  }
}