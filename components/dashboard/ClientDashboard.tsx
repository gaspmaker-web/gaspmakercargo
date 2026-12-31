"use client";

import React, { useState, useEffect } from 'react';
import type { User } from 'next-auth';
import type { Package, ConsolidatedShipment } from '@prisma/client';
import AddressCard from '@/components/AddressCard';
import VirtualMailboxCard from '@/components/VirtualMailboxCard';
import InvoiceUploadButton from '@/components/dashboard/InvoiceUploadButton';
import SinglePackageQuoteModal from '@/components/dashboard/SinglePackageQuoteModal';
import ShippingAddressPicker from '@/components/dashboard/ShippingAddressPicker';
import WarehousePickupModal from '@/components/dashboard/WarehousePickupModal';
import Link from 'next/link'; 
import { useRouter } from 'next/navigation';
import { useTranslations, useLocale } from 'next-intl'; 
import { 
    Gift, ArrowRight, X as ClearIcon, Truck, FileText, Package as PackageIcon, 
    CreditCard, CheckCircle, AlertCircle, ChevronRight, 
    UploadCloud, Box, Scale, Calendar, Loader2, ChevronDown, ChevronUp, FileCheck,
    MapPin, Clock, DollarSign, X, Lock, AlertTriangle,
    ShoppingBag, Plane, Ship, Search 
} from 'lucide-react';

// --- TIPO EXTENDIDO PARA LOS CÁLCULOS ---
type PackageWithFees = Package & {
    daysInWarehouse?: number;
    storageFee?: number;
    pickupHandlingFee?: number;
    volumeCft?: number;
    isBlocked?: boolean; 
};

// --- Componentes Reutilizables ---
const KpiCard = ({ value, label, isAlert }: { value: string | number, label: string, isAlert?: boolean }) => (
    <div className={`p-4 rounded-xl shadow-lg text-center h-full flex flex-col justify-center items-center ${isAlert ? 'bg-red-50 border border-red-100' : 'bg-white'}`}>
      <p className={`text-2xl md:text-3xl font-bold ${isAlert ? 'text-red-600' : 'text-gasp-maker-dark-gray'}`}>{value}</p>
      <p className={`text-xs md:text-sm ${isAlert ? 'text-red-500' : 'text-gray-500'} mt-1`}>{label}</p>
    </div>
);

interface ClientDashboardProps {
  user: User & { address?: string; suiteNo?: string; cityZip?: string; country?: string; phone?: string; countryCode?: string; isUSClient?: boolean; };
  packages: PackageWithFees[]; 
  totalDebt: number; 
  pendingBillsCount?: number;
  clientSummary?: { totalDebt: number; hasDebt: boolean; blockedPackages: number; pendingConsolidationsCount: number; itemsPending: number } | null;
  inTransitCount?: number;
  enDestinoCount?: number;
  hasMailbox?: boolean;
  needsKycUpload?: boolean;
  planType?: string | null;
  savedCards?: any[]; 
}

