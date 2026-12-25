"use client";

import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { 
    FileText, CreditCard, Loader2, Check, CheckCircle, ChevronDown, ChevronUp, 
    DollarSign, AlertCircle, Package, Truck, Box, Ruler, Scale, ShieldCheck, 
    ExternalLink, Plus, Clock, Info, Tag, XCircle, MapPin, AlertTriangle, Ship
} from 'lucide-react';
import { getProcessingFee } from '@/lib/stripeCalc';
import { useTenantRates } from '@/hooks/useTenantRates';
import { useTranslations } from 'next-intl';
import { formatDays } from '@/lib/formatDays';

// --- Helper para logos de Couriers ---
const getCarrierLogo = (carrier: string): string => {
  const c = carrier.toLowerCase();
  if (c.includes('fedex')) return '/fedex-express-6.svg';
  if (c.includes('dhl')) return '/dhl-1.svg';
  if (c.includes('ups')) return '/ups-united-parcel-service.svg';
  if (c.includes('usps')) return '/usps-logo.svg';
  return '/gaspmakercargoproject.png';
};

// --- Helper para nombres limpios ---
const cleanCarrierName = (name: string) => {
  if (!name) return '';
  const n = name.toLowerCase();
  if (n.includes('fedex')) return 'FedEx';
  if (n.includes('ups')) return 'UPS';
  if (n.includes('dhl')) return 'DHL';
  if (n.includes('usps')) return 'USPS';
  if (n.includes('gasp') || n.includes('gmc')) return 'Gasp Maker Cargo';
  return name;
};

// 🔥 HELPER PARA SERVICIOS
const cleanServiceName = (name: string) => {
  if (!name) return '';
  return name
    .replace(/_/g, ' ')
    .replace(/([A-Z])/g, ' $1')
    .trim()
    .toLowerCase()
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
    .replace('Fedex', '')
    .replace('Ups', '')
    .trim();
};

interface Rate {
    id: string; carrier: string; service: string; price: number; currency: string; days: string; logo?: string; shipmentId?: string;
}

interface PendingBillsClientProps {
  bills: any[]; 
  locale: string;
  userProfile: any;
  allAddresses?: any[]; 
  planType?: string | null; 
}

export default function PendingBillsClient({ bills: initialBills, locale, userProfile, allAddresses = [], planType = null }: PendingBillsClientProps) {
  const t = useTranslations('PendingBills');
  const tPickup = useTranslations('Pickup'); 
  const tPackage = useTranslations('PackageDetail'); 
  const tenantRates = useTenantRates();
  const router = useRouter();
  const paymentSectionRef = useRef<HTMLDivElement>(null);

  const getTypeLabel = (type: string) => {
    if (type === 'WAREHOUSE_PICKUP') return t('serviceTypePickup');
    if (type === 'STORAGE') return t('serviceTypeStorage');
    if (type === 'LOCAL_DELIVERY') return t('serviceTypeLocal');
    if (type === 'OCEAN_CONSOLIDATION') return t('serviceTypeOcean');
    return t('serviceTypeConsolidation');
  };

 // Estado de Datos
  const [bills, setBills] = useState<any[]>(initialBills || []);
  const [cards, setCards] = useState<any[]>([]);
  const [selectedCardId, setSelectedCardId] = useState<string>('');
  
  // ESTADO DE DIRECCIONES
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');

  // Estado de Proceso
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingRatesId, setLoadingRatesId] = useState<string | null>(null);
  
  const isPayingRef = useRef(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => Math.random().toString(36).substring(2) + Date.now().toString(36));
  
// Estado de Selección y Tarifas
const [selectedBillIds, setSelectedBillIds] = useState<string[]>([]);
const [ratesMap, setRatesMap] = useState<Record<string, Rate[]>>({}); 
const [selectedRateMap, setSelectedRateMap] = useState<Record<string, Rate>>({});
const [showZelleModal, setShowZelleModal] = useState(false)
const [rateErrorMap, setRateErrorMap] = useState<Record<string, string>>({}); // 🔥 NUEVO

  // UX
  const [isBillsOpen, setIsBillsOpen] = useState(true);
  const [showMobileSummary, setShowMobileSummary] = useState(false);

  // --- CUPONES ---
  const [couponCode, setCouponCode] = useState("");
  const [discount, setDiscount] = useState(0);
    const [appliedPromo, setAppliedPromo] = useState("");
  const [couponMsg, setCouponMsg] = useState({ type: "", text: "" });
  const [validatingCoupon, setValidatingCoupon] = useState(false);

  // BILLETERA
  const walletBalance = userProfile?.walletBalance || 0;
  const [useWallet, setUseWallet] = useState(false);

  useEffect(() => {
    if (allAddresses.length > 0 && !selectedAddressId) {
      const def = allAddresses.find((a) => a.isDefault);
      setSelectedAddressId(def ? def.id : allAddresses[0].id);
    }
  }, [allAddresses, selectedAddressId]);

  useEffect(() => {
      const fetchCards = async () => {
          try {
              const res = await fetch('/api/user/cards');
              if (res.ok) {
                  const data = await res.json();
                  setCards(data.cards);
                  if (data.cards.length > 0) setSelectedCardId(data.cards[0].id);
              }
          } catch (e) { console.error(e); }
      };
      fetchCards();
  }, []);

  const currentAddress = allAddresses.find((a) => a.id === selectedAddressId);
  const currentDestination = currentAddress ? {
    name: currentAddress.fullName,
    address: currentAddress.address,
    city: currentAddress.city || '', 
    state: currentAddress.state || '', 
    zip: currentAddress.zip || '',
    cityZip: currentAddress.cityZip,
    countryCode: currentAddress.country, 
    countryName: currentAddress.country, 
    phone: currentAddress.phone
  } : userProfile;

  const currentHasAddress = !!currentDestination.address;

const handleAddressChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSelectedAddressId(e.target.value);
    setRatesMap({});
    setSelectedRateMap({});
    setSelectedBillIds([]);
    setDiscount(0);
    setCouponCode("");
    setCouponMsg({ type: "", text: "" });
    setUseWallet(false);
    setRateErrorMap({}); // Se limpia solo, el error se re-evalúa al intentar cotizar
};
const handleGetRates = async (bill: any) => {
    if (!currentHasAddress) { alert("⚠️ " + t('errorAddress')); return; }

    // 🔥 BLOQUEO ENTERPRISE: Marítimo nunca puede entregarse en Florida
    const isOceanBill = bill.serviceType === 'OCEAN_CONSOLIDATION';
    const isFloridaAddress = currentDestination?.state === 'FL' || 
                             currentDestination?.state === 'FLORIDA' ||
                             (currentDestination?.zip || '').startsWith('33');

    if (isOceanBill && isFloridaAddress) {
        setRateErrorMap(prev => ({ ...prev, [bill.id]: t('oceanNotAvailableDesc') }));
        // 🔥 Limpiar rates previas para que no muestre opciones viejas
        setRatesMap(prev => { const next = { ...prev }; delete next[bill.id]; return next; });
        setSelectedRateMap(prev => { const next = { ...prev }; delete next[bill.id]; return next; });
        setSelectedBillIds(prev => prev.filter(id => id !== bill.id));
        return;
    }
      
   setLoadingRatesId(bill.id);
try {
    const auraPieces = typeof bill.auraDetails === 'string' ? JSON.parse(bill.auraDetails) : bill.auraDetails;
  

    // 🔥 ENVIAMOS EL SERVICIO EXACTO Y LOS PALLETS AL ARCHIVO DE TARIFAS (RATE)
          // 🔥 ENVIAMOS EL SERVICIO EXACTO Y LOS PALLETS AL ARCHIVO DE TARIFAS (RATE)
          const res = await fetch('/api/rates', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                  weightLbs: bill.weightLbs || 1,
                  dimensions: { 
                      length: bill.lengthIn || 10, width: bill.widthIn || 10, height: bill.heightIn || 10 
                  },
                  destination: currentDestination,
                  isVip: planType === 'VIP_WHOLESALE',
                  serviceType: bill.serviceType || bill.type || 'SHIPPING', // Garantiza que envíe OCEAN_CONSOLIDATION
                  auraDetails: auraPieces
              })
          });
          
    const data = await res.json();
