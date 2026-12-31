import prisma from '@/lib/prisma';
import Link from 'next/link';
import { 
  Truck, 
  Clock, 
  AlertCircle, 
  ArrowLeft,
  PackageOpen,
  CheckCircle,
  FileWarning,
  ChevronRight,
  Calendar,
  Package,
  Plane,
  MapPin,
  Ship // 🔥 Se importó el icono del barco
} from 'lucide-react';
import MenuAccionesConsolidacion from '@/components/admin/MenuAccionesConsolidacion';
import ConsolidationCard from '@/components/admin/ConsolidationCard'; 
import SearchConsolidations from '@/components/admin/SearchConsolidations';
import CashPaymentButton from '@/components/admin/CashPaymentButton';
import BotonConfirmarZelle from '@/components/admin/BotonConfirmarZelle';
import EditConsolidationButton from '@/components/admin/EditConsolidationButton';

// 👇 1. IMPORTAR EL COMPONENTE NUEVO
import BotonComprarLabelConsolidado from '@/components/admin/BotonComprarLabelConsolidado';

export const dynamic = 'force-dynamic';

export default async function ConsolidacionesPage({
  searchParams,
}: {
  searchParams?: { q?: string };
}) {
  const query = searchParams?.q || '';
  
  const consolidacionesDB = await prisma.consolidatedShipment.findMany({
    where: {
        // 🔥 CORRECCIÓN: Se añadió 'OCEAN_CONSOLIDATION' a la lista permitida
        serviceType: { in: ['CONSOLIDATION', 'SHIPPING_INTL', 'LOCAL_DELIVERY', 'OCEAN_CONSOLIDATION', 'PICKUP', 'STORE_PICKUP', 'STORAGE_FEE'] },
        ...(query ? {
            OR: [
                { user: { name: { contains: query, mode: 'insensitive' } } },
                { gmcShipmentNumber: { contains: query, mode: 'insensitive' } },
                { finalTrackingNumber: { contains: query, mode: 'insensitive' } }
            ]
        } : {})
    },
    include: {
      user: true,
      packages: true
    },
    orderBy: { updatedAt: 'desc' } 
  });

const consolidaciones = consolidacionesDB.filter(c => {
    const isPickup = c.serviceType === 'PICKUP' || 
        c.serviceType === 'STORE_PICKUP' ||
        c.gmcShipmentNumber?.startsWith('PICKUP');
    if (isPickup) return true; // Siempre mostrar Store Pickups
    const cantidadDePaquetes = c.packages?.length || 0;
    if (cantidadDePaquetes <= 1 && c.status !== 'PENDIENTE_ZELLE') {
        return false; 
    }
    return true; 
});
const listosParaDespachar = consolidaciones.filter(c => {
    const s = c.status;
    const isPaidState = s === 'PAGADO' || s === 'POR_ENVIAR' || s === 'PAID' || s === 'LISTO_PARA_ENVIO' || s === 'LISTO PARA ENVIO';
    const hasMoney = (c.totalAmount || 0) > 0;
    const isPickup = c.serviceType === 'PICKUP' || 
        c.serviceType === 'STORE_PICKUP' ||
        c.gmcShipmentNumber?.startsWith('PICKUP');
    return isPaidState && hasMoney && !isPickup;
});

  const esperandoPago = consolidaciones.filter(c => c.status === 'PENDIENTE_PAGO' || c.status === 'PENDIENTE_ZELLE');
  const pickupsListosParaRecoger = consolidaciones.filter(c => {
    const isPickup = c.serviceType === 'PICKUP' || 
        c.serviceType === 'STORE_PICKUP' ||
        c.gmcShipmentNumber?.startsWith('PICKUP');
    return isPickup && c.status === 'PAGADO';
});

  function isZeroError(envio: any) {
      return (envio.totalAmount || 0) === 0 && (envio.status === 'LISTO_PARA_ENVIO' || envio.status === 'LISTO PARA ENVIO');
  }

  const pendientesProcesar = consolidaciones.filter(c => {
    const s = c.status;
    const isPaidState = s === 'PAGADO' || s === 'POR_ENVIAR' || s === 'PAID' || s === 'LISTO_PARA_ENVIO' || s === 'LISTO PARA ENVIO';
    const isZeroMoney = (c.totalAmount || 0) === 0;

   if (s === 'PENDIENTE_PAGO') return false;
if (s === 'PENDIENTE_ZELLE') return false;
    if (isPaidState && !isZeroMoney) return false; 
    
    if (s === 'ENVIADO' || s === 'ENTREGADO' || s === 'CANCELADO' || s === 'EN_REPARTO' || s === 'EN_ALMACEN_DESTINO' || s === 'EN_RUTA' || s === 'EN_TRANSITO') return false;
    
    if ((!c.packages || c.packages.length <= 1) && !isZeroError(c)) return false; 

    return true;
  });

  return (
    <div className="p-6 bg-gray-50 min-h-screen font-sans overflow-x-hidden">
      <div className="max-w-7xl mx-auto">
        {/* HEADER */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
            <div>
                <h1 className="text-3xl font-bold text-gray-900 flex items-center gap-3">
                    <PackageOpen className="text-blue-600" />
                    Consolidation Management
                </h1>
               <p className="text-gray-500 mt-1">Active Cycle: Request ➝ Measurements ➝ Payment ➝ Dispatch.</p>
            </div>
            <SearchConsolidations />
        </div>

        <div className="space-y-10">
            {/* 1. PENDIENTES */}
            {pendientesProcesar.length > 0 && (
                <div className="bg-white rounded-2xl p-6 shadow-md border-l-4 border-orange-500 relative overflow-hidden">
                    <div className="flex justify-between items-center mb-4">
                        <h2 className="text-xl font-bold flex items-center gap-2 text-orange-800">
                            <AlertCircle className="text-orange-600"/> Pending Processing ({pendientesProcesar.length})
                        </h2>
                    </div>
                    <div className="flex overflow-x-auto snap-x snap-mandatory gap-4 pb-4 -mx-2 px-2 scroll-smooth">
                        {pendientesProcesar.map((envio) => {
                             const isError = isZeroError(envio);
                             return (
                                <div key={envio.id} className="relative snap-start shrink-0 w-full md:w-[400px]">
                                    {isError && (
                                        <div className="absolute -top-2 -right-1 z-10 bg-red-100 text-red-600 text-[10px] font-bold px-2 py-1 rounded-full border border-red-200 flex items-center gap-1 shadow-sm">
                                            <FileWarning size={12}/> Requiere Precio
                                        </div>
                                    )}
                                    <ConsolidationCard request={envio} />
                                </div>
                             );
                        })}
                    </div>
                </div>
            )}

            {/* 2. ESPERANDO PAGO */}
            {esperandoPago.length > 0 && (
                <div className="bg-white rounded-2xl p-6 shadow-sm border border-gray-200">
                    <h2 className="text-lg font-bold mb-4 flex items-center gap-2 text-gray-700">
                        <Clock className="text-yellow-500"/> Awaiting Payment ({esperandoPago.length})
                    </h2>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                         {esperandoPago.map((envio) => {
                             const isLocalDelivery = envio.serviceType === 'LOCAL_DELIVERY' || envio.courierService?.toLowerCase().includes('local delivery');
                             const isOcean = envio.serviceType === 'OCEAN_CONSOLIDATION'; // 🔥 Nuevo reconocimiento
                             const isPickup = envio.serviceType === 'PICKUP' || envio.gmcShipmentNumber?.startsWith('PICKUP');

                             return (
                                <div key={envio.id} className="p-4 rounded-xl border border-gray-200 flex flex-col gap-2 bg-gray-50">
                                    <div>
                                        <div className="flex items-center gap-2 mb-1">
                                            <span className="text-[10px] font-bold bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded">PENDING</span>
                                            
                                           {/* 🔥 Etiquetas dinámicas adaptadas al nuevo servicio */}
{isLocalDelivery ? (
    <span className="text-[10px] font-bold bg-black text-white px-2 py-0.5 rounded flex items-center gap-1"><MapPin size={10}/> LOCAL</span>
) : isOcean ? (
    <span className="text-[10px] font-bold bg-blue-600 text-white px-2 py-0.5 rounded flex items-center gap-1"><Ship size={10}/> OCEAN</span>
) : isPickup ? (
    <span className="text-[10px] font-bold bg-green-100 text-green-700 px-2 py-0.5 rounded flex items-center gap-1"><Package size={10}/> STORE PICKUP</span>
) : (
    <span className="text-[10px] font-bold bg-purple-100 text-purple-700 px-2 py-0.5 rounded flex items-center gap-1"><Plane size={10}/> AIR</span>
)}
                                        </div>
                                        <h3 className="font-bold text-gray-800 line-clamp-1">{envio.user?.name}</h3>
                                        <p className="text-sm text-gray-500 font-mono">
                                            {envio.weightLbs} lb • {envio.gmcShipmentNumber}
                                        </p>
                                    </div>
                                  <div className="border-t border-gray-200 pt-2 mt-1">
     <div className="flex justify-between items-center mb-2">
        <p className="text-sm font-semibold text-gray-600">{envio.packages?.length || 0} boxes · pending payment</p>
        {envio.status === 'PENDIENTE_PAGO' && !isLocalDelivery && !isPickup && (
            <EditConsolidationButton shipment={envio} />
        )}
    </div>
   {isPickup && (
    <CashPaymentButton shipmentId={envio.id} shipmentNumber={envio.gmcShipmentNumber || ''} />
)}
{envio.status === 'PENDIENTE_ZELLE' && (
    <BotonConfirmarZelle
      consolidationId={envio.id}
      userName={envio.user?.name || ''}
      userEmail={envio.user?.email || ''}
      carrier={envio.selectedCourier}
      service={envio.courierService}
      weightLbs={envio.weightLbs}
      packageCount={envio.packages?.length || 0}
      expectedAmount={Number(envio.totalAmount || 0)}
      walletUsed={Number(envio.walletUsed || 0)}
      promoDiscount={Number(envio.promoDiscount || 0)}
      promoCode={(envio.paymentBreakdown as any)?.pending?.promoCode || null}
    />
)}
</div>
                                </div>
                             )
                         })}
                    </div>
                </div>
            )}

            {/* 🏪 STORE PICKUP — READY FOR COLLECTION */}
{pickupsListosParaRecoger.length > 0 && (
    <div className="bg-white rounded-2xl p-6 shadow-md border border-emerald-100">
        <h2 className="text-xl font-bold mb-4 flex items-center gap-2 text-emerald-700">
            <Package className="text-emerald-600"/> Store Pickup — Ready for Collection ({pickupsListosParaRecoger.length})
        </h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {pickupsListosParaRecoger.map((envio) => {
                const appointment = envio.courierService?.replace('Cita: ', '') === 'Recogida en Tienda' 
    ? 'Store Pickup' 
    : envio.courierService?.replace('Cita: ', '') || 'No appointment';
                return (
                    <div key={envio.id} className="p-4 rounded-xl border border-emerald-200 bg-emerald-50">
                        <div className="flex items-center gap-2 mb-2">
                            <span className="text-[10px] font-bold bg-emerald-600 text-white px-2 py-0.5 rounded">PAID</span>
                            <span className="text-[10px] font-bold bg-green-100 text-green-700 px-2 py-0.5 rounded flex items-center gap-1">
                                <Package size={10}/> STORE PICKUP
                            </span>
                        </div>
                        <h3 className="font-bold text-gray-800">{envio.user?.name}</h3>
                        <p className="text-xs text-gray-500 font-mono mb-1">{envio.gmcShipmentNumber}</p>
                        <div className="flex items-center gap-1 text-xs text-blue-600 mb-1">
                            <Calendar size={12}/>
                            <span>{appointment}</span>
                        </div>
                        <div className="flex items-center gap-1 text-xs text-gray-500 mb-3">
                            <Package size={12}/>
                            <span>{envio.packages?.length || 0} packages • {envio.weightLbs} lbs</span>
                        </div>
                        <div className="border-t border-emerald-200 pt-2">
    <p className="font-bold text-emerald-700 mb-2">${envio.totalAmount?.toFixed(2)}</p>
    <CashPaymentButton
                                shipmentId={envio.id} 
                                shipmentNumber={envio.gmcShipmentNumber || ''}
                                deliverOnly={true}
                            />
                        </div>
                    </div>
                );
            })}
        </div>
    </div>
)}

            {/* 3. LISTOS PARA DESPACHAR */}
            {listosParaDespachar.length > 0 ? (
                <div className="bg-white rounded-2xl p-6 shadow-md border border-green-100">
                    <h2 className="text-xl font-bold mb-4 flex items-center gap-2 text-green-700">
                        <Truck className="animate-pulse"/> Ready to Dispatch ({listosParaDespachar.length})
                    </h2>
                    <div className="grid gap-4">
                        {listosParaDespachar.map((envio) => {
                            const courier = envio.selectedCourier?.toLowerCase() || '';
                            const service = envio.courierService?.toLowerCase() || '';
                            const esGaspMaker = courier.includes('gasp') || courier.includes('maritimo');
                            
                            const isLocalDelivery = envio.serviceType === 'LOCAL_DELIVERY' || service.includes('local delivery');
                            const isOcean = envio.serviceType === 'OCEAN_CONSOLIDATION'; // 🔥 Nuevo reconocimiento
                            const isPickup = envio.serviceType === 'PICKUP' || envio.gmcShipmentNumber?.startsWith('PICKUP');

                            return (
                                <div key={envio.id} className="bg-green-50/50 p-4 rounded-xl border border-green-200 flex flex-col md:flex-row justify-between items-center gap-4 relative group">
                                    
                                    {/* 🔥 Borde izquierdo coloreado dinámicamente */}
                                    <div className={`absolute top-0 bottom-0 left-0 w-1.5 rounded-l-xl ${
                                        isLocalDelivery ? 'bg-black' : isOcean ? 'bg-blue-600' : 'bg-purple-500'
                                    }`}></div>

                                    <div className="pl-3 w-full md:w-auto flex-1">
                                        <div className="flex items-center gap-2 mb-1">
                                            <span className="bg-green-600 text-white px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide">PAGADO & LISTO</span>
                                            
                                            {/* 🔥 Etiquetas dinámicas adaptadas al nuevo servicio */}
                                            {isLocalDelivery ? (
                                                <span className="bg-black text-white px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide flex items-center gap-1 border border-gray-800">
                                                    <Truck size={10}/> DELIVERY LOCAL
                                                </span>
                                            ) : isOcean ? (
                                                <span className="bg-blue-600 text-white px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide flex items-center gap-1 border border-blue-700">
                                                    <Ship size={10}/> OCEAN
                                                </span>
                                            ) : (
                                                <span className="bg-purple-100 text-purple-800 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide flex items-center gap-1 border border-purple-200">
                                                    <Plane size={10}/> INT. / AIR
                                                </span>
                                            )}

                                            <span className="text-xs text-gray-500 font-mono ml-2">#{envio.gmcShipmentNumber}</span>
                                        </div>
                                        <h3 className="font-bold text-lg text-gray-900">{envio.user?.name}</h3>
                                        <div className="flex gap-4 text-sm text-gray-600 mt-1">
                                            <span>⚖️ {envio.weightLbs} lb</span>
                                            <span>📦 {envio.packages?.length || 0} {envio.packages?.length === 1 ? 'Box' : 'Boxes'}</span>
                                            <span className={`font-bold uppercase ${
                                                isLocalDelivery ? 'text-gray-800' : isOcean ? 'text-blue-700' : 'text-purple-700'
                                            }`}>
                                                                                      {envio.selectedCourier || 'Sin Courier'}
                                            </span>
                                        </div>
                                        {envio.courierService && (
                                            <p className="text-sm text-gray-500 mt-1">{envio.courierService}</p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-4 w-full md:w-auto justify-end">
                                        <div className="text-right mr-2">
                                            <p className="text-xs text-gray-400 uppercase font-bold tracking-wide">Total Paid</p>
                                            <p className="font-bold text-green-700 text-xl">${envio.totalAmount?.toFixed(2)}</p>
                                        </div>
                                        
                                       {!esGaspMaker && !isLocalDelivery && (
                                       <BotonComprarLabelConsolidado consolidationId={envio.id} />
                                        )}

                                        <MenuAccionesConsolidacion shipment={envio} />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            ) : (
                <div className="text-center py-8 opacity-50">
                    <CheckCircle className="mx-auto text-gray-300 mb-2"/>
                    <p className="text-sm text-gray-400"> No paid shipments ready to dispatch.</p>
                </div>
            )}
        </div>
      </div>
    </div>
  );
}