export default function ClientDashboard({ 
    user, 
    packages, 
    totalDebt, 
    pendingBillsCount = 0, 
    clientSummary = null,
    inTransitCount = 0,
    enDestinoCount = 0,
    hasMailbox = false,     
    needsKycUpload = false,
    planType = null,
    savedCards = [] 
}: ClientDashboardProps) {
    
  const t = useTranslations('Dashboard'); 
  const locale = useLocale(); 
  const router = useRouter();

  const [selectedPkgs, setSelectedPkgs] = useState<string[]>([]);
  const [isConsolidating, setIsConsolidating] = useState(false);
  const [isExpanded, setIsExpanded] = useState(true);
  const [trackingSearch, setTrackingSearch] = useState('');

  const [consolidationType, setConsolidationType] = useState<'AERIAL' | 'LOCAL' | 'OCEAN'>('AERIAL');

  const [isPickupModalOpen, setIsPickupModalOpen] = useState(false);
  const [isConsolidateModalOpen, setIsConsolidateModalOpen] = useState(false);
  const [consolidationEstimate, setConsolidationEstimate] = useState<{air?: number; ocean?: number; local?: number; handlingFee?: number; processingFeePct?: number; airProcessing?: number; oceanProcessing?: number; airTotal?: number; oceanTotal?: number} | null>(null);
  const [isLoadingEstimate, setIsLoadingEstimate] = useState(false);
  const [singleQuoteType, setSingleQuoteType] = useState<'AERIAL' | 'OCEAN' | null>(null);
  const [shippingAddressId, setShippingAddressId] = useState<string | null>(null); 
  
  const [showPssBanner, setShowPssBanner] = useState(true);

  // 1. FILTRADO
  const displayPackages = packages.filter(pkg => 
      pkg.status === 'RECIBIDO_MIAMI' || 
      pkg.status === 'PENDIENTE' || 
      pkg.status === 'PRE_ALERTADO' || 
      pkg.status === 'EN_ALMACEN' ||
      pkg.status === 'EN_PROCESAMIENTO' ||
      pkg.status === 'RECEIVED' 
  );

  const packagesInMiami = packages.filter(p => 
      p.status === 'RECIBIDO_MIAMI' || 
      p.status === 'EN_ALMACEN' || 
      p.status === 'RECEIVED' 
  );
  // Con resumen del servidor: mismos tres estados que la app. Sin resumen: conteo de facturas.
  const hasPendingAction = clientSummary ? clientSummary.hasDebt : pendingBillsCount > 0;
  const hasToQuote = !!clientSummary && !clientSummary.hasDebt && clientSummary.pendingConsolidationsCount > 0;

  // ✈️ EVALUACIÓN AUTOMÁTICA PARA SERVICIO AÉREO
  const totalWeightInWarehouse = displayPackages.reduce((acc, p) => acc + (Number(p.weightLbs) || 0), 0);

  // --- SELECCIONAR TODO (solo lo visible y sin bloqueados por deuda) ---
  const selectableVisible = displayPackages.filter((p: any) => {
      if (p.isBlocked) return false;
      const q = trackingSearch.trim().toLowerCase();
      if (!q) return true;
      return (p.carrierTrackingNumber || '').toLowerCase().includes(q) ||
             (p.gmcTrackingNumber || '').toLowerCase().includes(q) ||
             (p.description || '').toLowerCase().includes(q);
  });
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((p: any) => selectedPkgs.includes(p.id));
  const handleSelectAllVisible = () => {
      const ids = selectableVisible.map((p: any) => p.id);
      setSelectedPkgs(prev => allVisibleSelected
          ? prev.filter(id => !ids.includes(id))
          : Array.from(new Set([...prev, ...ids])));
  };
  const isAerialReady = totalWeightInWarehouse >= 100;

  // --- LÓGICA DE SELECCIÓN ---
  const togglePackage = (id: string, isBlocked?: boolean) => {
      if (isBlocked) {
          router.push(`/${locale}/dashboard-cliente/pagar-facturas`); 
          return;
      }

      if (selectedPkgs.includes(id)) {
          setSelectedPkgs(prev => prev.filter(pId => pId !== id));
      } else {
          setSelectedPkgs(prev => [...prev, id]);
      }
  };

const selectedPackagesData = packages.filter(p => selectedPkgs.includes(p.id));
const totalSelectedWeight = selectedPackagesData.reduce((acc, p) => acc + (Number(p.weightLbs) || 0), 0);
const totalSelectedVolume = selectedPackagesData.reduce((acc, p) => acc + (Number(p.volumeCft) || 0), 0);

 // =========================================================================
  // 🚚 ACCIÓN 1: CONSOLIDAR / LOCAL DELIVERY / OCEAN
  // =========================================================================
  const handleConsolidateClick = async (type: 'AERIAL' | 'LOCAL' | 'OCEAN') => {
      if (selectedPkgs.length === 0) return;

      const isVip = planType === 'VIP_WHOLESALE';

           // 🔥 LÍMITES INTELIGENTES
      if (type === 'LOCAL' && totalSelectedWeight > 2000) {
          const msg = t.has('alertLocalWeightLimit')
            ? t('alertLocalWeightLimit', { weight: totalSelectedWeight.toFixed(2) })
            : `⚠️ Límite de camión excedido.\nPara Local Delivery el máximo es 2,000 lbs. Tienes ${totalSelectedWeight.toFixed(2)} lbs.`;
          alert(msg);
          return;
      }
            // 🔥 VALIDACIÓN DE FACTURAS CORREGIDA PARA OMITIR SOBRES
      const packagesWithoutInvoice = selectedPackagesData.filter(p => {
          const isDocument = p.courier === 'Buzón Virtual' || (p.carrierTrackingNumber || '').startsWith('DOC-') || (p.gmcTrackingNumber || '').startsWith('GMC-DOC-');
          return !p.invoiceUrl && !isDocument; 
      });

      if (packagesWithoutInvoice.length > 0) {
          const names = packagesWithoutInvoice.map(p => p.carrierTrackingNumber || p.gmcTrackingNumber).join('\n- ');
          alert(`${t('alertMissingInvoice')}\n\n- ${names}`); 
          return; 
      }

      if (selectedPkgs.length === 1 && (type === 'AERIAL' || type === 'OCEAN')) {
        setSingleQuoteType(type);
        return;
      }
      setConsolidationType(type);
      setConsolidationEstimate(null);
      setIsConsolidateModalOpen(true);

      const fetchEstimate = async () => {
        setIsLoadingEstimate(true);
        const countryCode = ((user as any)?.countryCode || '').toUpperCase();
        try {
          const [airRes, oceanRes, ratesRes] = await Promise.all([
            fetch('/api/rates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weightLbs: totalSelectedWeight, serviceType: 'SHIPPING_INTL', destination: { countryCode, country: countryCode } }) }),
            fetch('/api/rates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weightLbs: totalSelectedWeight, serviceType: 'OCEAN_CONSOLIDATION', auraPieces: [{ length: 48, width: 40, height: Math.ceil(totalSelectedVolume * 1728 / (48 * 40)), weight: totalSelectedWeight }], destination: { countryCode, country: countryCode } }) }),
            fetch('/api/tenant/rates-public')
          ]);
          const airData = await airRes.json();
          const oceanData = await oceanRes.json();
          const publicRates = await ratesRes.json();
          // All rates from DB — no hardcoded values
          const handlingRate = isVip ? (publicRates?.handling_vip ?? 0.50) : (publicRates?.handling_standard ?? 0.60);
          const processingFeePct = isVip ? (publicRates?.processing_fee_vip_pct ?? 0) : (publicRates?.processing_fee_pct ?? 0.044);
          const vipMinWeight = publicRates?.['vip_wholesale_min_weight__' + countryCode] ?? 230;
          const vipRateAir = publicRates?.['vip_wholesale_rate_air__' + countryCode] ?? 0;
          const airRate = airData?.rates?.find((r: any) => r.carrier === 'Gasp Maker Cargo' && !r.service?.toLowerCase().includes('maritime'));
          const oceanRate = oceanData?.rates?.find((r: any) => r.carrier === 'Gasp Maker Cargo' && r.service?.toLowerCase().includes('maritime'));
          const rawAirFreight = airRate?.price || 0;
          const airFreight = (isVip && totalSelectedWeight >= vipMinWeight && vipRateAir > 0)
            ? parseFloat((totalSelectedWeight * vipRateAir).toFixed(2))
            : rawAirFreight;
          const oceanFreight = oceanRate?.price || 0;
          const vipFreeDaysStart = publicRates?.vip_free_days_start ?? 22;
          const vipFreeDaysEnd = publicRates?.vip_free_days_end ?? 28;
          let chargeableCount = selectedPkgs.length;
          if (isVip) {
            chargeableCount = selectedPackagesData.filter((pkg: any) => {
              const day = new Date(pkg.createdAt || Date.now()).getDate();
              return !(day >= vipFreeDaysStart && day <= vipFreeDaysEnd);
            }).length;
          }
          const handlingFee = chargeableCount * handlingRate;
          const airProcessing = isVip ? 0 : (airFreight + handlingFee) * processingFeePct;
          const oceanProcessing = isVip ? 0 : (oceanFreight + handlingFee) * processingFeePct;
          setConsolidationEstimate({
            air: airFreight,
            ocean: oceanFreight,
            local: (() => {
  const flatRate = publicRates?.local_pre_built_pallet_flat || 163.95;
  const palletVolume = 40 * 48 * 72 / 1728;
  const palletsNeeded = Math.ceil(totalSelectedVolume / palletVolume);
  return flatRate * palletsNeeded;
})(),
            handlingFee,
            processingFeePct,
            airProcessing,
            oceanProcessing,
            airTotal: airFreight + handlingFee + airProcessing,
            oceanTotal: oceanFreight + handlingFee + oceanProcessing
          });
        } catch(e) { console.error(e); } finally { setIsLoadingEstimate(false); }
      };
      fetchEstimate();
  };

  // 🔥 LÓGICA REAL DE CONSOLIDACIÓN / ENVÍO
  const onConfirmConsolidation = async () => {
      setIsConsolidating(true);
      try {
          let dynamicServiceType = 'CONSOLIDATION';
          if (consolidationType === 'LOCAL') dynamicServiceType = 'LOCAL_DELIVERY';
          if (consolidationType === 'OCEAN') dynamicServiceType = 'OCEAN_CONSOLIDATION';

          const res = await fetch('/api/consolidate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                  packageIds: selectedPkgs,
                  shippingAddressId,
                  type: dynamicServiceType, 
                  serviceType: dynamicServiceType 
              })
          });

          if (res.ok) {
              setIsConsolidateModalOpen(false);
              setSelectedPkgs([]);
              router.refresh();
          } else {
              const data = await res.json();
              alert(data.message || t('errorGeneric'));
          }
      } catch (error) {
          console.error(error);
          alert(t('errorConnection'));
      } finally {
          setIsConsolidating(false);
      }
  };

  // =========================================================================
  // 🚗 ACCIÓN 2: RECOGER EN BODEGA (PICKUP)
  // =========================================================================
  const handleOpenPickupModal = () => {
    if (selectedPkgs.length === 0) return;
    setIsPickupModalOpen(true);
  };


  const totalStorageFee = selectedPackagesData.reduce((acc, p) => acc + (p.storageFee || 0), 0);
  
  const totalHandlingFee = selectedPackagesData.reduce((acc, p) => {
      const isDocument = p.courier === 'Buzón Virtual' || (p.carrierTrackingNumber || '').startsWith('DOC-') || (p.gmcTrackingNumber || '').startsWith('GMC-DOC-');
      if (isDocument) {
          const documentPickupFee = 0.00; 
          return acc + documentPickupFee;
      }
      return acc + (p.pickupHandlingFee || 0);
  }, 0);

  const grandTotalPickup = totalStorageFee + totalHandlingFee;

  const handlePackageAction = (e: React.MouseEvent, pkg: PackageWithFees) => {
      e.stopPropagation(); 
      if (pkg.isBlocked) { router.push(`/${locale}/dashboard-cliente/pagar-facturas`); return; }
      router.push(`/dashboard-cliente/paquetes/${pkg.id}`);
  };

  return (
    <div className="bg-gray-100 min-h-screen p-3 sm:p-6 lg:p-8 font-montserrat pb-32 relative">
      <div className="max-w-7xl mx-auto">
        
       {/* Header */}
       <div className="mb-6 md:mb-8 mt-2 hidden sm:flex justify-between items-end">
            <div>
                <h1 className="text-2xl md:text-3xl font-bold text-gasp-maker-dark-gray font-garamond">
                    {t('welcome', { name: (user as any).name || 'Cliente' })}
                </h1>
            </div>
            {selectedPkgs.length > 0 && (
                <div className="bg-blue-600 text-white px-3 py-1 rounded-full text-xs font-bold animate-in fade-in flex items-center gap-2">
                    {selectedPkgs.length} {t('selectedCount')} 
                    <span className="bg-blue-800 px-1.5 py-0.5 rounded text-[10px]">{totalSelectedWeight.toFixed(1)} lbs</span>
                </div>
            )}
               </div>
        {/* PSS Banner */}
        {showPssBanner && (
            <div className="relative bg-gradient-to-r from-amber-500 to-orange-500 text-white rounded-2xl p-4 mb-6 shadow-lg flex items-start gap-3 animate-in slide-in-from-top duration-500">
                <div className="bg-white/20 p-2 rounded-full shrink-0 mt-0.5">
                    <AlertTriangle size={18} className="text-white" />
                </div>
                <div className="flex-1 min-w-0">
                    <p className="font-bold text-sm mb-0.5">⚓ {t('pssBannerTitle')}</p>
                    <p className="text-xs text-white/90 leading-relaxed">
                        {t.rich('pssBannerDesc', {
                            strong: (chunks) => <strong>{chunks}</strong>
                        })}
                    </p>
                </div>
                <button
                    onClick={() => setShowPssBanner(false)}
                    className="text-white/70 hover:text-white transition-colors shrink-0 mt-0.5"
                >
                    <X size={18} />
                </button>
            </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 md:gap-6 mt-6 sm:mt-0 mb-8">
            <div className="lg:col-span-8 xl:col-span-9 flex">
                <div className="w-full h-full">
                    <AddressCard recipient={(user as any).name || 'Cliente'} suiteNo={(user as any).suiteNo || 'GMC-PENDING'} address={(user as any).miamiAddress?.address} cityZip={(user as any).miamiAddress?.city} country={(user as any).miamiAddress?.country} phone={(user as any).miamiAddress?.phone} />
                </div>
            </div>
            
            <div className="lg:col-span-4 xl:col-span-3 flex">
                <div className="w-full h-full">
                  <VirtualMailboxCard 
                    hasMailbox={hasMailbox} 
                    needsKycUpload={needsKycUpload} 
                    planType={planType} 
                    savedCards={savedCards} 
                  /> 
                </div>
            </div>
        </div>
        
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-6 mb-8">
            <Link href="/dashboard-cliente/pre-alerta" className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 hover:shadow-md hover:border-blue-200 transition-all group flex flex-col justify-between h-full">
                <div className="bg-blue-50 w-10 h-10 rounded-lg flex items-center justify-center text-blue-600 mb-3 group-hover:bg-blue-600 group-hover:text-white transition-colors"><PackageIcon size={20} /></div>
                <div><h3 className="font-bold text-gray-800 text-sm mb-1 leading-tight">{t('actionPreAlert')}</h3><p className="text-[10px] text-gray-500 leading-snug">{t('descPreAlert')}</p></div>
            </Link>
            
            <Link href={`/${locale}/dashboard-cliente/compras`} className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 hover:shadow-md hover:border-[#e6c200] transition-all group flex flex-col justify-between h-full">
                <div className="bg-yellow-50 w-10 h-10 rounded-lg flex items-center justify-center text-[#e6c200] mb-3 group-hover:bg-[#e6c200] group-hover:text-black transition-colors"><ShoppingBag size={20} /></div>
                <div><h3 className="font-bold text-gray-800 text-sm mb-1 leading-tight">Personal Shopper</h3><p className="text-[10px] text-gray-500 leading-snug">{t.has('personalShopperDesc') ? t('personalShopperDesc') : 'Compra en USA sin tarjeta'}</p></div>
            </Link>

            <Link href="/dashboard-cliente/solicitar-pickup" className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 hover:shadow-md hover:border-orange-200 transition-all group flex flex-col justify-between h-full">
                <div className="bg-orange-50 w-10 h-10 rounded-lg flex items-center justify-center text-orange-600 mb-3 group-hover:bg-orange-600 group-hover:text-white transition-colors"><Truck size={20} /></div>
                <div><h3 className="font-bold text-gray-800 text-sm mb-1 leading-tight">{t('actionPickup')}</h3><p className="text-[10px] text-gray-500 leading-snug">{t('descPickup')}</p></div>
            </Link>
            
            <Link href="/dashboard-cliente/historial-solicitudes" className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 hover:shadow-md hover:border-purple-200 transition-all group flex flex-col justify-between h-full">
                <div className="bg-purple-50 w-10 h-10 rounded-lg flex items-center justify-center text-purple-600 mb-3 group-hover:bg-purple-600 group-hover:text-white transition-colors"><FileText size={20} /></div>
                <div><h3 className="font-bold text-gray-800 text-sm mb-1 leading-tight">{t('actionHistory')}</h3><p className="text-[10px] text-gray-500 leading-snug">{t('descHistory')}</p></div>
            </Link>
        </div>

        {/* --- CONTENIDO PRINCIPAL --- */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          
          <div className="lg:col-span-2 space-y-4">

            {/* ✈️ ALERTA PROACTIVA: CONSOLIDACIÓN AÉREA Y OPCIONES EXTRA */}
            {isAerialReady && displayPackages.length > 0 && (
                <div className="bg-gradient-to-r from-blue-500 via-indigo-500 to-gmc-dorado-principal rounded-2xl p-0.5 mb-6 animate-in slide-in-from-top duration-500 shadow-xl">
                    {/* 🔥 NUEVO DISEÑO EN COLUMNA CON BOTONES RESPONSIVOS */}
                    <div className="bg-white/95 backdrop-blur-md rounded-xl p-5 md:p-6 flex flex-col gap-5">
                        
                        {/* TEXTO Y TÍTULO ARRIBA */}
                        <div className="flex items-start gap-4 text-left w-full">
                            <div className="bg-blue-100 p-3 rounded-full text-blue-600 shrink-0 shadow-md border border-blue-200">
                                <Box size={28} />
                            </div>
                            <div className="flex-1">
                                <h3 className="text-lg font-bold text-gray-900 flex items-center justify-start gap-2">
                                    {t.has('aerialReadyTitle') ? t('aerialReadyTitle') : 'Load Ready for Consolidation'}
                                </h3>
                                <p className="text-sm text-gray-600 mt-1 leading-relaxed">
                                    {t.has('aerialReadyDesc') ? (
                                        t.rich('aerialReadyDesc', {
                                            count: displayPackages.length,
                                            weight: totalWeightInWarehouse.toFixed(1),
                                            strong: (chunks) => <strong className="text-blue-600 font-mono font-bold text-base mx-1">{chunks}</strong>
                                        })
                                    ) : (
                                        <>
                                     You have <strong className="text-blue-600 font-mono font-bold text-base mx-1">{displayPackages.length} packages</strong> ({totalWeightInWarehouse.toFixed(1)} lbs) ready in the warehouse.
                                        </>
                                    )}
                                </p>
                            </div>
                        </div>
                        
                                           {/* BOTONES ABAJO CON SEPARADOR SUTIL */}
                        <div className="flex flex-col sm:flex-row flex-wrap gap-3 w-full border-t border-gray-100 pt-4">
                            
                            {/* BOTÓN 1: AÉREO — solo para no-US */}
                            {!(user as any)?.isUSClient && (
                                <button
                                    onClick={() => {
                                        const clearPackages = displayPackages.filter(p => !p.isBlocked);
                                        let selectedIds: string[] = [];
                                        let accumulatedWeight = 0;
                                                                                for (let p of clearPackages) {
                                            selectedIds.push(p.id);
                                            accumulatedWeight += Number(p.weightLbs) || 0;
                                        }
                                        setSelectedPkgs(selectedIds);
                                        setConsolidationType('AERIAL');
                                        setTimeout(() => handleConsolidateClick('AERIAL'), 50); 
                                    }}
                                    className="w-full sm:w-auto bg-gmc-dorado-principal text-black hover:bg-yellow-500 px-5 py-3 rounded-xl font-bold text-sm transition-all shadow-md flex items-center justify-center gap-2 transform hover:-translate-y-0.5"
                                >
                                    <UploadCloud size={18} />
                                    {t.has('aerialReadyBtn') ? t('aerialReadyBtn') : 'Consolidate Air Shipment'}
                                </button>
                            )}

                            {/* 🔥 BOTONES EXTRAS: SE MUESTRAN SI SUPERA LAS 150 LBS */}
                            {totalWeightInWarehouse > 150 && (
                                <>
                                    {/* BOTÓN 2: PALLET LOCAL — solo US */}
                                    {(user as any)?.isUSClient && (
                                        <button
                                            onClick={() => {
                                                const clearPackages = displayPackages.filter(p => !p.isBlocked);
                                                setSelectedPkgs(clearPackages.map(p => p.id));
                                                setConsolidationType('LOCAL');
                                                setTimeout(() => handleConsolidateClick('LOCAL'), 50); 
                                            }}
                                            className="w-full sm:w-auto bg-black text-white hover:bg-gray-900 px-5 py-3 rounded-xl font-bold text-sm transition-all shadow-md flex items-center justify-center gap-2 transform hover:-translate-y-0.5"
                                        >
                                            <Truck size={18} />
                                            {t.has('btnConsolidateLocalPallet') ? t('btnConsolidateLocalPallet') : 'Group on Pallet (delivery)'}
                                        </button>
                                    )}

                                    {/* BOTÓN 3: OCEAN — solo para no-US */}
                                    {!(user as any)?.isUSClient && (
                                        <button
                                            onClick={() => {
                                                const clearPackages = displayPackages.filter(p => !p.isBlocked);
                                                setSelectedPkgs(clearPackages.map(p => p.id));
                                                setConsolidationType('OCEAN');
                                                setTimeout(() => handleConsolidateClick('OCEAN'), 50); 
                                            }}
                                            className="w-full sm:w-auto bg-blue-600 text-white hover:bg-blue-700 px-5 py-3 rounded-xl font-bold text-sm transition-all shadow-md flex items-center justify-center gap-2 transform hover:-translate-y-0.5"
                                        >
                                            <Ship size={18} />
                                            {t.has('btnConsolidateOcean') ? t('btnConsolidateOcean') : 'Group on Pallet (Ocean)'}
                                        </button>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ACORDEÓN DE PAQUETES (INICIO) */}
            <div className="flex justify-between items-center px-1 cursor-pointer select-none" onClick={() => setIsExpanded(!isExpanded)}>
                <div className="flex items-center gap-3">
                    <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                        <Box className="text-gmc-dorado-principal" size={20}/> {t('packagesInWarehouse')}
                    </h2>
                </div>

                <div className="flex items-center gap-3">
                    {selectableVisible.length > 0 && (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleSelectAllVisible(); }}
                            className="text-sm font-bold text-blue-600 hover:text-blue-800 whitespace-nowrap"
                        >
                            {allVisibleSelected ? t('deselectAll') : t('selectAll')}
                        </button>
                    )}
                    <div className="text-gray-400 hover:text-blue-600 transition-colors">
                        {isExpanded ? <ChevronUp size={20}/> : <ChevronDown size={20}/>}
                    </div>
                </div>
            </div>

            {/* 🔥 BUSCADOR DE TRACKING */}
            {isExpanded && displayPackages.length > 0 && (
                <div className="relative mx-1 mb-2">
                    <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                        <Search size={16} className="text-gray-400" />
                    </div>
                    <input
                        type="text"
                        placeholder={t.has('searchByTracking') ? t('searchByTracking') : "Buscar por tracking o descripción..."}
                        value={trackingSearch}
                        onChange={(e) => setTrackingSearch(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        className="w-full pl-10 pr-10 py-2.5 bg-white border border-gray-200 rounded-xl text-sm font-medium text-gray-700 focus:ring-2 focus:ring-gmc-dorado-principal focus:border-transparent outline-none transition-all shadow-sm placeholder-gray-400"
                    />
                    {trackingSearch && (
                        <button
                            onClick={(e) => { e.stopPropagation(); setTrackingSearch(''); }}
                            className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600"
                        >
                            <X size={16} />
                        </button>
                    )}
                </div>
            )}

            {isExpanded && (
                displayPackages.length === 0 ? (
                    <div className="bg-white rounded-2xl p-8 text-center border border-gray-200 border-dashed">
                        <Box className="mx-auto text-gray-300 mb-2" size={32} />
                        <p className="text-gray-400 text-sm font-medium">{t('warehouseEmpty')}</p>
                        <p className="text-xs text-gray-300 mt-1">{t('warehouseEmptyHint')}</p>
                    </div>
                ) : (
                    <div className="flex overflow-x-auto snap-x snap-mandatory gap-4 pb-4 px-1 items-stretch [&::-webkit-scrollbar]:hidden [-ms-overflow-style:'none'] [scrollbar-width:'none']">
                        {displayPackages
                            .filter(pkg => {
                                if (!trackingSearch.trim()) return true;
                                const search = trackingSearch.toLowerCase();
                                return (
                                    (pkg.carrierTrackingNumber || '').toLowerCase().includes(search) ||
                                    (pkg.gmcTrackingNumber || '').toLowerCase().includes(search) ||
                                    (pkg.description || '').toLowerCase().includes(search)
                                );
                            })
                            .map((pkg) => {
                            const isSelected = selectedPkgs.includes(pkg.id);
                            const isBlocked = pkg.isBlocked; 
                            
                            const isDocument = pkg.courier === 'Buzón Virtual' || (pkg.carrierTrackingNumber || '').startsWith('DOC-') || (pkg.gmcTrackingNumber || '').startsWith('GMC-DOC-');
                            const missingInvoice = !pkg.invoiceUrl && !isDocument;
                            const photoSrc = [(pkg as any).photoUrlMiami, (pkg as any).receiptUrl].find((u: any) => typeof u === 'string' && u.startsWith('http')) as string | undefined; 
                            
                            return (
                                <div 
                                    key={pkg.id} 
                                    onClick={() => togglePackage(pkg.id, isBlocked)}
                                    className={`
                                        min-w-[80vw] sm:min-w-[280px] snap-center 
                                        bg-white rounded-2xl shadow-sm border transition-all relative overflow-hidden flex flex-col
                                        ${isBlocked ? 'border-red-200 ring-1 ring-red-100 opacity-95' : ''}
                                        ${isSelected 
                                            ? 'border-transparent ring-2 ring-blue-500 shadow-md transform -translate-y-1 z-10' 
                                            : 'border-gray-100 hover:border-blue-200'}
                                        cursor-pointer group
                                    `}
                                >
                                    <div className={`p-4 border-b border-gray-50 flex justify-between items-start ${isSelected ? 'bg-blue-50/50' : 'bg-gray-50/50'} ${isBlocked ? '!bg-red-50/50' : ''}`}>
                                        <div className="flex items-center gap-3">
                                            {isBlocked ? (
                                                <div className="w-5 h-5 rounded flex items-center justify-center bg-red-100 text-red-500 shrink-0 shadow-sm border border-red-200">
                                                    <Lock size={12} />
                                                </div>
                                            ) : (
                                                <div className={`w-5 h-5 rounded border flex items-center justify-center transition-colors ${isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-300 text-transparent'}`}>
                                                    <CheckCircle size={14} fill="currentColor" className="text-white" />
                                                </div>
                                            )}
                                            
                                            <div>
                                                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{t('trackingLabel')}</p>
                                                <p className="font-mono text-sm font-bold text-gray-800 truncate max-w-[120px]">
                                                    {pkg.carrierTrackingNumber || pkg.gmcTrackingNumber || 'S/N'}
                                                </p>
                                            </div>
                                        </div>
                                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${isBlocked ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                                            {isBlocked ? t('statusBlocked') : t('statusInWarehouse')}
                                        </span>
                                    </div>

                                    <div className="p-4 flex-1 flex flex-col gap-4">
                                        <div className="flex items-start gap-3">
                                            <div className="w-10 h-10 bg-gray-50 rounded-lg flex items-center justify-center text-gray-400 shrink-0">
                                                    <PackageIcon size={20} />
                                                </div>
                                            <div>
                                                <h4 className="font-bold text-gray-800 leading-tight line-clamp-2">
                                                    {pkg.description || t('noDescription')}
                                                </h4>
                                                <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-500">
                                                    <span className="flex items-center gap-1"><Scale size={10}/> {pkg.weightLbs || 0} lb</span>
                                                    <span className="flex items-center gap-1"><Calendar size={10}/> {new Date(pkg.updatedAt).toLocaleDateString()}</span>
                                                </div>
                                            </div>
                                        </div>
                                        
                                        {photoSrc && (
                                            <div className="w-full h-44 rounded-xl overflow-hidden bg-gray-900">
                                                <img src={photoSrc} alt="" loading="lazy" className="w-full h-full object-cover" />
                                            </div>
                                        )}
                                        {Number((pkg as any).declaredValue) > 0 && (
                                            <div className="flex justify-between items-center text-sm">
                                                <span className="flex items-center gap-2 text-gray-500"><DollarSign size={14} /> {t('declaredValueLabel')}</span>
                                                <span className="font-bold text-gray-800">${Number((pkg as any).declaredValue).toFixed(2)}</span>
                                            </div>
                                        )}
                                        {(pkg.storageFee || 0) >= 1.00 && (
                                            <div className="bg-red-50 px-3 py-2 rounded text-xs text-red-600 font-bold flex justify-between items-center border border-red-100">
                                                <span className="flex items-center gap-1"><AlertTriangle size={12}/> {t('storageFee')} ({pkg.daysInWarehouse} {t('days')})</span>
                                                <span>${pkg.storageFee?.toFixed(2)}</span>
                                            </div>
                                        )}
                                        

                                        {missingInvoice && !isBlocked ? (
                                            <InvoiceUploadButton packageId={pkg.id} label={t('btnUploadInvoice')} uploadingLabel={t('invoiceUploading')} errorLabel={t('invoiceUploadError')} />
                                        ) : (
                                            <button 
                                            onClick={(e) => handlePackageAction(e, pkg)}
                                            className={`
                                                mt-auto w-full py-2 px-3 border rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-colors
                                                ${isBlocked 
                                                    ? 'bg-red-600 text-white border-red-600 hover:bg-red-700 shadow-sm' 
                                                    : missingInvoice 
                                                        ? 'bg-red-50 text-red-600 border-red-100 hover:bg-red-100' 
                                                        : 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100 hover:text-green-800'}
                                            `}
                                        >
                                            {isBlocked ? (
                                                <><DollarSign size={14} /> {t('btnPayDebt')}</>
                                            ) : missingInvoice ? (
                                                <><AlertCircle size={14} /> {t('btnUploadInvoice')}</>
                                            ) : isDocument ? (
                                                <><FileCheck size={14} className="text-green-600"/> Documento OK</>
                                            ) : (
                                                <><FileCheck size={14} className="text-green-600"/> {t('btnInvoiceOK')}</>
                                            )}
                                        </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                        <div className="min-w-[5vw] shrink-0"></div>
                    </div>
                )
            )}
          </div>
          
          <div className="space-y-4 md:space-y-5 flex flex-col h-full">
            {hasPendingAction ? (
                <Link href="/dashboard-cliente/pagar-facturas" className="group relative w-full bg-gradient-to-br from-red-600 to-orange-500 rounded-2xl p-4 md:p-5 text-white shadow-xl hover:shadow-2xl hover:-translate-y-1 transition-all duration-300 overflow-hidden block">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full -mr-10 -mt-10 blur-2xl group-hover:bg-white/20 transition-all"></div>
                    <div className="relative z-10">
                        <div className="flex justify-between items-start mb-3">
                            <div className="bg-red-800/30 px-3 py-1 rounded-full backdrop-blur-md border border-white/20 flex items-center gap-2"><AlertCircle size={14} className="animate-pulse text-yellow-300 shrink-0" /><span className="text-[10px] md:text-xs font-bold uppercase tracking-wide whitespace-nowrap">{t('actionRequired')}</span></div>
                            <CreditCard size={24} className="text-white/80 group-hover:text-white group-hover:scale-110 transition-transform"/>
                        </div>
                        <div className="mb-4">
                            <p className="text-xs text-red-100 font-medium mb-0.5">{clientSummary ? t('balanceDue') : t('invoices')}</p>
                            <h3 className="text-3xl md:text-4xl font-bold font-mono tracking-tight">{clientSummary ? `$${clientSummary.totalDebt.toFixed(2)}` : pendingBillsCount}</h3>
                            <p className="text-xs text-white/80 mt-1 flex items-center gap-1"><FileText size={12}/> {clientSummary ? t('itemsPending', { count: clientSummary.itemsPending }) : t('statusPending')}</p>
                        </div>
                        <div className="flex items-center justify-between bg-white/10 rounded-xl p-2.5 backdrop-blur-sm group-hover:bg-white group-hover:text-red-600 transition-colors"><span className="font-bold text-sm pl-2">{t('btnPayNow')}</span><div className="bg-white text-red-600 p-1 rounded-lg group-hover:bg-red-600 group-hover:text-white transition-colors"><ChevronRight size={16} /></div></div>
                    </div>
                </Link>
            ) : hasToQuote ? (
                <Link href="/dashboard-cliente/pagar-facturas" className="group relative w-full bg-gradient-to-br from-amber-600 to-amber-400 rounded-2xl p-4 md:p-5 text-white shadow-xl hover:shadow-2xl hover:-translate-y-1 transition-all duration-300 overflow-hidden block">
                    <div className="flex justify-between items-start mb-3">
                        <div className="bg-amber-800/30 px-3 py-1 rounded-full border border-white/20 text-[10px] md:text-xs font-bold uppercase tracking-wide whitespace-nowrap">{t('statusPending')}</div>
                        <FileText size={24} className="text-white/80" />
                    </div>
                    <h3 className="text-3xl md:text-4xl font-bold font-mono tracking-tight mb-1">{clientSummary!.pendingConsolidationsCount}</h3>
                    <p className="text-xs text-white/90 mb-4">{t('consolidationsToQuote', { count: clientSummary!.pendingConsolidationsCount })}</p>
                    <div className="flex items-center justify-between bg-white/10 rounded-xl p-2.5 group-hover:bg-white group-hover:text-amber-600 transition-colors"><span className="font-bold text-sm pl-2">{t('viewPending')}</span><ChevronRight size={16} /></div>
                </Link>
            ) : (
                <div className="w-full bg-white border border-green-100 rounded-2xl p-6 shadow-sm flex flex-col items-center justify-center text-center gap-3 py-8">
                    <div className="bg-green-50 p-4 rounded-full text-green-600 mb-2"><CheckCircle size={32} /></div>
                    <div><h3 className="text-gray-800 font-bold text-lg">{t('statusUpToDate')}</h3><p className="text-gray-500 text-sm">{t('noPendingBills')}</p></div>
                </div>
            )}
            
            <div className="grid grid-cols-2 gap-3 shrink-0">
              <Link href="/dashboard-cliente/en-transito" className="block group">
                 <div className="bg-white p-4 rounded-xl shadow-md border border-gray-100 flex flex-col justify-center items-center hover:border-blue-300 hover:shadow-lg transition-all h-full">
                    <p className="text-2xl md:text-3xl font-bold text-gasp-maker-dark-gray mb-1 group-hover:scale-110 transition-transform">{inTransitCount}</p>
                    <p className="text-xs text-gray-500 flex items-center gap-1 group-hover:text-blue-600 font-bold text-center"><Truck size={14} className="shrink-0"/> {t('kpiInTransit')}</p>
                 </div>
              </Link>
              <Link href="/dashboard-cliente/en-destino" className="block group">
                  <div className="bg-white p-4 rounded-xl shadow-md border border-gray-100 flex flex-col justify-center items-center hover:border-green-300 hover:shadow-lg transition-all h-full">
                      <p className="text-2xl md:text-3xl font-bold text-gasp-maker-dark-gray mb-1 group-hover:scale-110 transition-transform group-hover:text-green-600">{enDestinoCount}</p>
                      <p className="text-xs text-gray-500 flex items-center gap-1 group-hover:text-green-600 font-bold text-center"><PackageIcon size={14} className="shrink-0"/> {t('kpiInDestination')}</p>
                  </div>
              </Link>
            </div>
            
      <Link href="/dashboard-cliente/referidos" className="block bg-gradient-to-r from-purple-600 to-indigo-600 text-white p-4 rounded-xl shadow-md group relative overflow-hidden hover:shadow-xl transition-all mt-auto">
    <div className="relative z-10 flex justify-between items-center gap-4">
        <div className="flex-1 min-w-0"><p className="font-bold text-sm flex items-center gap-2 mb-0.5 leading-tight"><Gift size={18} className="text-yellow-300 animate-bounce shrink-0" /> <span className="truncate">{t('referralTitle')}</span></p><p className="text-indigo-100 text-xs leading-tight truncate">{t('referralDesc')}</p></div>
        <div className="bg-white/20 p-2 rounded-full group-hover:bg-white group-hover:text-indigo-600 transition-colors shrink-0"><ArrowRight size={16} /></div>
    </div>
</Link>

<a href="https://www.instagram.com/gaspmakercargo" target="_blank" rel="noopener noreferrer"
    className="block p-4 rounded-xl shadow-md relative overflow-hidden hover:shadow-xl transition-all mt-2"
    style={{ background: 'linear-gradient(45deg, #f09433, #e6683c, #dc2743, #cc2366, #bc1888)' }}
>
    <div className="flex justify-between items-center gap-4">
        <div className="flex-1 min-w-0">
            <p className="font-bold text-sm text-white flex items-center gap-2 mb-0.5">📸 {t('instagramTitle')}</p>
            <p className="text-white/80 text-xs">{t('instagramDesc')}</p>
        </div>
        <div className="bg-white/20 p-2 rounded-full shrink-0"><ArrowRight size={16} className="text-white" /></div>
    </div>
</a>
</div>
</div>
        

       {/* ===================================================================
           BOTÓN FLOTANTE (BARRA DE ACCIÓN ENTERPRISE CON RESPONSIVE MOBILE)
           =================================================================== */}
        {selectedPkgs.length > 0 && (
            <div className="fixed bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 w-[95%] max-w-xl bg-gasp-maker-dark-gray text-white rounded-3xl shadow-2xl border border-gray-700 p-4 animate-in slide-in-from-bottom-6">
                <div className="flex items-center gap-3">
                    <div className="w-11 h-11 shrink-0 rounded-full bg-gmc-dorado-principal text-black font-extrabold text-lg flex items-center justify-center">{selectedPkgs.length}</div>
                    <div className="flex-1 min-w-0">
                        <p className="font-bold text-base leading-tight">{t('barSelected', { count: selectedPkgs.length })}</p>
                        <p className="text-xs text-gray-400 mt-0.5">
                            {totalSelectedWeight.toFixed(1)} lbs{totalSelectedVolume > 0 ? ' · ' + totalSelectedVolume.toFixed(2) + ' ft³' : ''}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => setSelectedPkgs([])}
                        aria-label={t('barClear')}
                        className="p-2 rounded-full text-gray-400 hover:text-white hover:bg-gray-700 transition-colors"
                    >
                        <ClearIcon size={20} />
                    </button>
                </div>

                <div className={'mt-3 pt-3 border-t border-gray-700 grid gap-2 ' + ((user as any)?.isUSClient ? 'grid-cols-2' : 'grid-cols-3')}>
                    <button
                        type="button"
                        onClick={handleOpenPickupModal}
                        disabled={isConsolidating}
                        className="flex flex-col items-center gap-1.5 rounded-2xl bg-gray-700/60 hover:bg-gray-700 border border-gray-600 py-3 text-xs font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                        <MapPin size={22} />
                        {t('barPickup')}
                    </button>

                    {(user as any)?.isUSClient && (
                        <button
                            type="button"
                            onClick={() => handleConsolidateClick('LOCAL')}
                            disabled={isConsolidating}
                            className="flex flex-col items-center gap-1.5 rounded-2xl bg-gray-700/60 hover:bg-gray-700 border border-gray-600 py-3 text-xs font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                            <Truck size={22} />
                            {t('barLocal')}
                        </button>
                    )}

                    {!(user as any)?.isUSClient && (
                        <>
                            <button
                                type="button"
                                onClick={() => handleConsolidateClick('AERIAL')}
                                disabled={isConsolidating}
                                className="flex flex-col items-center gap-1.5 rounded-2xl bg-amber-900/40 hover:bg-amber-900/60 border border-amber-700 text-amber-200 py-3 text-xs font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                                {isConsolidating ? <Loader2 className="animate-spin" size={22} /> : <Plane size={22} />}
                                {t('barAir')}
                            </button>
                            <button
                                type="button"
                                onClick={() => handleConsolidateClick('OCEAN')}
                                disabled={isConsolidating}
                                className="flex flex-col items-center gap-1.5 rounded-2xl bg-blue-900/40 hover:bg-blue-900/60 border border-blue-700 text-blue-200 py-3 text-xs font-bold transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                                <Ship size={22} />
                                {t('barOcean')}
                            </button>
                        </>
                    )}
                </div>
            </div>
        )}

        {/* ===================================================================
           MODAL DE CONSOLIDACIÓN Y LOCAL DELIVERY
           =================================================================== */}
             {singleQuoteType && selectedPackagesData.length === 1 && (
          <SinglePackageQuoteModal
            packageId={selectedPackagesData[0].id}
            serviceType={singleQuoteType}
            weightLbs={totalSelectedWeight}
            volumeFt3={totalSelectedVolume}
            onClose={() => setSingleQuoteType(null)}
          />
        )}
        {isConsolidateModalOpen && (
            <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
                    
                    {/* HEADER */}
                    <div className="shrink-0 bg-gray-50 p-4 border-b border-gray-100 flex justify-between items-center">
                        <h3 className="font-bold text-gray-800 flex items-center gap-2">
                            {consolidationType === 'LOCAL' ? (
                                <><Truck className="text-black" size={20}/> {t.has('requestLocalDelivery') ? t('requestLocalDelivery') : 'Request Local Delivery'}</>
                            ) : consolidationType === 'OCEAN' ? (
                                <><Ship className="text-blue-600" size={20}/> {t.has('requestOcean') ? t('requestOcean') : 'Ocean Consolidation'}</>
                            ) : (
                                <><Plane className="text-gmc-dorado-principal" size={20}/> {t.has('requestAir') ? t('requestAir') : 'Air Consolidation'}</>
                            )}
                        </h3>
                        <button onClick={() => setIsConsolidateModalOpen(false)} className="text-gray-400 hover:text-red-500">
                            <X size={24} />
                        </button>
                    </div>

                    <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0">
                        {/* SUMMARY ROW */}
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="text-sm font-bold text-gray-800">{t('confirmConsolidate', { count: selectedPkgs.length })}</p>
                                <p className="text-xs text-blue-600 font-bold">{t('estimatedWeight', { weight: totalSelectedWeight.toFixed(2) })}</p>
                                {totalSelectedVolume > 0 && <p className="text-xs text-gray-400">{totalSelectedVolume.toFixed(2)} ft³ — {t('volumeLabel')}</p>}
                            </div>
                            <div className={`w-12 h-12 rounded-full flex items-center justify-center border ${consolidationType === 'LOCAL' ? 'bg-gray-100 border-gray-300' : consolidationType === 'OCEAN' ? 'bg-blue-50 border-blue-200' : 'bg-yellow-50 border-yellow-200'}`}>
                                {consolidationType === 'LOCAL' ? <Truck size={24} className="text-black"/> : consolidationType === 'OCEAN' ? <Ship size={24} className="text-blue-600"/> : <Plane size={24} className="text-gmc-dorado-principal"/>}
                            </div>
                        </div>

                        {/* ESTIMATED COSTS - 2 COLUMNS */}
                        {isLoadingEstimate && (
                            <div className="p-3 bg-gray-50 rounded-xl text-xs text-gray-400 text-center animate-pulse">
                                {t('estimatedCostsLoading')}
                            </div>
                        )}
                        {consolidationEstimate && !isLoadingEstimate && (
                            <div className="bg-blue-50 rounded-xl border border-blue-100 p-3">
                                <p className="text-xs font-bold text-blue-700 uppercase tracking-wider mb-3">💡 {t('estimatedCostsTitle')}</p>
                                <div className="grid grid-cols-2 gap-3">
                                    {consolidationEstimate.air > 0 && (
                                        <div className="bg-white rounded-xl p-3 border border-yellow-100 space-y-1">
                                            <p className="text-xs font-bold text-yellow-700">{t('airServiceLabel')}</p>
                                            <div className="flex justify-between text-xs text-gray-500"><span>{t('freightLabel')}</span><span>${consolidationEstimate.air.toFixed(2)}</span></div>
                                            <div className="flex justify-between text-xs text-gray-500"><span>Fee</span><span>${consolidationEstimate.handlingFee?.toFixed(2)}</span></div>
                                            <div className="flex justify-between text-xs text-gray-500"><span>{t('processingFeeLabel')}</span><span>${consolidationEstimate.airProcessing?.toFixed(2)}</span></div>
                                            <div className="border-t border-gray-100 pt-1 flex justify-between text-xs font-bold text-gray-800"><span>{t('estimatedTotal')}</span><span>${consolidationEstimate.airTotal?.toFixed(2)}</span></div>
                                        </div>
                                    )}
                                    {consolidationEstimate.ocean > 0 && (
                                        <div className="bg-white rounded-xl p-3 border border-blue-100 space-y-1">
                                            <p className="text-xs font-bold text-blue-700">{t('oceanServiceLabel')}</p>
                                            <div className="flex justify-between text-xs text-gray-500"><span>{t('freightLabel')}</span><span>${consolidationEstimate.ocean.toFixed(2)}</span></div>
                                            <div className="flex justify-between text-xs text-gray-500"><span>Fee</span><span>${consolidationEstimate.handlingFee?.toFixed(2)}</span></div>
                                            <div className="flex justify-between text-xs text-gray-500"><span>{t('processingFeeLabel')}</span><span>${consolidationEstimate.oceanProcessing?.toFixed(2)}</span></div>
                                            <div className="border-t border-gray-100 pt-1 flex justify-between text-xs font-bold text-gray-800"><span>{t('estimatedTotal')}</span><span>${consolidationEstimate.oceanTotal?.toFixed(2)}</span></div>
                                        </div>
                                    )}
                                    {(user as any)?.isUSClient && consolidationEstimate.local && (
  <div className="space-y-1 pt-1 border-t border-blue-100">
    <p className="text-xs font-bold text-gray-700">{t('localServiceLabel')}</p>
    <div className="flex justify-between text-xs text-gray-500"><span>{t('freightLabel')}</span><span>${consolidationEstimate.local?.toFixed(2)}</span></div>
    <div className="flex justify-between text-xs text-gray-500"><span>{t('processingFeeLabel')}</span><span>${(consolidationEstimate.local * (consolidationEstimate.processingFeePct || 0.044)).toFixed(2)}</span></div>
    <div className="border-t border-gray-100 pt-1 flex justify-between text-xs font-bold text-gray-800"><span>{t('estimatedTotal')}</span><span>${(consolidationEstimate.local * (1 + (consolidationEstimate.processingFeePct || 0.044))).toFixed(2)}</span></div>
  </div>
)}
                                </div>
                                <p className="text-[10px] text-gray-400 mt-2">{t('estimatedCostsNote')}</p>
                            </div>
                        )}

                        <ShippingAddressPicker selectedId={shippingAddressId} onSelect={(id) => setShippingAddressId(id)} />

                        {/* PACKAGES LIST */}
                        <div className="bg-gray-50 rounded-xl p-3 border border-gray-100 max-h-32 overflow-y-auto">
                            <p className="text-xs font-bold text-gray-400 uppercase mb-2">{t.has('selectedPackagesList') ? t('selectedPackagesList') : 'Selected packages:'}</p>
                            <ul className="space-y-1">
                                {selectedPackagesData.map((pkg, idx) => (
                                    <li key={pkg.id} className="flex items-center gap-2 text-xs text-gray-700">
                                        <span className="bg-white w-5 h-5 rounded flex items-center justify-center border text-blue-500 font-bold shrink-0">{idx + 1}</span>
                                        <span className="truncate flex-1">{pkg.description || 'Sin descripción'}</span>
                                        <span className="font-mono text-gray-400">{pkg.weightLbs}lb</span>
                                    </li>
                                ))}
                            </ul>
                        </div>

                        {/* SERVICE DESCRIPTION */}
                        <p className="text-xs text-gray-500 leading-relaxed text-center">
                            {consolidationType === 'LOCAL' ? (
                                <>{t.rich('custom_text_local', { strong: (chunks) => <strong className="text-gray-800">{chunks}</strong> })}</>
                            ) : consolidationType === 'OCEAN' ? (
                                <>{t.rich('custom_text_ocean', { strong: (chunks) => <strong className="text-gray-800">{chunks}</strong> })}</>
                            ) : (
                                <>{t.rich('custom_text', { strong: (chunks) => <strong className="text-gray-800">{chunks}</strong> })}</>
                            )}
                        </p>
                    </div>

                    {/* FOOTER */}
                    <div className="shrink-0 p-4 bg-gray-50 border-t border-gray-100 flex justify-end gap-3">
                        <button onClick={() => setIsConsolidateModalOpen(false)} className="px-4 py-2 text-gray-600 font-bold text-sm hover:bg-gray-100 rounded-lg transition-colors">
                            {t('cancel')}
                        </button>
                        <button onClick={onConfirmConsolidation} disabled={isConsolidating}
                            className={`${consolidationType === 'LOCAL' ? 'bg-black text-white hover:bg-gray-800' : consolidationType === 'OCEAN' ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-gmc-dorado-principal text-black hover:bg-yellow-500'} px-6 py-2 rounded-lg font-bold text-sm shadow-md flex items-center gap-2 disabled:opacity-70`}>
                            {isConsolidating ? <Loader2 className="animate-spin" size={16}/> : <CheckCircle size={16}/>}
                            {isConsolidating ? t('sendingRequest') : consolidationType === 'LOCAL' ? (t.has('btnConfirmLocal') ? t('btnConfirmLocal') : 'Confirm Local Delivery') : consolidationType === 'OCEAN' ? (t.has('btnConsolidateOcean') ? t('btnConsolidateOcean') : 'Group on Pallet (Ocean)') : t('btnConsolidate')}
                        </button>
                    </div>
                </div>
            </div>
        )}

        {/* ===================================================================
           MODAL DE PICKUP
           =================================================================== */}
        {isPickupModalOpen && (
            <WarehousePickupModal
                packageIds={selectedPkgs}
                onClose={() => setIsPickupModalOpen(false)}
                onDone={() => { setIsPickupModalOpen(false); setSelectedPkgs([]); router.refresh(); }}
            />
        )}

      </div>
    </div>
  );
}