if (res.ok && data.rates) {
    // 🔥 NUEVO: Error marítimo con dirección local
    if (data.rates.length === 0 && data.error === 'OCEAN_NOT_AVAILABLE_FOR_LOCAL') {
        setRateErrorMap(prev => ({ 
            ...prev, 
            [bill.id]: t('oceanNotAvailableDesc')
        }));
        return;
    }
    // 🔥 NUEVO: Limpiar error previo si ahora sí hay rates
    setRateErrorMap(prev => { 
        const next = { ...prev }; 
        delete next[bill.id]; 
        return next; 
    });
    // 🚢 Para Ocean, sumar containerFee al precio de cada rate
const isOceanBillRate = bill.serviceType === 'OCEAN_CONSOLIDATION';
const extraChargesObj = typeof bill.extraCharges === 'string' 
    ? JSON.parse(bill.extraCharges) 
    : (bill.extraCharges || {});
// 🔥 Air y Ocean: siempre leer containerFee si existe
const containerFeeAmount = parseFloat(extraChargesObj.containerFee) || 0;

const processed = data.rates.map((r: Rate) => {
    // 🚢 Solo sumar containerFee a rates marítimas, no aéreas
    const isMaritimeRate = r.id?.includes('OCEAN') || 
                           r.service?.toLowerCase().includes('maritime') ||
                           r.service?.toLowerCase().includes('marítim');
 const extraFee = (isOceanBillRate && isMaritimeRate) ? containerFeeAmount : 0;
    return { 
        ...r, 
        price: r.price + extraFee,
        logo: getCarrierLogo(r.carrier) 
    };
});
   // 🔥 ENTERPRISE: Si es OCEAN_CONSOLIDATION → solo mostrar rates marítimos
    const filteredRates = isOceanBillRate 
        ? processed.filter((r: Rate) => 
            r.id?.includes('OCEAN') || 
            r.service?.toLowerCase().includes('maritime') ||
            r.service?.toLowerCase().includes('marítim')
          )
        : processed;

    if(filteredRates.length === 0) filteredRates.push({ id: 'std-gmc', carrier: 'Gasp Maker Cargo', service: 'Standard', price: (bill.weightLbs * 4.5) + 15, currency: 'USD', days: '5-7', logo: '/gaspmakercargoproject.png' });
    
    setRatesMap(prev => ({ ...prev, [bill.id]: filteredRates }));
} else {
    alert(t('errorGeneric') || "No rates found.");
}
} catch (e) { 
    alert(t('errorConnection') || "Connection Error"); 
} finally { 
    setLoadingRatesId(null); 
}
};

const handleSelectRate = (billId: string, rate: Rate) => {
    setSelectedRateMap(prev => ({ ...prev, [billId]: rate }));
    if (!selectedBillIds.includes(billId)) {
        setSelectedBillIds(prev => [...prev, billId]);
    }
};

