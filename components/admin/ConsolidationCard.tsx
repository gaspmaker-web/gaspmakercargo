'use client';

import React, { useState, useEffect } from 'react';
import { Package, MapPin, Calendar, ArrowRight, X, Loader2, Box, Ruler, DollarSign, Truck, Plane, Ship, Plus, Trash2, AlertTriangle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import ConsolidationScanner from './ConsolidationScanner';

export default function ConsolidationCard({ request }: { request: any }) {
  const router = useRouter();

  // Estado del Modal
  const [showModal, setShowModal] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
  const [showUndoConfirm, setShowUndoConfirm] = useState(false);

  // =================================================================
  // ✈️ ESTADO PARA AÉREO (Un solo bulto global)
  // =================================================================
  const [finalWeight, setFinalWeight] = useState('');
  const [dims, setDims] = useState({ length: '', width: '', height: '' });
  const [finalValue, setFinalValue] = useState('');

  // =================================================================
  // 🔥 ESTADO PARA CARGOS ESPECIALES (HAZMAT Y EEI)
  // =================================================================
  const [specialCharges, setSpecialCharges] = useState({
      hazmatPrepFee: false,
      hazmatShippingLineFee: false,
      airHazmat: false,
      eei: false
  });

  const toggleCharge = (charge: keyof typeof specialCharges) => {
      setSpecialCharges(prev => ({ ...prev, [charge]: !prev[charge] }));
  };

  // Lógica Automática EEI: Si supera $2,500, se marca el Trámite EEI
  useEffect(() => {
      if (parseFloat(finalValue || '0') > 2500) {
          setSpecialCharges(prev => ({ ...prev, eei: true }));
      } else {
          setSpecialCharges(prev => ({ ...prev, eei: false }));
      }
  }, [finalValue]);

  // 🏢 TARIFAS DINÁMICAS DESDE BD
  const [hazmatRates, setHazmatRates] = useState({
    hazmat_prep_fee: 120.00,
    hazmat_shipping_line_fee: 180.00,
    air_hazmat_fee: 275.00,
    eei_fee: 40.00,
    container_eh: 20.00,
    container_e: 30.00,
    container_d: 60.00,
    container_jumbo_fiber: 50.00,
    container_caja_regular: 7.00,
  });

    const [dimFactor, setDimFactor] = useState<number>(0);
  useEffect(() => {
    fetch('/api/admin/dim-factor')
      .then(r => r.json())
      .then(d => { if (d?.dimFactor > 0) setDimFactor(Number(d.dimFactor)); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch('/api/admin/rates')
      .then(r => r.json())
      .then(data => {
        if (data.rates) {
          const getRate = (concept: string) => {
            const r = data.rates.find((r: any) => r.concept === concept && !r.countryCode);
            return r ? Number(r.value) : null;
          };
          setHazmatRates({
            hazmat_prep_fee: getRate('hazmat_prep_fee') ?? 120.00,
            hazmat_shipping_line_fee: getRate('hazmat_shipping_line_fee') ?? 180.00,
            air_hazmat_fee: getRate('air_hazmat_fee') ?? 275.00,
            eei_fee: getRate('eei_fee') ?? 40.00,
            container_eh: getRate('container_eh') ?? 20.00,
            container_e: getRate('container_e') ?? 30.00,
            container_d: getRate('container_d') ?? 60.00,
            container_jumbo_fiber: getRate('container_jumbo_fiber') ?? 50.00,
            container_caja_regular: getRate('container_caja_regular') ?? 7.00,
          });
        }
      })
      .catch(() => {});
  }, []);

  // 🚢 ESTADO PARA CONTAINER MARÍTIMO
  const [containerQuantities, setContainerQuantities] = useState<Record<string, number>>({
    EH: 0, E: 0, D: 0, JUMBO_FIBER: 0, REGULAR: 0
  });

  const updateContainerQty = (id: string, delta: number) => {
    setContainerQuantities(prev => ({
      ...prev,
      [id]: Math.max(0, (prev[id] || 0) + delta)
    }));
  };

  const CONTAINER_OPTIONS = [
    { id: 'EH', label: 'EH Container', price: hazmatRates.container_eh },
    { id: 'E', label: 'E Container', price: hazmatRates.container_e },
    { id: 'D', label: 'D Container', price: hazmatRates.container_d },
    { id: 'JUMBO_FIBER', label: 'Jumbo Fiber', price: hazmatRates.container_jumbo_fiber },
    { id: 'REGULAR', label: 'Caja Regular', price: hazmatRates.container_caja_regular },
  ];

  // =================================================================
  // 🚚🚢 ESTADO PARA LOCAL DELIVERY Y OCEAN (Múltiples Pallets Físicos)
  // =================================================================
  const [auraPieces, setAuraPieces] = useState([
    { weight: '', length: '', width: '', height: '' }
  ]);

  const isLocalDelivery = request.serviceType === 'LOCAL_DELIVERY';
  const isOcean = request.serviceType === 'OCEAN_CONSOLIDATION';
  const isPickup = request.serviceType === 'PICKUP' || request.gmcShipmentNumber?.startsWith('PICKUP');

  const isDynamicPalletMode = true;
  const isAir = !isLocalDelivery && !isOcean && !isPickup;

  const handleCashPayment = async () => {
    if (!confirm(`Mark ${request.gmcShipmentNumber} as paid with cash?`)) return;
    try {
        const res = await fetch(`/api/admin/consolidations/cash-payment`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shipmentId: request.id }),
        });
        if (res.ok) {
            alert('✅ Payment registered successfully.');
            window.location.reload();
        } else {
            const data = await res.json();
            alert(data.error || 'Error registering payment.');
        }
    } catch (error) {
        alert('Connection error.');
    }
  };

  // --- Funciones para manejar las filas de los Pallets ---
  const handleAddPiece = () => {
    setAuraPieces([...auraPieces, { weight: '', length: '', width: '', height: '' }]);
  };

  const handleRemovePiece = (index: number) => {
    const newPieces = auraPieces.filter((_, i) => i !== index);
    setAuraPieces(newPieces);
  };

  const handlePieceChange = (index: number, field: string, value: string) => {
    const newPieces = [...auraPieces];
    (newPieces[index] as any)[field] = value;
    setAuraPieces(newPieces);
  };

  // --- Procesamiento al Backend ---
  const handleProcess = async () => {
    setIsSaving(true);
    try {
        let payload: any = {
            consolidationId: request.id,
            isAura: isDynamicPalletMode,
            isOcean: isOcean,
            extraCharges: specialCharges,
            finalValue: parseFloat(finalValue) || 0
        };

        if (isDynamicPalletMode) {
            const isIncomplete = auraPieces.some(p => !p.weight || !p.length || !p.width || !p.height);
            if (isIncomplete) {
                setIsSaving(false);
                return alert("⚠️ Por favor completa el Peso y las 3 Medidas en todas las filas.");
            }
                        if (!(dimFactor > 0)) {
                setIsSaving(false);
                return alert("⚠️ No se pudo cargar el divisor volumétrico (dim_factor). Recarga la página o revisa Configuración.");
            }

            payload.containerQuantities = containerQuantities;
            payload.containerFee = CONTAINER_OPTIONS.reduce(
              (acc, c) => acc + (containerQuantities[c.id] || 0) * c.price, 0
            );
            payload.containerType = CONTAINER_OPTIONS
              .filter(c => (containerQuantities[c.id] || 0) > 0)
              .map(c => c.id)
              .join(',') || 'MIXED';

            payload.auraPieces = auraPieces.map(p => {
                const w = parseFloat(p.weight);
                const l = parseFloat(p.length);
                const wd = parseFloat(p.width);
                const h = parseFloat(p.height);
                const volWeight = (l * wd * h) / dimFactor;

                return {
                    weight: w,
                    realWeight: w,
                    length: l,
                    width: wd,
                    height: h,
                    billableWeight: Math.max(w, volWeight)
                };
            });

            payload.finalWeight = auraPieces.reduce((acc, p) => acc + parseFloat(p.weight), 0);

            if (isLocalDelivery) {
                payload.distanceMiles = request.user?.distanceMiles || 0;
            }

        } else {
            if (!finalWeight || !dims.length || !dims.width || !dims.height) {
                setIsSaving(false);
                return alert("⚠️ Please enter the Weight and 3 real dimensions of the cargo.");
            }
            payload.finalWeight = parseFloat(finalWeight);
            payload.finalDimensions = {
                length: parseFloat(dims.length),
                width: parseFloat(dims.width),
                height: parseFloat(dims.height)
            };
        }

        const res = await fetch('/api/admin/consolidate-confirm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await res.json();

        if (res.ok) {
            alert(`✅ Consolidation processed successfully. Client can now pay.`);
            setShowModal(false);
            router.refresh();
        } else {
            alert("Error: " + (data.message || "Unknown error"));
        }
    } catch (e) {
        console.error(e);
        alert("Connection error");
    } finally {
        setIsSaving(false);
    }
  };

  // 🔥 Paquetes para el scanner (mapeados desde request.packages)
  const scannerPackages = (request.packages || []).map((pkg: any) => ({
    id: pkg.id,
    gmcTrackingNumber: pkg.gmcTrackingNumber || '',
    carrierTrackingNumber: pkg.carrierTrackingNumber || null,
    description: pkg.description || null,
    weightLbs: pkg.weightLbs || null,
  }));

  const handleUndo = async () => {
    setIsUndoing(true);
    try {
      const res = await fetch('/api/admin/consolidations/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shipmentId: request.id }),
      });
      const data = await res.json();
      if (res.ok) {
        setShowModal(false);
        router.refresh();
      } else {
        alert(data.error || 'Error al deshacer');
      }
    } catch (e) {
      alert('Error de conexión');
    } finally {
      setIsUndoing(false);
      setShowUndoConfirm(false);
    }
  };

  return (
    <>
      {/* TARJETA PRINCIPAL */}
      <div className={`rounded-2xl shadow-sm border overflow-hidden hover:shadow-md transition-shadow cursor-pointer relative ${
          isLocalDelivery ? 'border-gray-800 bg-gray-50' : isOcean ? 'border-blue-200 bg-blue-50/20' : 'border-gray-200 bg-white'
      }`}>
        <div className={`px-6 py-4 border-b flex flex-wrap justify-between items-center gap-4 ${
            isLocalDelivery ? 'bg-black text-white border-gray-800' : isOcean ? 'bg-blue-50 border-blue-100' : 'bg-gray-50 border-gray-100'
        }`}>
            <div className="flex items-center gap-3">
                <div className={`h-10 w-10 rounded-full flex items-center justify-center font-bold ${
                    isLocalDelivery ? 'bg-gray-800 text-white' : isOcean ? 'bg-blue-600 text-white' : 'bg-blue-100 text-blue-600'
                }`}>
                    {request.user?.name?.[0] || 'C'}
                </div>
                <div>
                    <p className={`font-bold ${isLocalDelivery ? 'text-white' : 'text-gmc-gris-oscuro'}`}>{request.user?.name || 'Cliente'}</p>
                    <p className={`text-xs font-mono ${isLocalDelivery ? 'text-gray-400' : 'text-gray-500'}`}>STE: {request.user?.suiteNo}</p>
                </div>
            </div>

            {/* BADGES VISUALES DEL TIPO DE SERVICIO */}
            <div className={`flex flex-col items-end text-sm ${isLocalDelivery ? 'text-gray-300' : 'text-gray-600'}`}>
              {isLocalDelivery ? (
                <div className="flex items-center gap-1.5 font-bold text-white bg-gray-800 px-2 py-1 rounded text-xs">
                    <Truck size={14} /> LOCAL (AURA)
                </div>
              ) : isOcean ? (
                <div className="flex items-center gap-1.5 font-bold text-white bg-blue-600 px-2 py-1 rounded text-xs shadow-sm border border-blue-700">
                    <Ship size={14} /> {request.destinationCountryCode || 'DESTINATION'} (OCEAN)
                </div>
              ) : isPickup ? (
                <div className="flex items-center gap-1.5 font-bold text-green-700 bg-green-100 px-2 py-1 rounded text-xs border border-green-200">
                    <Package size={14} /> STORE PICKUP
                </div>
              ) : (
                <div className="flex items-center gap-1.5 font-bold text-indigo-700 bg-indigo-100 px-2 py-1 rounded text-xs border border-indigo-200">
                    <Plane size={14} /> {request.destinationCountryCode || 'DESTINATION'} (AIR)
                </div>
              )}
              <div className="flex items-center gap-1 mt-1 text-xs">
                  <Calendar size={12} />
                  <span>{new Date(request.createdAt).toLocaleDateString()}</span>
              </div>
            </div>
        </div>

        <div className="p-6">
            <h4 className="text-sm font-bold text-gray-400 uppercase mb-3 flex items-center gap-2">
                <Package size={14} /> {request.packages?.length || 0} Boxes to {isLocalDelivery ? 'Build (Pallet)' : isOcean ? 'Group in Pallets' : 'Group'}:
            </h4>

            <div className="space-y-2 mb-6 max-h-40 overflow-y-auto pr-2 custom-scrollbar">
                {request.packages?.map((pkg: any) => (
                    <div key={pkg.id} className={`flex justify-between items-center p-3 rounded-lg border ${
                        isLocalDelivery ? 'bg-white border-gray-200' : 'bg-gray-50 border-gray-100'
                    }`}>
                        <div>
                            <p className="font-bold text-gmc-gris-oscuro text-sm">{pkg.description || 'No description'}</p>
                            <p className="text-xs text-gray-500 font-mono">{pkg.gmcTrackingNumber}</p>
                        </div>
                        <div className="text-right">
                            <p className="text-sm font-bold">{pkg.weightLbs} Lbs</p>
                            <p className="text-xs text-gray-400">{pkg.lengthIn}x{pkg.widthIn}x{pkg.heightIn} in</p>
                        </div>
                    </div>
                ))}
            </div>

            {/* 🔥 BOTONES DE ACCIÓN */}
            <div className={`flex flex-wrap items-center justify-between gap-2 pt-4 border-t ${isLocalDelivery ? 'border-gray-200' : 'border-gray-100'}`}>

              {/* Scanner Bluetooth — siempre visible (no aplica a PICKUP de una caja) */}
              {!isPickup && (
                <ConsolidationScanner
                  consolidationId={request.id}
                  gmcShipmentNumber={request.gmcShipmentNumber}
                  packages={scannerPackages}
                />
              )}

              {/* Botón Measure / Process / Cash */}
              {isPickup ? (
                <button
                    onClick={handleCashPayment}
                    className="ml-auto px-6 py-2.5 rounded-xl font-bold text-sm transition-colors flex items-center gap-2 bg-green-600 text-white hover:bg-green-700"
                >
                    <DollarSign size={16} /> Mark as Paid (Cash)
                </button>
              ) : (
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        setShowModal(true);
                    }}
                    className={`ml-auto px-6 py-2.5 rounded-xl font-bold text-sm transition-colors flex items-center gap-2 ${
                        isLocalDelivery
                            ? 'bg-black text-white hover:bg-gray-800'
                            : isOcean
                            ? 'bg-blue-600 text-white hover:bg-blue-700'
                            : 'bg-indigo-600 text-white hover:bg-indigo-700'
                    }`}
                >
                    {isLocalDelivery ? 'Measure Aura Pallets' : isOcean ? 'Measure Ocean Pallets' : 'Process Air'} <ArrowRight size={16} />
                </button>
              )}
            </div>
        </div>
      </div>

      {/* --- MODAL DE PROCESAMIENTO --- */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in">
            <div className={`rounded-xl shadow-2xl max-w-md w-full p-6 max-h-[95vh] overflow-y-auto custom-scrollbar animate-in zoom-in-95 ${isLocalDelivery ? 'bg-gray-50' : 'bg-white'}`}>
                <div className="flex justify-between items-center mb-4">
                    <h3 className={`text-lg font-bold flex items-center gap-2 ${
                        isLocalDelivery ? 'text-black' : isOcean ? 'text-blue-900' : 'text-indigo-900'
                    }`}>
                        {isAir ? <><Box size={20}/> Box Data</> : isDynamicPalletMode ? <><Box size={20}/> Pallet Data</> : 'Final Data'}
                    </h3>
                    <button onClick={() => setShowModal(false)}><X size={20} className="text-gray-400 hover:text-red-500"/></button>
                </div>

                <div className={`p-4 rounded-lg mb-4 text-xs border ${
                    isLocalDelivery
                        ? 'bg-white border-gray-200 text-gray-800'
                        : isOcean
                        ? 'bg-blue-50 border-blue-100 text-blue-800'
                        : 'bg-indigo-50 border-indigo-100 text-indigo-800'
                }`}>
                   <p>
                  {isDynamicPalletMode ? <Truck size={14} className="inline mr-1"/> : '📦 '}
                   You are preparing <strong>{request.packages?.length} packages</strong> for {
                   isLocalDelivery ? 'AURA LOGISTICS' : isOcean ? 'OCEAN SHIPMENT' : 'INTERNATIONAL SHIPMENT (AIR)'
                   }. Build pallets in warehouse and enter measurements for each one.
                 </p>
                </div>

                {/* 💰 CAMPO DE VALOR DECLARADO TOTAL (SIEMPRE VISIBLE) */}
                <div className="mb-4">
                    <label className="block text-xs font-bold text-blue-600 uppercase mb-1 flex items-center gap-1">
                        <DollarSign size={12}/> Total Declared Value ($)
                    </label>
                    <input
                        type="number"
                        value={finalValue}
                        onChange={(e) => setFinalValue(e.target.value)}
                        placeholder="0.00"
                        className="w-full border border-blue-200 bg-blue-50/30 rounded-lg p-3 font-bold text-blue-800 focus:ring-2 focus:ring-blue-500 outline-none placeholder-blue-300"
                    />
                </div>

                {/* ============================================================== */}
                {/* 🚚🚢 INTERFAZ DINÁMICA (MÚLTIPLES PALLETS) PARA LOCAL Y OCEAN  */}
                {/* ============================================================== */}
                {isDynamicPalletMode ? (
                    <div className="max-h-64 overflow-y-auto pr-1 mb-4 space-y-3 custom-scrollbar">
                        {auraPieces.map((piece, index) => (
                            <div key={index} className={`p-3 rounded-xl border relative shadow-sm ${isOcean ? 'bg-blue-50/10 border-blue-200' : 'bg-white border-gray-300'}`}>
                                <div className="flex justify-between items-center mb-3">
                                    <span className={`text-xs font-bold uppercase px-2 py-1 rounded ${isOcean ? 'text-blue-800 bg-blue-100' : 'text-gray-800 bg-gray-100'}`}>
                                        {isAir ? 'Box' : 'Pallet / Bundle'} {index + 1}
                                    </span>
                                    {index > 0 && (
                                        <button onClick={() => handleRemovePiece(index)} className="text-red-400 hover:text-red-600 transition-colors">
                                            <Trash2 size={16}/>
                                        </button>
                                    )}
                                </div>
                                <div className="grid grid-cols-4 gap-2">
                                    <div>
                                        <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">Lbs</label>
                                        <input type="number" placeholder="0" className={`w-full border p-2 rounded-lg text-center font-mono text-sm outline-none ${isOcean ? 'border-blue-200 focus:ring-2 focus:ring-blue-500' : 'border-gray-300 focus:ring-2 focus:ring-black'}`}
                                            value={piece.weight} onChange={(e) => handlePieceChange(index, 'weight', e.target.value)} />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-bold text-gray-400 uppercase mb-1 flex items-center gap-1"><Ruler size={10}/> L</label>
                                        <input type="number" placeholder="In" className={`w-full border p-2 rounded-lg text-center font-mono text-sm outline-none ${isOcean ? 'border-blue-200 focus:ring-2 focus:ring-blue-500' : 'border-gray-200 focus:ring-2 focus:ring-black'}`}
                                            value={piece.length} onChange={(e) => handlePieceChange(index, 'length', e.target.value)} />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-bold text-gray-400 uppercase mb-1">W</label>
                                        <input type="number" placeholder="In" className={`w-full border p-2 rounded-lg text-center font-mono text-sm outline-none ${isOcean ? 'border-blue-200 focus:ring-2 focus:ring-blue-500' : 'border-gray-200 focus:ring-2 focus:ring-black'}`}
                                            value={piece.width} onChange={(e) => handlePieceChange(index, 'width', e.target.value)} />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-bold text-gray-400 uppercase mb-1">H</label>
                                        <input type="number" placeholder="In" className={`w-full border p-2 rounded-lg text-center font-mono text-sm outline-none ${isOcean ? 'border-blue-200 focus:ring-2 focus:ring-blue-500' : 'border-gray-200 focus:ring-2 focus:ring-black'}`}
                                            value={piece.height} onChange={(e) => handlePieceChange(index, 'height', e.target.value)} />
                                    </div>
                                </div>
                            </div>
                        ))}

                        <button
                            onClick={handleAddPiece}
                            className={`w-full py-3 border-2 border-dashed rounded-xl transition-colors flex justify-center items-center gap-2 text-xs font-bold uppercase ${
                                isOcean
                                ? 'border-blue-300 text-blue-600 hover:border-blue-600 hover:bg-blue-50'
                                : 'border-gray-300 text-gray-500 hover:border-black hover:text-black'
                            }`}
                        >
                            <Plus size={16} /> {isAir ? 'Add Additional Box' : 'Add Additional Pallet / Bundle'}
                        </button>
                    </div>
                ) : (
                    /* ============================================================== */
                    /* ✈️ INTERFAZ ESTÁTICA ORIGINAL (SÓLO AÉREO)                      */
                    /* ============================================================== */
                    <>
                        <div className="mb-4">
                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Final Weight (Lbs)</label>
                            <input
                                type="number"
                                value={finalWeight}
                                onChange={(e) => setFinalWeight(e.target.value)}
                                placeholder="Ej: 50.5"
                                className="w-full border border-gray-300 rounded-lg p-3 font-mono text-lg outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                        </div>
                        <div className="grid grid-cols-3 gap-2 mb-4">
                            <div>
                                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-1 flex items-center gap-1"><Ruler size={10}/> Length</label>
                                <input type="number" placeholder="In" className="w-full border p-2 rounded-lg text-center font-mono"
                                    value={dims.length} onChange={(e) => setDims({...dims, length: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-1">Width</label>
                                <input type="number" placeholder="In" className="w-full border p-2 rounded-lg text-center font-mono"
                                    value={dims.width} onChange={(e) => setDims({...dims, width: e.target.value})} />
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-1">Height</label>
                                <input type="number" placeholder="In" className="w-full border p-2 rounded-lg text-center font-mono"
                                    value={dims.height} onChange={(e) => setDims({...dims, height: e.target.value})} />
                            </div>
                        </div>
                    </>
                )}

                {/* ============================================================== */}
                {/* 🔥 PANEL: CARGOS ESPECIALES Y HAZMAT 🔥                        */}
                {/* ============================================================== */}
                <div className="bg-orange-50/50 p-3 rounded-xl border border-orange-200 mb-4 overflow-hidden shadow-sm">
                    <div className="flex items-center gap-2 mb-3">
                        <AlertTriangle size={16} className="text-orange-500" />
                        <label className="text-xs font-bold text-orange-800 uppercase tracking-wider">
                            Special Charges & Hazmat
                        </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer transition-all ${specialCharges.hazmatPrepFee ? 'bg-orange-100 border-orange-400' : 'bg-white border-orange-100 hover:bg-orange-50'}`}>
                            <input type="checkbox" checked={specialCharges.hazmatPrepFee} onChange={() => toggleCharge('hazmatPrepFee')} className="w-4 h-4 text-orange-600 rounded shrink-0" />
                            <div className="min-w-0 flex-1">
                                <p className="text-[10px] font-bold text-gray-800 uppercase leading-tight truncate">HAZMAT PREP FEE</p>
                                <p className="text-[10px] text-orange-600 font-bold mt-0.5">+${hazmatRates.hazmat_prep_fee.toFixed(2)}</p>
                            </div>
                        </label>

                        <label className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer transition-all ${specialCharges.hazmatShippingLineFee ? 'bg-orange-100 border-orange-400' : 'bg-white border-orange-100 hover:bg-orange-50'}`}>
                            <input type="checkbox" checked={specialCharges.hazmatShippingLineFee} onChange={() => toggleCharge('hazmatShippingLineFee')} className="w-4 h-4 text-orange-600 rounded shrink-0" />
                            <div className="min-w-0 flex-1">
                                <p className="text-[10px] font-bold text-gray-800 uppercase leading-tight truncate">SHIPPING LINE FEE</p>
                                <p className="text-[10px] text-orange-600 font-bold mt-0.5">+${hazmatRates.hazmat_shipping_line_fee.toFixed(2)}</p>
                            </div>
                        </label>

                        <label className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer transition-all sm:col-span-2 ${specialCharges.airHazmat ? 'bg-orange-100 border-orange-400' : 'bg-white border-orange-100 hover:bg-orange-50'}`}>
                            <input type="checkbox" checked={specialCharges.airHazmat} onChange={() => toggleCharge('airHazmat')} className="w-4 h-4 text-orange-600 rounded shrink-0" />
                            <div>
                                <p className="text-[10px] font-bold text-gray-800 uppercase leading-tight">AIR HAZMAT COMPLIANCE</p>
                                <p className="text-[10px] text-orange-600 font-bold mt-0.5">+${hazmatRates.air_hazmat_fee.toFixed(2)}</p>
                            </div>
                        </label>

                        <label className={`flex items-center gap-2 p-2.5 rounded-lg border cursor-pointer transition-all sm:col-span-2 ${specialCharges.eei ? 'bg-blue-100 border-blue-400' : 'bg-white border-blue-100 hover:bg-blue-50'}`}>
                            <input type="checkbox" checked={specialCharges.eei} onChange={() => toggleCharge('eei')} className="w-4 h-4 text-blue-600 rounded shrink-0" />
                            <div className="flex-1">
                                <div className="flex items-center justify-between">
                                    <p className="text-[10px] font-bold text-gray-800 uppercase leading-tight">EEI Filing (Customs)</p>
                                    {specialCharges.eei && parseFloat(finalValue || '0') > 2500 && (
                                        <span className="text-[8px] bg-blue-500 text-white px-1.5 py-0.5 rounded uppercase font-bold tracking-wider">Auto</span>
                                    )}
                                </div>
                                <p className="text-[10px] text-blue-600 font-bold mt-0.5">+$40.00</p>
                            </div>
                        </label>
                    </div>
                </div>

                {/* 📦 CONTAINER - Air y Ocean */}
                {(isOcean || isAir || isLocalDelivery) && (
                  <div className="bg-blue-50/50 p-3 rounded-xl border border-blue-200 mb-4 shadow-sm">
                    <div className="flex items-center gap-2 mb-3">
                      <Ship size={16} className="text-blue-600" />
                      <label className="text-xs font-bold text-blue-800 uppercase tracking-wider">
                        Maritime Container (Optional)
                      </label>
                    </div>
                    <div className="space-y-2">
                      {CONTAINER_OPTIONS.map((c) => {
                        const qty = containerQuantities[c.id] || 0;
                        return (
                          <div key={c.id} className="flex items-center justify-between bg-white border border-blue-100 rounded-lg px-3 py-2">
                            <div>
                              <p className="text-[11px] font-bold text-gray-800 uppercase">{c.label}</p>
                              <p className="text-[10px] text-blue-600 font-bold">+${c.price}.00 c/u</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => updateContainerQty(c.id, -1)}
                                className="w-7 h-7 rounded-full border border-gray-300 flex items-center justify-center text-gray-600 hover:bg-red-50 hover:border-red-300 font-bold text-sm"
                              >−</button>
                              <span className="w-6 text-center font-bold text-sm">{qty}</span>
                              <button
                                type="button"
                                onClick={() => updateContainerQty(c.id, 1)}
                                className="w-7 h-7 rounded-full border border-blue-300 flex items-center justify-center text-blue-600 hover:bg-blue-100 font-bold text-sm"
                              >+</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {Object.values(containerQuantities).some(q => q > 0) && (
                      <div className="mt-3 pt-2 border-t border-blue-200 flex justify-between items-center">
                        <span className="text-xs font-bold text-blue-800 uppercase">Container Total</span>
                        <span className="text-sm font-bold text-blue-700">
                          +${CONTAINER_OPTIONS.reduce((acc, c) => acc + (containerQuantities[c.id] || 0) * c.price, 0).toFixed(2)}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {showUndoConfirm ? (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex gap-2 mt-2">
                    <button onClick={handleUndo} disabled={isUndoing} className="flex-1 bg-red-600 text-white py-2 rounded-lg font-bold text-sm hover:bg-red-700 disabled:opacity-50">
                      {isUndoing ? 'Deshaciendo...' : 'Sí, cancelar envío'}
                    </button>
                    <button onClick={() => setShowUndoConfirm(false)} className="flex-1 bg-gray-100 text-gray-700 py-2 rounded-lg font-bold text-sm">
                      No, volver
                    </button>
                  </div>
                ) : (
                  <button onClick={() => setShowUndoConfirm(true)} className="w-full border border-red-200 text-red-600 py-2 rounded-xl font-bold text-sm hover:bg-red-50 transition mt-2">
                    ↩️ Cancelar Envío
                  </button>
                )}

                <button
                  onClick={handleProcess}
                  disabled={isSaving}
                  className={`w-full text-white font-bold py-3.5 rounded-xl flex items-center justify-center gap-2 transition-all mt-2 shadow-md ${
                    isLocalDelivery
                      ? 'bg-black hover:bg-gray-800'
                      : isOcean
                      ? 'bg-blue-600 hover:bg-blue-700'
                      : 'bg-indigo-600 hover:bg-indigo-700'
                  }`}
                >
                  {isSaving ? <Loader2 className="animate-spin"/> : (isDynamicPalletMode ? <Truck size={18}/> : <Plane size={18}/>)}
                  Save and Enable Payment
                </button>
            </div>
        </div>
      )}
    </>
  );
}