// 4. CALCULAR TOTALES (CON AGRUPACIÓN INTELIGENTE DE CARGOS ESPECIALES)
  const calculateTotals = () => {
      let serviceSubtotal = 0;
      let handlingSubtotal = 0; 
      let insuranceSubtotal = 0; 
     let specialChargesSubtotal = 0; 
     let containerFeeSubtotal = 0;  // ← AGREGAR
      let count = 0;
      
      const specialChargesMap: Record<string, number> = {};
      let missingRateCount = 0;

     const isVip = planType === 'VIP_WHOLESALE';
     const vipFreeDaysStart = tenantRates.vip_free_days_start ?? 22;
     const vipFreeDaysEnd = tenantRates.vip_free_days_end ?? 28;
     const noFee = userProfile?.noConsolidationFee === true;
     const defaultHandlingRate = isVip ? tenantRates.handling_vip : tenantRates.handling_standard;

      selectedBillIds.forEach(id => {
          const bill = bills.find(b => b.id === id);
          if (bill) {
              const isStorePickupVisual = bill.serviceType === 'PICKUP' ||
bill.gmcShipmentNumber?.toUpperCase().startsWith('PICKUP');

const isConsolidated = !isStorePickupVisual && (
  bill.serviceType === 'CONSOLIDATION' || 
  bill.serviceType === 'OCEAN_CONSOLIDATION' ||
  bill.serviceType === 'LOCAL_DELIVERY' ||
  bill.description?.toLowerCase().includes('consolid') ||
  (bill.packages && bill.packages.length > 1)
);
              
              let billHandlingFee = 0;
              const rate = selectedRateMap[id];
              const isRetiroOAlmacenajeBill = bill.serviceType === 'WAREHOUSE_PICKUP' || bill.serviceType === 'STORAGE';
if (!rate && isConsolidated && !isRetiroOAlmacenajeBill) {
    missingRateCount++;
    return; // no suma nada hasta que elija su tarifa
}
              const isLocalAura = rate && rate.carrier === 'Gasp Maker Cargo' && rate.service === 'Local Delivery (Aura)';
              
              // 🔥 VARIABLES DE BLOQUEO (Marítimo y Camión Local)
              const isOcean = bill.serviceType === 'OCEAN_CONSOLIDATION';
              const isLocal = bill.serviceType === 'LOCAL_DELIVERY'; 

              // =========================================================================
              // 🔥 EXTRACCIÓN Y AGRUPACIÓN MULTILINGÜE DE CARGOS ESPECIALES
              // =========================================================================
              const specialChargesObj = typeof bill.extraCharges === 'string' ? JSON.parse(bill.extraCharges) : (bill.extraCharges || {});
              
              if (specialChargesObj.hazmatPrepFee) {
                  specialChargesSubtotal += 120.00;
                  specialChargesMap[tPackage("hazmatPrepFee")] = (specialChargesMap[tPackage("hazmatPrepFee")] || 0) + 120.00;
              }
              if (specialChargesObj.hazmatShippingLineFee) {
                  specialChargesSubtotal += 180.00;
                  specialChargesMap[tPackage("hazmatShippingFee")] = (specialChargesMap[tPackage("hazmatShippingFee")] || 0) + 180.00;
              }
              if (specialChargesObj.airHazmat) {
                  specialChargesSubtotal += 275.00;
                  specialChargesMap[tPackage("airHazmatCompliance")] = (specialChargesMap[tPackage("airHazmatCompliance")] || 0) + 275.00;
              }
              if (specialChargesObj.eei) {
                  specialChargesSubtotal += 40.00;
                  specialChargesMap[tPackage("eeiCustomsFee")] = (specialChargesMap[tPackage("eeiCustomsFee")] || 0) + 40.00;
              }

              
  const shouldChargeHandling = isConsolidated && (
    (!isLocal && !isLocalAura) || 
    bill.chargeConsolidationFee === true ||
    isLocalAura
);

if (shouldChargeHandling) {
                  if (!bill.packages || bill.packages.length === 0) {
                     const today = new Date();
                     const dayOfMonth = today.getDate();

                   if (isVip && dayOfMonth >= vipFreeDaysStart && dayOfMonth <= vipFreeDaysEnd) {
                          billHandlingFee = 0; 
                      } else {
                         billHandlingFee = noFee ? 0 : 1 * defaultHandlingRate;
                      }
                  } else {
                      let chargeablePackagesCount = 0;
                      
                      bill.packages.forEach((pkg: any) => {
                          const isDocument = pkg.courier === 'Buzón Virtual' || 
                                             (pkg.carrierTrackingNumber || '').toUpperCase().includes('DOC-') || 
                                             (pkg.gmcTrackingNumber || '').toUpperCase().includes('GMC-DOC-') ||
                                             (pkg.description && pkg.description.toLowerCase().includes('documento f'));
                          
                          if (!isDocument) {
                              if (isVip) {
                                  const receiveDate = new Date(pkg.createdAt || Date.now());
                                  const dayOfMonth = receiveDate.getDate();
                                  
                                  if (dayOfMonth >= vipFreeDaysStart && dayOfMonth <= vipFreeDaysEnd) {
                                  } else {
                                      chargeablePackagesCount++;
                                  }
                              } else {
                                  chargeablePackagesCount++;
                              }
                          }
                      });
                      
                    if (isLocalAura) {
  billHandlingFee = noFee ? 0 : (bill.packages?.length || 0) * defaultHandlingRate;
} else {
  billHandlingFee = noFee ? 0 : chargeablePackagesCount * defaultHandlingRate;
}
                  }
              }
              
              handlingSubtotal += billHandlingFee;

              const val = Number(bill.declaredValue) || 0;
              const ins = val > 100 ? val * 0.03 : 0;
              insuranceSubtotal += ins;

              let itemServicePrice = 0;
              const weight = Number(bill.weightLbs) || 0;
              
           const destCode = (currentAddress?.country || '').toUpperCase();
              const vipMinW = (tenantRates[`vip_wholesale_min_weight__${destCode}`] as number) ?? 230;
              const vipRateAir = (tenantRates[`vip_wholesale_rate_air__${destCode}`] as number) ?? 2.80;

              if (rate) {
                 // El servidor (/api/rates) ya aplica la tarifa VIP y el PSS
itemServicePrice = rate.price;
              } else {
                  const isRetiroOAlmacenaje = bill.serviceType === 'WAREHOUSE_PICKUP' || bill.serviceType === 'STORAGE';
                  if (isRetiroOAlmacenaje) {
                      itemServicePrice = bill.totalAmount || 0;
                  } else {
                      // 🛡️ BLOQUEO ESTRICTO AQUÍ TAMBIÉN
                      if (isVip && weight >= vipMinW && !isLocalAura && !isLocal && !isOcean) {
                          itemServicePrice = weight * vipRateAir;
                      } else {
                          itemServicePrice = 0;
                      }
                  }
              }
                                 // 🔥 Sumar containerFee al precio del servicio
              const billExtraCharges = typeof bill.extraCharges === 'string' 
    ? JSON.parse(bill.extraCharges) 
    : (bill.extraCharges || {});
// itemServicePrice += parseFloat(billExtraCharges.containerFee) || 0;  ← ELIMINAR
containerFeeSubtotal += parseFloat(billExtraCharges.containerFee) || 0;  // ← AGREGAR

              serviceSubtotal += itemServicePrice;
              count++;
          }
      });

      const taxableAmount = serviceSubtotal + handlingSubtotal + insuranceSubtotal + specialChargesSubtotal + containerFeeSubtotal;
      
      let isPayingAura = false;
      selectedBillIds.forEach(id => {
          const currentBill = bills.find(b => b.id === id);
          const currentRate = selectedRateMap[id];
          
          const hasAuraBolsillo = currentBill?.serviceType === 'LOCAL_DELIVERY' && 
    currentBill?.auraDetails && 
    Array.isArray(currentBill.auraDetails) && 
    currentBill.auraDetails.length > 0;
          if (
              currentBill?.serviceType === 'LOCAL_DELIVERY' || 
              hasAuraBolsillo || 
              (currentRate && currentRate.service?.toLowerCase().includes('aura'))
          ) {
              isPayingAura = true;
          }
      });
      const subtotalAfterDiscount = Math.max(0, taxableAmount - discount);

      // La billetera se aplica al subtotal. La comisión solo se cobra sobre lo que paga la tarjeta.
      let appliedWallet = 0;
      if (useWallet && walletBalance > 0) {
          appliedWallet = Math.min(walletBalance, subtotalAfterDiscount - 0.50);
          if (appliedWallet < 0) appliedWallet = 0;
      }

      const feeBase = Math.max(0, subtotalAfterDiscount - appliedWallet);
      const fee = (isVip && !isPayingAura) ? getProcessingFee(feeBase, tenantRates.processing_fee_vip_pct ?? 0) : getProcessingFee(feeBase, tenantRates.processing_fee_pct);

      const finalTotal = feeBase + fee;

      const allActiveSpecialCharges = Object.entries(specialChargesMap).map(([label, amount]) => ({ label, amount }));
      
           return { 
          serviceSubtotal, 
          handlingSubtotal, 
          containerFeeSubtotal,
          insuranceSubtotal, 
          specialChargesSubtotal, 
          allActiveSpecialCharges, 
          fee, 
          total: finalTotal, 
                 appliedWallet,
          count,
          missingRateCount
      };
  };
  const totals = calculateTotals();

  const activeCardDetails = cards.find(c => c.id === selectedCardId);
  const isTrinidad = activeCardDetails?.country?.toUpperCase() === 'TT';

  const tasaTTD = 7.30; 
  const montoTTD = (totals.total * tasaTTD).toFixed(2);

  useEffect(() => {
      const isEligibleForWelcomeBonus = userProfile?.referredBy && !userProfile?.referralRewardPaid;
      const tempBaseTotal = totals.serviceSubtotal + totals.handlingSubtotal + totals.insuranceSubtotal + totals.specialChargesSubtotal;

      if (isEligibleForWelcomeBonus && tempBaseTotal >= 100) {
          setAppliedPromo("");
          setDiscount(25.0);
          setCouponMsg({ type: "success", text: `${t('welcomeBonusApplied') || 'Welcome Bonus Auto-Applied! 🎁'} (-$25.00)` });
      } else {
          setAppliedPromo("");
          setDiscount(0);
          setCouponMsg({ type: "", text: "" });
      }
  }, [totals.serviceSubtotal, totals.handlingSubtotal, totals.insuranceSubtotal, totals.specialChargesSubtotal, userProfile?.referredBy, userProfile?.referralRewardPaid, t]);
  
   const handleApplyCoupon = async () => {
    if (!couponCode.trim()) return;
    if (totals.count === 0) { setCouponMsg({ type: "error", text: "Select items first." }); return; }

    setValidatingCoupon(true);
    setCouponMsg({ type: "", text: "" });
    setDiscount(0);
    setAppliedPromo("");

    const tempBaseTotal = totals.serviceSubtotal + totals.handlingSubtotal + totals.insuranceSubtotal + totals.specialChargesSubtotal;

    try {
      const res = await fetch('/api/promo/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: couponCode, subtotal: tempBaseTotal }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setDiscount(data.discount);
        setAppliedPromo(data.code);
        setCouponMsg({ type: "success", text: `Promo applied! (-$${Number(data.discount).toFixed(2)})` });
      } else {
        setCouponMsg({ type: "error", text: data.reason || "Invalid or expired code." });
      }
    } catch {
      setCouponMsg({ type: "error", text: "Could not validate the code. Try again." });
    } finally {
      setValidatingCoupon(false);
    }
  };

  const handlePay = async () => {
      if (!selectedCardId) {
          setShowMobileSummary(true); 
          if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(50);
          return;
      }

      if (totals.count === 0) return;

      if (isPayingRef.current) return; 
      isPayingRef.current = true; 
      setIsProcessing(true);

      const finalShippingAddress = currentAddress 
          ? `${currentAddress.fullName} | ${currentAddress.address}, ${currentAddress.cityZip}, ${currentAddress.country} | Tel: ${currentAddress.phone}`
          : `${userProfile.name} | ${userProfile.address}, ${userProfile.cityZip}, ${userProfile.countryCode} | Tel: ${userProfile.phone}`;

      try {
          let selectedCourier = null;
          let courierService = null;
       let packageServiceType = 'SHIPPING_INTL'; 

          if (selectedBillIds.length > 0) {
              const primaryId = selectedBillIds[0];
              const rate = selectedRateMap[primaryId];
              const originalBill = bills.find(b => b.id === primaryId);

              if (rate) {
                  selectedCourier = rate.carrier; 
                  courierService = rate.service;
                  // 🔥 Preservar serviceType original de la consolidación
                  packageServiceType = originalBill?.serviceType || 'SHIPPING_INTL';
              } else {
                  const isStorePickup = originalBill?.serviceType === 'PICKUP' || 
                                        originalBill?.courierService === 'Entregar en Tienda' ||
                                        originalBill?.description?.toUpperCase().includes('PICKUP');

                  if (isStorePickup) {
                      selectedCourier = 'CLIENTE_RETIRO';
                      courierService = 'Recogida en Tienda';
                      packageServiceType = 'STORE_PICKUP'; 
                  } else if (originalBill?.selectedCourier) {
                      selectedCourier = originalBill.selectedCourier;
                      courierService = originalBill.courierService;
                  } else {
                      selectedCourier = "Gasp Maker Cargo";
                  }
              }
          }

          const billsPayload = selectedBillIds.map(id => {
             const bill = bills.find(b => b.id === id);
             const rate = selectedRateMap[id];
             
             const isConsolidated = bill?.serviceType === 'CONSOLIDATION' || 
                                    bill?.serviceType === 'OCEAN_CONSOLIDATION' ||
                                    bill?.description?.toLowerCase().includes('consolid') ||
                                    (bill?.packages && bill?.packages.length > 1);
             
             let dynamicHandling = 0;
             const isOcean = bill?.serviceType === 'OCEAN_CONSOLIDATION';

             if (isConsolidated && !isOcean && bill?.packages) {
                 let chargeablePackagesCount = 0;
                 bill.packages.forEach((pkg: any) => {
                     const isDocument = pkg.courier === 'Buzón Virtual' || 
                                        (pkg.carrierTrackingNumber || '').startsWith('DOC-') || 
                                        (pkg.gmcTrackingNumber || '').startsWith('GMC-DOC-') ||
                                        pkg.description === "Documento Físico (Enviado desde Buzón)";
                     if (!isDocument) chargeablePackagesCount++;
                 });
                 const noFee = userProfile?.noConsolidationFee === true;
                 dynamicHandling = noFee ? 0 : chargeablePackagesCount * 0.60;
             } else if (isConsolidated && !isOcean) {
                 dynamicHandling = 0.60;
             }
             
             const val = Number(bill?.declaredValue) || 0;
             const ins = val > 100 ? val * 0.03 : 0;
             
             let itemServicePrice = 0;
             if (rate) {
                 itemServicePrice = rate.price;
             } else {
                 const totalFromServer = bill?.totalAmount || 0;
                 itemServicePrice = Math.max(0, totalFromServer - (bill?.handlingFee || 0) - ins);
             }

             const billSpecialChargesObj = typeof bill?.extraCharges === 'string' ? JSON.parse(bill.extraCharges) : (bill?.extraCharges || {});
             let localSpecialCharges = 0;
             if (billSpecialChargesObj.hazmatPrepFee) localSpecialCharges += 120.00;
             if (billSpecialChargesObj.hazmatShippingLineFee) localSpecialCharges += 180.00;
             if (billSpecialChargesObj.airHazmat) localSpecialCharges += 275.00;
             if (billSpecialChargesObj.eei) localSpecialCharges += 40.00;

             return {
                 id: id,
                 amount: itemServicePrice + dynamicHandling + ins + localSpecialCharges
             };
          });

          const allPackageIds = selectedBillIds.flatMap(billId => {
              const bill = bills.find(b => b.id === billId);
              if (bill && bill.packages && Array.isArray(bill.packages) && bill.packages.length > 0) {
                  return bill.packages.map((p: any) => p.id);
              }
              return [billId]; 
          });

    const payloadToSend = {
    // Monto ANTES de la billetera: el servidor es quien la resta
    amountNet: Number((totals.total + (useWallet ? totals.appliedWallet : 0)).toFixed(2)),
    paymentMethodId: selectedCardId,
    serviceType: 'BILL_PAYMENT',
    packageServiceType: packageServiceType, 
    description: `Pago Envíos (${totals.count}) ${discount > 0 ? "(Promo Applied)" : ""}`,
    packageIds: allPackageIds,
    billDetails: billsPayload, 
    billIds: selectedBillIds,          
    selectedCourier: selectedCourier,  
    courierService: courierService,
    discountApplied: discount,
        promoCode: discount > 0 && appliedPromo ? appliedPromo : undefined,
    shippingAddress: finalShippingAddress,
    walletDiscount: useWallet ? totals.appliedWallet : 0,
    idempotencyKey: idempotencyKey,
    // 🔥 EasyPost Rate IDs exactos — para comprar la etiqueta correcta
    easypostRateId: selectedRateMap[selectedBillIds[0]]?.id || null,
    easypostShipmentId: selectedRateMap[selectedBillIds[0]]?.shipmentId || null,
};

          const payRes = await fetch('/api/payments/charge', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payloadToSend)
          });
          
          if (!payRes.ok) {
              const errData = await payRes.json();
              throw new Error(errData.message || "Error en el pago.");
          }
          
          setBills(prevBills => prevBills.filter(bill => !selectedBillIds.includes(bill.id)));
          setSelectedBillIds([]);
          setSelectedRateMap({});
          setRatesMap({});
          setDiscount(0);
          router.refresh();
          router.push(`/${locale}/dashboard-cliente`);

      } catch (e: any) { 
          alert(e.message); 
          setIdempotencyKey(Math.random().toString(36).substring(2) + Date.now().toString(36));
      }
      finally { 
          setIsProcessing(false); 
          isPayingRef.current = false;
      }
  };

  const toggleBill = (id: string) => {
      if (selectedBillIds.includes(id)) setSelectedBillIds(prev => prev.filter(i => i !== id));
      else setSelectedBillIds(prev => [...prev, id]);
  };

  const handleAddCardRedirect = () => {
    router.push(`/${locale}/account-settings?tab=billing`);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-fadeIn pb-40 lg:pb-10 font-montserrat">
        
        <div className="flex justify-center items-center py-6">
            <h1 className="text-2xl font-bold text-gmc-gris-oscuro font-garamond flex items-center gap-2">
                <FileText className="text-gmc-dorado-principal"/> {t('title')}
            </h1>
        </div>

        {bills.length === 0 ? (
            <div className="text-center py-20 bg-white rounded-xl shadow-sm border border-gray-200">
                <Check size={40} className="mx-auto text-green-500 mb-4"/>
                <h2 className="text-xl font-bold text-gray-800">{tPickup('successTitle')}</h2>
                <p className="text-gray-500 mb-6">{t('backDashboard')}</p>
                <Link href={`/${locale}/dashboard-cliente`} className="px-6 py-3 bg-gmc-gris-oscuro text-white rounded-lg font-bold">{t('backDashboard')}</Link>
            </div>
        ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                
                <div className="lg:col-span-2 space-y-4">
                    <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
                        
                        <div onClick={() => setIsBillsOpen(!isBillsOpen)} className="p-5 flex justify-between items-center cursor-pointer bg-white border-b border-gray-100">
                            <div className="flex items-center gap-3">
                                <span className="bg-red-50 text-red-600 p-2 rounded-full border border-red-100"><AlertCircle size={18}/></span>
                                <span className="font-bold text-gray-800 text-sm">{bills.length} {t('statusPending')}</span>
                            </div>
                            {isBillsOpen ? <ChevronUp size={18} className="text-gray-400"/> : <ChevronDown size={18} className="text-gray-400"/>}
                        </div>

                        {isBillsOpen && (
                            <div className="p-5 grid grid-cols-1 gap-6 bg-gray-50/50">
                                {bills.map((bill) => {
                                    const isSelected = selectedBillIds.includes(bill.id);
                                    const rates = ratesMap[bill.id];
                                    const selectedRate = selectedRateMap[bill.id];
                                    
                                   const isConsolidated = bill.serviceType === 'CONSOLIDATION' || 
                                   bill.serviceType === 'OCEAN_CONSOLIDATION' ||
                                   bill.description?.toLowerCase().includes('consolid') ||
                                   (bill.packages && bill.packages.length > 1);

                                  const isVisualLocalAura = selectedRate && 
                                                              selectedRate.carrier === 'Gasp Maker Cargo' && 
                                                              selectedRate.service === 'Local Delivery (Aura)';
                                    
                                    // 🔥 VARIABLES DE BLOQUEO VISUAL (Marítimo y Camión Local)
                                    const isOceanVisual = bill.serviceType === 'OCEAN_CONSOLIDATION';
                                    const isLocalVisual = bill.serviceType === 'LOCAL_DELIVERY';

                                    const isVipVisual = planType === 'VIP_WHOLESALE';
                                    const vipFreeDaysStart = tenantRates.vip_free_days_start ?? 22;
                                    const vipFreeDaysEnd = tenantRates.vip_free_days_end ?? 28;
                                    const defaultHandlingVisual = isVipVisual ? (tenantRates.handling_vip ?? 0.50) : (tenantRates.handling_standard ?? 0.60);
                                    let effectiveHandling = 0;
                                    
                                    // 🔥 PROTEGEMOS EL HANDLING FEE (Para que no se cobre por paquete en Marítimo/Local)
                                    if (isConsolidated && !isVisualLocalAura && (!isLocalVisual || bill.chargeConsolidationFee)) {
                                        if (!bill.packages || bill.packages.length === 0) {
                                            const today = new Date();
                                            const dayOfMonth = today.getDate();

                                        if (isVipVisual && dayOfMonth >= vipFreeDaysStart && dayOfMonth <= vipFreeDaysEnd) {
                                                effectiveHandling = 0;
                                            } else {
                                                effectiveHandling = 1 * defaultHandlingVisual;
                                            }
                                        } else {
                                            let chargeableCount = 0;
                                            bill.packages.forEach((pkg: any) => {
                                                const isDocument = pkg.courier === 'Buzón Virtual' || 
                                                                   (pkg.carrierTrackingNumber || '').toUpperCase().includes('DOC-') || 
                                                                   (pkg.gmcTrackingNumber || '').toUpperCase().includes('GMC-DOC-') ||
                                                                   (pkg.description && pkg.description.toLowerCase().includes('documento f'));
                                                
                                                if (!isDocument) {
                                                    if (isVipVisual) {
                                                        const today = new Date();
                                                        const dayOfMonth = today.getDate();

                                                      if (dayOfMonth >= vipFreeDaysStart && dayOfMonth <= vipFreeDaysEnd) {
                                                        } else {
                                                            chargeableCount++;
                                                        }
                                                    } else {
                                                        chargeableCount++;
                                                    }
                                                }
                                            });
                                            const noFeeVisual = userProfile?.noConsolidationFee === true;
                                            effectiveHandling = noFeeVisual ? 0 : chargeableCount * defaultHandlingVisual;
                                        }
                                    }

                                    const val = Number(bill.declaredValue) || 0;
                                    const ins = val > 100 ? val * 0.03 : 0;
                                    const visualWeight = Number(bill.weightLbs) || 0;

                                    // =========================================================
                                    // 🔥 CÁLCULO INDIVIDUAL DE CARGOS ESPECIALES PARA ESTA CAJA
                                    // =========================================================
                                    const billSpecialChargesObj = typeof bill.extraCharges === 'string' ? JSON.parse(bill.extraCharges) : (bill.extraCharges || {});
                                    let billSpecialChargesTotal = 0;
                                    const billActiveSpecialCharges: { label: string; amount: number }[] = [];
                                    
                                    if (billSpecialChargesObj.hazmatPrepFee) { billSpecialChargesTotal += 120.00; billActiveSpecialCharges.push({ label: tPackage("hazmatPrepFee"), amount: 120.00 }); }
                                    if (billSpecialChargesObj.hazmatShippingLineFee) { billSpecialChargesTotal += 180.00; billActiveSpecialCharges.push({ label: tPackage("hazmatShippingFee"), amount: 180.00 }); }
                                    if (billSpecialChargesObj.airHazmat) { billSpecialChargesTotal += 275.00; billActiveSpecialCharges.push({ label: tPackage("airHazmatCompliance"), amount: 275.00 }); }
                                    if (billSpecialChargesObj.eei) { billSpecialChargesTotal += 40.00; billActiveSpecialCharges.push({ label: tPackage("eeiCustomsFee"), amount: 40.00 }); }

                                    const billHasSpecialHandling = billSpecialChargesTotal > 0;

                                    let baseDisplayPrice = bill.totalAmount || 0;
                                    if (selectedRate) {
                                        // 🛡️ BLOQUEO ESTRICTO VISUAL: Solo aplica regla 2.80 si NO ES Local y NO ES Marítimo
                                        if (isVipVisual && visualWeight >= 230 && !isVisualLocalAura && !isLocalVisual && !isOceanVisual) {
                                            baseDisplayPrice = visualWeight * 2.80;
                                        } else {
                                            baseDisplayPrice = selectedRate.price;
                                        }
                                    } else {
                                        // 🛡️ BLOQUEO ESTRICTO VISUAL AQUÍ TAMBIÉN
                                        if (isVipVisual && visualWeight >= 230 && !isVisualLocalAura && !isLocalVisual && !isOceanVisual) {
                                            baseDisplayPrice = visualWeight * 2.80;
                                        }
                                    }
                                    
                                    // 🔥 SUMAMOS LOS CARGOS ESPECIALES AL TOTAL DE ESTA CAJA
                                    const displayPrice = baseDisplayPrice + effectiveHandling + ins + billSpecialChargesTotal;

                                    const isPickup = bill.serviceType === 'PICKUP' || 
                                                     bill.courierService === 'Entregar en Tienda' || 
                                                     bill.description?.toUpperCase().includes('PICKUP');

                                   const needsQuote = !isPickup && !selectedRate && !rates;
                                    return (
                                        <div key={bill.id} className={`relative bg-white p-5 rounded-2xl border-2 transition-all shadow-sm flex flex-col overflow-hidden ${isSelected ? 'border-gmc-dorado-principal ring-2 ring-yellow-50/50' : 'border-gray-100 hover:border-gray-300'}`}>
                                            
                                            {/* 🔥 ETIQUETA ROJA DE MANEJO ESPECIAL 🔥 */}
                                            {billHasSpecialHandling && (
                                                <div className="absolute top-0 right-0 bg-orange-500 text-white text-[9px] font-black px-3 py-1 rounded-bl-xl uppercase tracking-widest shadow-sm z-10 flex items-center gap-1">
                                                    <AlertTriangle size={10} /> {tPackage("specialHandling")}
                                                </div>
                                            )}

                                            <div className="flex justify-between items-start mb-4">
                                                <div className="flex items-start gap-4">
                                                    <div 
                                                        onClick={() => (isPickup || selectedRate) && toggleBill(bill.id)}
                                                        className={`w-6 h-6 mt-1 rounded-lg border-2 flex items-center justify-center cursor-pointer transition-colors ${isSelected ? 'bg-gmc-dorado-principal border-gmc-dorado-principal text-white' : 'border-gray-300 bg-gray-50'}`}
                                                    >
                                                        {isSelected && <Check size={14} strokeWidth={4}/>}
                                                    </div>
                                                    <div>
                                                        <h3 className="font-bold text-gray-800 text-base leading-tight">{getTypeLabel(bill.type)} {bill.description}</h3>
                                                        <p className="text-[11px] text-gray-400 font-mono mt-1 uppercase tracking-wider">ID: {bill.gmcShipmentNumber}</p>
                                                        
                                                        <div className="flex flex-wrap gap-2 mt-2">
                                                            {bill.packages && (
                                                                <span className="text-[10px] bg-blue-50 text-blue-700 px-2 py-1 rounded font-bold">
                                                                    📦 {bill.packages.length} {t('packages')}
                                                                </span>
                                                            )}
                                                            {effectiveHandling > 0 && !bill.gmcShipmentNumber?.toUpperCase().startsWith('PICKUP') && <span className="text-[10px] bg-yellow-50 text-yellow-700 px-2 py-1 rounded font-bold border border-yellow-100">Fee ${effectiveHandling.toFixed(2)}</span>}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>

                                          {/* ========================================================= */}
{/* 🔥 RENDERIZADO VISUAL DINÁMICO DE PALLETS MÚLTIPLES 🔥   */}
{/* ========================================================= */}
{(() => {
    const auraList = typeof bill.auraDetails === 'string' ? JSON.parse(bill.auraDetails) : bill.auraDetails;
    const isAuraDetails = Array.isArray(auraList) && auraList.length > 0;

    if (isAuraDetails) {
        return (
            <div className="mb-5 pl-10 flex flex-col gap-2">
                {auraList.map((bulto: any, idx: number) => (
                    <div key={idx} className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs font-bold border w-full shadow-sm ${isOceanVisual ? 'bg-blue-50/50 text-blue-800 border-blue-200' : 'bg-gray-100 text-gray-700 border-gray-200'}`}>
                        <span className="flex items-center gap-2">
                            {isOceanVisual ? <Ship size={14} className="text-blue-500"/> : <Box size={14} className="text-gray-500"/>}
                            <span className={isOceanVisual ? 'text-blue-900' : 'text-gray-900'}>
                                {isOceanVisual ? `Pallet #${idx + 1}` : `Box #${idx + 1}`}:
                            </span>
                        </span>
                        <span className="flex items-center gap-1">
                            <Scale size={12} className={isOceanVisual ? "text-blue-500" : "text-gray-500"}/> {bulto.weight} lb
                        </span>
                        <span className="flex items-center gap-1">
                            <Ruler size={12} className={isOceanVisual ? "text-blue-500" : "text-gray-500"}/> {bulto.length}x{bulto.width}x{bulto.height} in
                        </span>
                    </div>
                ))}
            </div>
        );
    }

                                                // Fallback si no tiene pallets múltiples (Ej: Aéreo)
                                                return (
                                                    <div className="flex gap-3 mb-5 pl-10">
                                                        <span className="inline-flex items-center gap-1 bg-gray-100 text-gray-600 px-3 py-1.5 rounded-lg text-xs font-bold border border-gray-200">
                                                            <Scale size={12}/> {bill.weightLbs} lb
                                                        </span>
                                                        <span className="inline-flex items-center gap-1 bg-gray-100 text-gray-600 px-3 py-1.5 rounded-lg text-xs font-bold border border-gray-200">
                                                            <Ruler size={12}/> {bill.lengthIn}x{bill.widthIn}x{bill.heightIn}
                                                        </span>
                                                    </div>
                                                );
                                            })()}

                                            <div className="pl-0 sm:pl-2">
                                               {needsQuote && !rates ? (
    rateErrorMap[bill.id] ? (
        // 🔥 NUEVO: Mensaje de error visual multilingüe
        <div className="w-full py-4 px-4 bg-red-50 border border-red-200 rounded-xl flex items-start gap-3">
            <AlertCircle size={18} className="text-red-500 mt-0.5 shrink-0"/>
            <div>
                <p className="text-sm font-bold text-red-700">{t('oceanNotAvailableTitle')}</p>
                <p className="text-xs text-red-500 mt-1">{rateErrorMap[bill.id]}</p>
            </div>
        </div>
    ) : (
        <button 
            onClick={() => handleGetRates(bill)}
            disabled={loadingRatesId === bill.id}
            className="w-full py-3 bg-blue-600 text-white text-sm font-bold rounded-xl hover:bg-blue-700 transition shadow-md flex justify-center items-center gap-2"
        >
            {loadingRatesId === bill.id ? <Loader2 className="animate-spin" size={16}/> : <Truck size={16}/>}
            {t('viewOptionsBtn')}
        </button>
    )
                                                ) : (
                                                    <div className="space-y-3">
                                                        {isSelected && selectedRate ? (
                                                            <div className="bg-white border border-gmc-dorado-principal rounded-xl p-4 shadow-sm animate-fadeIn">
                                                                <div className="flex justify-between items-center mb-3">
                                                                    <div className="flex items-center gap-3">
                                                                        <div className="w-10 h-10 bg-gray-50 rounded-lg p-1 border border-gray-100 flex items-center justify-center">
                                                                            <Image src={selectedRate.logo || '/gaspmakercargoproject.png'} alt="Courier" width={32} height={32} className="object-contain"/>
                                                                        </div>
                                                                        <div>
                                                                            <p className="font-bold text-gray-800 text-sm">{cleanCarrierName(selectedRate.carrier)}</p>
                                                                            <p className="text-[10px] text-gray-500">{cleanServiceName(selectedRate.service)}</p>
                                                                            <p className="text-[10px] text-gray-400 mt-0.5">{formatDays(selectedRate.days || '', tPackage)}</p>
                                                                        </div>
                                                                    </div>
                                                                    <p className="text-xl font-bold text-gmc-gris-oscuro">${displayPrice.toFixed(2)}</p>
                                                                </div>
                                                                
                                                                <div className="border-t border-gray-100 pt-2 mt-2 space-y-1">
    {(selectedRate as any).auraDetails?.baseFare !== undefined ? (
        <>
            <div className="flex justify-between text-xs text-gray-500">
                <span>Service</span><span>${(selectedRate as any).auraDetails.baseFare.toFixed(2)}</span>
            </div>
            {(selectedRate as any).auraDetails.distanceSurcharge > 0 && (
                <div className="flex justify-between text-xs text-blue-500">
                    <span>Distance</span><span>+${(selectedRate as any).auraDetails.distanceSurcharge.toFixed(2)}</span>
                </div>
            )}
        </>
    ) : (
        <div className="flex justify-between text-xs text-gray-500">
            <span>{t('freightCost')}</span><span>${selectedRate.price.toFixed(2)}</span>
        </div>
    )}
                                                                    {effectiveHandling > 0 && (
                                                                        <div className="flex justify-between text-xs text-yellow-600">
                                                                            <span>{t('consolidationFee')}</span><span>+${effectiveHandling.toFixed(2)}</span>
                                                                    </div>
                                                                    )}
                                                                    {ins > 0 && (
                                                                        <div className="flex justify-between text-xs text-blue-600">
                                                                            <span>Insurance</span><span>+${ins.toFixed(2)}</span>
                                                                        </div>
                                                                    )}
                                                                    {/* 🔥 NUEVO: MOSTRAR CARGOS ESPECIALES EN LA TARJETA 🔥 */}
                                                                    {billActiveSpecialCharges.map((charge, idx) => (
                                                                        <div key={idx} className="flex justify-between text-xs text-orange-500 font-medium">
                                                                            <span>{charge.label}</span><span>+${charge.amount.toFixed(2)}</span>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            rates && (
                                                                <div className="animate-slideDown">
                                                                    <p className="text-[10px] font-bold text-gray-400 uppercase mb-2 tracking-wider">{t('select')}:</p>
                                                                    <div className="space-y-2">
                                                                        {rates.map(rate => (
                                                                            <div 
                                                                                key={rate.id} 
                                                                                onClick={() => handleSelectRate(bill.id, rate)}
                                                                                className="flex justify-between items-center p-3 border border-gray-200 rounded-xl hover:border-blue-400 cursor-pointer bg-white hover:bg-blue-50/30 transition-all group"
                                                                            >
                                                                                <div className="flex items-center gap-3">
                                                                                    <div className="w-10 h-10 bg-gray-50 rounded-lg p-1 border border-gray-100 flex items-center justify-center group-hover:bg-white transition-colors">
                                                                                        {rate.logo ? <Image src={rate.logo} alt={rate.carrier} width={32} height={32} style={{objectFit:'contain'}}/> : <Truck size={16} className="text-gray-400"/>}
                                                                                    </div>
                                                                                    <div className="text-sm">
                                                                                        <p className="font-bold text-gray-700">{cleanCarrierName(rate.carrier)}</p>
                                                                                        <p className="text-[11px] text-gray-500 font-medium leading-tight mt-0.5 line-clamp-2">{cleanServiceName(rate.service)}</p>
                                                                                        <p className="text-[10px] text-gray-400 font-bold mt-1 flex items-center gap-1"><Clock size={10} /> {formatDays(rate.days || '', tPackage)}</p>
                                                                                    </div>
                                                                                </div>
                                                                                <span className="text-sm font-bold text-blue-600">${rate.price.toFixed(2)}</span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            )
                                                        )}
                                                        
                                                        {isPickup && !selectedRate && (
                                                            <div className="flex justify-between items-center p-3 bg-green-50 border border-green-200 rounded-xl">
                                                                <span className="flex items-center gap-2 text-green-700 font-bold text-sm"><Box size={14}/> {t('pickupInStore') || "Pickup en Tienda"}</span>
                                                                <span className="text-lg font-bold text-green-800">${(bill.totalAmount || 0).toFixed(2)}</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>

                {/* DERECHA: RESUMEN DE PAGO (DESKTOP) */}
                <div className="hidden lg:block lg:col-span-1">
                    <div ref={paymentSectionRef} className="bg-gmc-gris-oscuro text-white p-6 rounded-2xl shadow-xl sticky top-6">
                        <h3 className="font-bold text-gmc-dorado-principal text-lg mb-4 border-b border-gray-600 pb-2">{tPickup('summaryTitle')}</h3>
                        
                        <div className="mb-6 bg-gray-800 p-4 rounded-xl border border-gray-700">
                            <label className="flex items-center gap-2 text-xs font-bold text-gray-400 uppercase mb-3">
                                <MapPin size={16} className="text-gmc-dorado-principal" /> {t('shippingDestination')}
                            </label>
                            {allAddresses.length > 0 ? (
                                <div className="relative">
                                    <select 
                                        value={selectedAddressId} 
                                        onChange={handleAddressChange}
                                        className="w-full bg-gray-700 text-white text-sm font-bold p-3 pr-10 rounded-lg border border-gray-600 focus:border-gmc-dorado-principal focus:ring-1 focus:ring-gmc-dorado-principal outline-none appearance-none cursor-pointer"
                                    >
                                        {allAddresses.map((addr) => (
                                            <option key={addr.id} value={addr.id}>
                                                {addr.fullName} - {addr.country} {addr.isDefault ? '(DEFAULT)' : ''}
                                            </option>
                                        ))}
                                    </select>
                                    <ChevronDown size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                                </div>
                            ) : (
                                <div className="text-sm text-yellow-400 bg-yellow-400/10 p-3 rounded border border-yellow-400/20">
                                    {t('noAddresses')} <Link href={`/${locale}/account-settings`} className="underline font-bold">{t('addAddressHere')}</Link>.
                                </div>
                            )}
                        </div>

                       {totals.count === 0 ? (
    <div className="flex flex-col justify-center items-center h-[200px] text-center opacity-50">
        <Truck size={48} className="mb-4 text-gray-400" />
        <p className="text-sm text-gray-300 max-w-[200px]">{t('selectInvoice')}</p>
    </div>
) : (
    <div className="animate-fadeIn">
        <div className="space-y-3 text-sm mb-6">
            <div className="flex justify-between">
                <span className="text-gray-300">{t('freightCost')}</span>
                <span className="font-bold">${totals.serviceSubtotal.toFixed(2)}</span>
            </div>

            {totals.handlingSubtotal > 0 && (
                <div className="flex justify-between text-yellow-400">
                    <span>{t('consolidationFee')}</span>
                    <span className="font-bold">+${totals.handlingSubtotal.toFixed(2)}</span>
                </div>
            )}

            {totals.containerFeeSubtotal > 0 && (
                <div className="flex justify-between text-blue-300">
                    <span>{t('containerFeeLabel')}</span>
                    <span className="font-bold">+${totals.containerFeeSubtotal.toFixed(2)}</span>
                </div>
            )}


            {totals.insuranceSubtotal > 0 && (
                <div className="flex justify-between text-blue-300">
                    <span className="flex items-center gap-1"><ShieldCheck size={14}/> + Ins (3%)</span>
                    <span className="font-bold">+${totals.insuranceSubtotal.toFixed(2)}</span>
                </div>
            )}
                                    {/* 🔥 NUEVA SECCIÓN DE CARGOS ESPECIALES EN DESKTOP (MULTILINGÜE) 🔥 */}
                                    {totals.specialChargesSubtotal > 0 && (
                                        <div className="pt-2 pb-2">
                                            {totals.allActiveSpecialCharges.map((charge, idx) => (
                                                <div key={idx} className="flex justify-between text-sm text-orange-400 font-medium">
                                                    <span className="flex items-center gap-1"><AlertTriangle size={12} /> {charge.label}</span>
                                                    <span>+${charge.amount.toFixed(2)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    <div className="flex justify-between text-gray-400 text-xs">
                                        <span className="flex items-center gap-1"><Info size={12}/> {t('processingFee')}</span>
                                        <span>+${totals.fee.toFixed(2)}</span>
                                    </div>

                                    {discount > 0 && (
                                        <div className="flex justify-between text-green-400 font-bold bg-green-900/30 p-2 rounded">
                                            <span className="flex items-center gap-1"><Tag size={12} /> {t('discount')}</span>
                                            <span>-${discount.toFixed(2)}</span>
                                        </div>
                                    )}

                                    <div className="pt-2 border-t border-gray-600 mt-2">
                                        {discount > 0 ? (
                                    <div className="bg-green-900/30 border border-green-500/30 p-3 rounded-lg flex items-center justify-between mt-3">
                                    <p className="text-xs font-bold text-green-400 flex items-center gap-2">
                                    <CheckCircle size={14} /> {couponMsg.text || "Promo Applied!"}
                                        </p>
                                    </div>
                                         ) : (
                                    <div className="mt-3">
                                    <div className="flex gap-2">
                                    <input type="text" placeholder="Promo Code (Optional)" value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} className="w-full bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-xs text-white placeholder-gray-400 focus:outline-none focus:border-[#EAD8B1]" />
                                    <button onClick={handleApplyCoupon} disabled={validatingCoupon || !couponCode} className="bg-[#EAD8B1] text-[#222b3c] px-3 py-2 rounded-lg text-xs font-bold hover:brightness-110 disabled:opacity-50">
                                       {validatingCoupon ? <Loader2 className="animate-spin" size={14} /> : "Apply"}
                                    </button>
                                    </div>
                                        {couponMsg.text && couponMsg.type === "error" && <p className="text-[10px] mt-2 font-bold flex items-center gap-1 text-red-400"><AlertCircle size={10} />{couponMsg.text}</p>}
                                    </div>
                                         )}
                                    </div>

                                    {walletBalance > 0 && (
                                        <div className="mt-4 p-3 bg-gradient-to-r from-yellow-500/10 to-yellow-600/20 border border-yellow-500/30 rounded-xl">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <div className="bg-yellow-500/20 p-1.5 rounded-lg text-yellow-400">
                                                        <DollarSign size={16} />
                                                    </div>
                                                    <div>
                                                        <p className="text-xs font-bold text-yellow-400 uppercase tracking-wide">{t('walletTitle')}</p>
                                                        <p className="text-[10px] text-yellow-400/80">{t('walletBalance')}: ${walletBalance.toFixed(2)}</p>
                                                    </div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer">
                                                    <input type="checkbox" className="sr-only peer" checked={useWallet} onChange={() => setUseWallet(!useWallet)} />
                                                    <div className="w-9 h-5 bg-gray-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-yellow-500"></div>
                                                </label>
                                            </div>
                                            {useWallet && totals.appliedWallet > 0 && (
                                                <div className="mt-2 pt-2 border-t border-yellow-500/20 flex justify-between text-xs font-bold text-yellow-400">
                                                    <span>{t('walletApplied') || "Saldo a aplicar"}:</span>
                                                    <span>-${totals.appliedWallet.toFixed(2)}</span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                   {isTrinidad && totals.total > 0 && (
                                   <div className="mt-4 p-3 bg-blue-900/20 border border-blue-500/30 rounded-xl mb-3">
                                   <div className="flex items-center gap-2 mb-1">
                                  <span className="text-lg">🇹🇹</span>
                                  <p className="text-xs font-bold text-blue-400 uppercase tracking-wide">{t('localPaymentEnabled')}</p>
                                  </div>
                                  <p className="text-[10px] text-gray-400 mb-2">
                                {t('localPaymentDesc')} ({t('exchangeRateLabel')}: 1 USD = {tasaTTD} TTD).
                               </p>
                            <div className="pt-2 border-t border-blue-500/20 flex justify-between text-sm font-black text-blue-400">
                           <span>{t('amountToCharge')}</span>
                           <span>${montoTTD} TTD</span>
                            </div>
                             </div>
                             )}

                                    <div className="flex justify-between text-xl font-bold pt-2 border-t border-gray-600 text-gmc-dorado-principal mt-4">
                                        <span>{tPickup('sumTotal')}</span>
                                        <span>${totals.total.toFixed(2)}</span>
                                    </div>
                                </div>

                               <div className="mb-6">
                         <p className="text-xs font-bold text-gray-400 mb-2 uppercase">{tPickup('paymentTitle')}</p>
                        {cards.length > 0 ? (
                       <div className="space-y-3">
                      <div className="bg-gray-700 p-3 rounded flex items-center justify-between border border-gray-600">
                     <div className="flex items-center gap-2"><CreditCard size={16}/><span className="text-xs">•••• {cards.find(c => c.id === selectedCardId)?.last4}</span></div>
                    <Link href={`/${locale}/account-settings`} className="text-xs text-gmc-dorado-principal">{tPickup('btnChange')}</Link>
                     </div>
                   <button onClick={handleAddCardRedirect} className="text-xs text-[#EAD8B1] hover:underline flex items-center gap-1">
                   <Plus size={12} /> {t('addNewCard')}
                   </button>
                   </div>
                   ) : (
                 <button onClick={handleAddCardRedirect} className="w-full py-3 rounded-lg border border-gray-600 bg-gray-700/50 text-white hover:bg-gray-700 transition flex items-center justify-center gap-2 text-sm font-bold group">
                  <div className="bg-gray-800 p-1 rounded group-hover:bg-gray-900 transition"><Plus size={16} /></div>
                {t('addCardWallet')}
                </button>
               )}
                </div>

                {/* Zelle button - only for Gasp Maker Cargo */}
{selectedBillIds.length > 0 && (() => {
  const primaryRate = selectedRateMap[selectedBillIds[0]];
  const isGaspMaker = !primaryRate || primaryRate.carrier === 'Gasp Maker Cargo';
  if (!isGaspMaker) return null;
  const zelleAmount = (totals.total - totals.fee).toFixed(2);
  return (
    <button
      onClick={() => setShowZelleModal(true)}
      className="w-full py-3 bg-[#6D1ED4] text-white font-bold rounded-xl flex justify-center items-center gap-2 hover:bg-[#5a19b0] transition-colors mb-2"
    >
      <span className="text-lg">💜</span> {t('zelleBtn')} — ${(totals.total - totals.fee).toFixed(2)}
    </button>
  );
})()}

                                <button onClick={handlePay} disabled={isProcessing || totals.count === 0 || totals.missingRateCount > 0} className="w-full py-3 bg-gmc-dorado-principal text-gmc-gris-oscuro font-bold rounded-xl flex justify-center items-center gap-2 hover:bg-white transition-colors disabled:opacity-50">
                                    {isProcessing ? <Loader2 className="animate-spin"/> : <DollarSign size={18}/>} {t('payNowBtn')}
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                {/* --- BARRA MÓVIL PREMIUM --- */}
                {bills.length > 0 && totals.count > 0 && (
                    <div className="lg:hidden fixed bottom-0 left-0 right-0 z-50">
                        <div className="absolute bottom-full left-0 right-0 h-8 bg-gradient-to-t from-gray-200/40 to-transparent pointer-events-none" />
                        
                        <div className="bg-[#222b3c] rounded-t-3xl shadow-[0_-5px_25px_rgba(0,0,0,0.2)] p-5 animate-slideUp text-white">
                            <div className="flex justify-between items-center gap-4">
                                <div onClick={() => setShowMobileSummary(!showMobileSummary)} className="flex flex-col cursor-pointer">
                                    <span className="text-[10px] text-[#EAD8B1] font-bold uppercase tracking-widest flex items-center gap-2 mb-1">
                                        {tPickup('sumTotal')} ({totals.count}) {showMobileSummary ? <ChevronDown size={14}/> : <ChevronUp size={14}/>}
                                    </span>
                                    <div className="text-3xl font-garamond font-bold leading-none text-white">${totals.total.toFixed(2)}</div>
                                </div>
                                
                                <button 
                                    onClick={handlePay} 
                                    disabled={isProcessing || totals.count === 0 || totals.missingRateCount > 0}
                                    className="bg-[#EAD8B1] text-[#222b3c] py-3.5 px-8 rounded-xl text-base font-bold shadow-lg active:scale-95 transition-transform flex items-center gap-2 disabled:opacity-50"
                                >
                                    {isProcessing ? <Loader2 className="animate-spin" size={18}/> : <DollarSign size={18}/>} {tPickup('btnPay')}
                                </button>
                            </div>

                            {showMobileSummary && (
                                <div className="mt-5 pt-5 border-t border-gray-600 space-y-3 text-sm animate-fadeIn max-h-[60vh] overflow-y-auto">
                                    
                                    <div className="pb-3 border-b border-gray-600 mb-3">
                                        <label className="flex items-center gap-2 text-xs font-bold text-gray-400 uppercase mb-2">
                                            <MapPin size={14} className="text-gmc-dorado-principal" /> {t('shippingDestination')}
                                        </label>
                                        {allAddresses.length > 0 ? (
                                            <div className="relative bg-gray-700 rounded-lg border border-gray-600">
                                                <select 
                                                    value={selectedAddressId} 
                                                    onChange={handleAddressChange}
                                                    className="w-full p-2.5 pr-8 bg-transparent text-white text-sm font-bold outline-none appearance-none"
                                                >
                                                    {allAddresses.map((addr) => (
                                                        <option key={addr.id} value={addr.id} className="text-black">
                                                            {addr.fullName} - {addr.country} {addr.isDefault ? '(DEF)' : ''}
                                                        </option>
                                                    ))}
                                                </select>
                                                <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                                            </div>
                                        ) : (
                                            <span className="text-xs text-yellow-400">{t('noAddressConfig')}</span>
                                        )}
                                    </div>

                                    <div className="flex justify-between text-gray-300">
                                        <span>{t('freightCost')}</span>
                                        <span>${totals.serviceSubtotal.toFixed(2)}</span>
                                    </div>
                                    
                                    {totals.handlingSubtotal > 0 && (
                                        <div className="flex justify-between text-[#EAD8B1]">
                                            <span>{t('consolidationFee')}</span>
                                            <span>+${totals.handlingSubtotal.toFixed(2)}</span>
                                        </div>
                                    )}

{totals.containerFeeSubtotal > 0 && (
    <div className="flex justify-between text-blue-300">
        <span>{t('containerFeeLabel')}</span>
        <span>+${totals.containerFeeSubtotal.toFixed(2)}</span>
    </div>
)}

{totals.insuranceSubtotal > 0 && (
    <div className="flex justify-between text-blue-300"><span>+ Insurance (3%)</span><span>+${totals.insuranceSubtotal.toFixed(2)}</span></div>
)}
                                    {totals.insuranceSubtotal > 0 && (
                                        <div className="flex justify-between text-blue-300"><span>+ Insurance (3%)</span><span>+${totals.insuranceSubtotal.toFixed(2)}</span></div>
                                    )}

                                    {/* 🔥 NUEVA SECCIÓN DE CARGOS ESPECIALES EN MÓVIL (MULTILINGÜE) 🔥 */}
                                    {totals.specialChargesSubtotal > 0 && (
                                        <div className="pt-1 pb-1">
                                            {totals.allActiveSpecialCharges.map((charge, idx) => (
                                                <div key={idx} className="flex justify-between text-sm text-orange-400 font-medium mt-1">
                                                    <span className="flex items-center gap-1"><AlertTriangle size={12} /> {charge.label}</span>
                                                    <span>+${charge.amount.toFixed(2)}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                    
                                    <div className="flex justify-between text-gray-500 text-xs">
                                        <span>{t('processingFee')}</span>
                                        <span>+${totals.fee.toFixed(2)}</span>
                                    </div>

                                    {discount > 0 && (
                                        <div className="flex justify-between text-green-400 font-bold">
                                            <span>{t('discount')}</span>
                                            <span>-${discount.toFixed(2)}</span>
                                        </div>
                                    )}

                                    <div className="pt-3 border-t border-gray-600 mt-2">
                                     {discount > 0 ? (
                                    <div className="bg-green-900/30 border border-green-500/30 p-3 rounded-lg flex items-center justify-between">
                                    <p className="text-sm font-bold text-green-400 flex items-center gap-2">
                                    <CheckCircle size={16} /> {couponMsg.text || "Promo Applied!"}
                                    </p>
                                    </div>
                                      ) : (
                                    <>
                                    <div className="flex gap-2">
                                    <input type="text" placeholder="Promo Code (Optional)" value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} className="flex-1 bg-gray-700 border border-gray-600 rounded-lg px-3 py-2 text-base text-white focus:outline-none focus:border-[#EAD8B1]" />
                                    <button onClick={handleApplyCoupon} disabled={validatingCoupon || !couponCode} className="bg-[#EAD8B1] text-[#222b3c] px-3 py-2 rounded-lg text-xs font-bold hover:brightness-110 disabled:opacity-50">
                                       {validatingCoupon ? <Loader2 className="animate-spin" size={14} /> : "Apply"}
                                     </button>
                                   </div>
                                       {couponMsg.text && couponMsg.type === "error" && <p className="text-[10px] mt-2 font-bold flex items-center gap-1 text-red-400"><AlertCircle size={10} />{couponMsg.text}</p>}
                                   </>
                                       )}
                                   </div>
                                   
                                    {walletBalance > 0 && (
                                        <div className="mt-3 p-3 bg-gradient-to-r from-yellow-500/10 to-yellow-600/20 border border-yellow-500/30 rounded-xl mb-3">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <div className="bg-yellow-500/20 p-1.5 rounded-lg text-yellow-400">
                                                        <DollarSign size={14} />
                                                    </div>
                                                    <div>
                                                        <p className="text-xs font-bold text-yellow-400 uppercase tracking-wide">{t('walletTitle')}</p>
                                                        <p className="text-[10px] text-yellow-400/80">{t('walletBalance')}: ${walletBalance.toFixed(2)}</p>
                                                    </div>
                                                </div>
                                                <label className="relative inline-flex items-center cursor-pointer">
                                                    <input type="checkbox" className="sr-only peer" checked={useWallet} onChange={() => setUseWallet(!useWallet)} />
                                                    <div className="w-9 h-5 bg-gray-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-yellow-500"></div>
                                                </label>
                                            </div>
                                            {useWallet && totals.appliedWallet > 0 && (
                                                <div className="mt-2 pt-2 border-t border-yellow-500/20 flex justify-between text-xs font-bold text-yellow-400">
                                                    <span>{t('walletApplied') || "Aplicado"}:</span>
                                                    <span>-${totals.appliedWallet.toFixed(2)}</span>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {isTrinidad && totals.total > 0 && (
                                        <div className="mt-3 p-3 bg-blue-900/20 border border-blue-500/30 rounded-xl mb-3">
                                            <div className="flex items-center gap-2 mb-1">
                                                <span className="text-lg">🇹🇹</span>
                                                <p className="text-xs font-bold text-blue-400 uppercase tracking-wide">{t('localPaymentEnabled')}</p>
                                            </div>
                                            <p className="text-[10px] text-gray-400 mb-2">
                                                {t('localPaymentDesc')} ({t('exchangeRateLabel')}: 1 USD = {tasaTTD} TTD).
                                            </p>
                                            <div className="pt-2 border-t border-blue-500/20 flex justify-between text-sm font-black text-blue-400">
                                                <span>{t('amountToCharge')}</span>
                                                <span>${montoTTD} TTD</span>
                                            </div>
                                        </div>
                                    )}

                                  <div className="pt-3 border-t border-gray-600 pb-4">
                                 <label className="block text-xs font-bold text-gray-400 uppercase mb-2">{tPickup('paymentTitle')}</label>
                                   {cards.length > 0 ? (
                                 <div className="space-y-2">
                                 <div className="relative bg-gray-700 rounded-lg border border-gray-600">
                                <select value={selectedCardId} onChange={(e) => setSelectedCardId(e.target.value)} className="w-full p-2.5 bg-transparent text-white text-sm font-bold outline-none">
                               {cards.map((c: any) => <option key={c.id} value={c.id} className="text-black">•••• {c.last4} ({c.brand})</option>)}
                              </select>
                              </div>
                             <button onClick={handleAddCardRedirect} className="text-xs text-[#EAD8B1] font-bold flex items-center gap-1 hover:underline">
                             <ExternalLink size={12}/> {t('manageInSettings')}
                             </button>
                             </div>
                           ) : (
                            <button onClick={handleAddCardRedirect} className="w-full py-2 bg-gray-700 text-white font-bold rounded-lg border border-gray-600 flex items-center justify-center gap-2">
                            <Plus size={14}/> {t('goToAddCard')}
                           </button>
                             )}
                             </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        )}

        {/* Zelle Modal */}
{showZelleModal && (
  <div className="fixed inset-0 bg-black/60 z-[9999] flex items-center justify-center p-4">
    <div className="bg-white rounded-2xl p-6 max-w-sm w-full">
      <h2 className="text-xl font-bold text-gray-900 mb-2">{t('zelleTitle')}</h2>
      <p className="text-sm text-gray-500 mb-4">{t('zelleDesc')}</p>
      <div className="bg-purple-50 rounded-xl p-4 mb-4 text-center">
        <p className="text-2xl font-bold text-purple-700">${(totals.total - totals.fee).toFixed(2)}</p>
        <p className="text-sm text-gray-500 mt-1">to</p>
        <p className="text-xl font-bold text-gray-900">+1 786 282 0763</p>
        <p className="text-xs text-gray-400 mt-2">{t('zelleMemo')}</p>
      </div>
      <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3 mb-4">
        <p className="text-xs text-yellow-700 font-medium">⚠️ {t('zelleWarning')}</p>
      </div>
      <button
        onClick={async () => {
          // El servidor calcula billetera y código; aquí solo mandamos el subtotal y lo que mostró la pantalla
          const zelleSubtotal = Number((totals.total - totals.fee + discount + (useWallet ? totals.appliedWallet : 0)).toFixed(2));
          const zelleExpected = Number((totals.total - totals.fee).toFixed(2));
          try {
            const res = await fetch('/api/payments/zelle-pending', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                billIds: selectedBillIds,
                subtotal: zelleSubtotal,
                expectedAmount: zelleExpected,
                promoCode: discount > 0 && appliedPromo ? appliedPromo : undefined,
                useWallet,
                selectedCourier: selectedRateMap[selectedBillIds[0]]?.carrier || null,
                courierService: selectedRateMap[selectedBillIds[0]]?.service || null,
              }),
            });
            if (!res.ok) {
              alert(res.status === 409 ? t('zelleAmountChanged') : t('zelleError'));
              return;
            }
          } catch {
            alert(t('zelleError'));
            return;
          }
          setShowZelleModal(false);
          alert('✅ ' + t('zelleSent'));
        }}
        className="w-full py-3 bg-[#6D1ED4] text-white font-bold rounded-xl mb-2"
      >
        {t('zelleSent')}
      </button>
      <button onClick={() => setShowZelleModal(false)} className="w-full py-3 text-gray-500 text-sm">
        {t('zelleCancel')}
      </button>
    </div>
  </div>
)}
    </div>
  );
}