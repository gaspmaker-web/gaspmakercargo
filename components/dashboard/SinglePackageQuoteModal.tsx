'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { X, Plane, Ship, Truck, Loader2, ArrowLeft } from 'lucide-react';
import ShippingAddressPicker from './ShippingAddressPicker';

// Stripe solo se carga al llegar al paso de pago
const SinglePackagePayment = dynamic(() => import('./SinglePackagePayment'), { ssr: false });

interface QuoteRate {
  id: string;
  carrier: string;
  service: string;
  days: string;
  shipmentId: string | null;
  freight: number;
  handling: number;
  insurance: number;
  specialTotal: number;
  subtotal: number;
  totalCard: number;
  processingFee: number;
  totalZelle: number;
}

interface Props {
  packageId: string;
  serviceType: 'AERIAL' | 'OCEAN';
  weightLbs: number;
  volumeFt3: number;
  onClose: () => void;
}

const money = (n: number) => `$${Number(n || 0).toFixed(2)}`;

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between text-xs ${bold ? 'font-bold text-gray-900' : 'text-gray-600'}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

export default function SinglePackageQuoteModal({ packageId, serviceType, weightLbs, volumeFt3, onClose }: Props) {
  const t = useTranslations('Dashboard');
  const [step, setStep] = useState<'summary' | 'rates' | 'pay'>('summary');
  const [addressId, setAddressId] = useState<string | null>(null);
  const [isLocal, setIsLocal] = useState(false);
  const [rates, setRates] = useState<QuoteRate[]>([]);
  const [selectedRateId, setSelectedRateId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payBusy, setPayBusy] = useState(false);

  const isOcean = serviceType === 'OCEAN';
  const selectedRate = rates.find((r) => r.id === selectedRateId) || null;

  const fetchRates = async () => {
    if (!addressId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/shipments/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packageId, serviceType, shippingAddressId: addressId }),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const key = `sqErr_${data?.code}`;
        setError(data?.code && t.has(key as any) ? t(key as any) : data?.message || t('sqErrGeneric'));
        return;
      }
      setIsLocal(data?.deliveryMode === 'LOCAL');
      setRates(Array.isArray(data?.rates) ? data.rates : []);
      setSelectedRateId(null);
      setStep('rates');
    } catch {
      setError(t('sqErrGeneric'));
    } finally {
      setLoading(false);
    }
  };

  // Mientras se cobra no se deja cerrar; en el resto de los pasos no hay nada que limpiar
  const handleClose = () => {
    if (payBusy) return;
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
        <div className="bg-gray-50 p-4 border-b border-gray-100 flex justify-between items-center">
          <h3 className="font-bold text-gray-800 flex items-center gap-2">
            {isLocal ? (
              <Truck className="text-black" size={20} />
            ) : isOcean ? (
              <Ship className="text-blue-600" size={20} />
            ) : (
              <Plane className="text-gmc-dorado-principal" size={20} />
            )}
            {isLocal ? t('sqTitleLocal') : isOcean ? t('sqTitleOcean') : t('sqTitleAir')}
          </h3>
          <button type="button" onClick={handleClose} className="text-gray-400 hover:text-red-500" aria-label={t('cancel')}>
            <X size={24} />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-bold text-gray-700">{t('sqPackages', { count: 1 })}</span>
            <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-bold text-gray-700">{Number(weightLbs || 0).toFixed(1)} lbs</span>
            {volumeFt3 > 0 && (
              <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-bold text-gray-700">{Number(volumeFt3).toFixed(2)} ft³</span>
            )}
          </div>

          {step === 'summary' && (
            <>
              <ShippingAddressPicker
                selectedId={addressId}
                onSelect={(id, address) => {
                  setAddressId(id);
                  setIsLocal(!!address?.isLocal);
                }}
              />
              {error && <p className="rounded-lg bg-red-50 border border-red-100 p-3 text-xs text-red-700">{error}</p>}
            </>
          )}

          {step === 'rates' && (
            <div className="space-y-3">
              <p className="text-sm font-bold text-gray-800">{t('sqChooseCarrier')}</p>
              {rates.length === 0 && <p className="text-xs text-gray-500">{t('sqNoRates')}</p>}
              {rates.map((r) => {
                const isSel = r.id === selectedRateId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRateId(r.id)}
                    className={`w-full text-left rounded-xl border p-3 transition-colors ${
                      isSel ? 'border-orange-500 bg-orange-50' : 'border-gray-200 bg-white hover:border-gray-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-gray-800 truncate">{r.carrier}</p>
                        <p className="text-xs text-gray-500">{r.service}</p>
                        <p className="text-xs text-gray-400">{r.days}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-base font-bold text-gray-900">{money(r.totalCard)}</p>
                        <p className="text-[10px] text-gray-400">{t('sqTotalCard')}</p>
                      </div>
                    </div>
                    {isSel && (
                      <div className="mt-3 pt-3 border-t border-orange-100 space-y-1">
                        <Row label={t('freightLabel')} value={money(r.freight)} />
                        {r.handling > 0 && <Row label={t('sqHandling')} value={money(r.handling)} />}
                        {r.insurance > 0 && <Row label={t('sqInsurance')} value={money(r.insurance)} />}
                        {r.specialTotal > 0 && <Row label={t('sqSpecial')} value={money(r.specialTotal)} />}
                        <Row label={t('processingFeeLabel')} value={money(r.processingFee)} />
                        <Row label={t('sqTotalCard')} value={money(r.totalCard)} bold />
                        <Row label={t('sqTotalZelle')} value={money(r.totalZelle)} bold />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {step === 'pay' && selectedRate && addressId && (
            <SinglePackagePayment
              packageId={packageId}
              serviceType={serviceType}
              shippingAddressId={addressId}
              carrier={selectedRate.carrier}
              service={selectedRate.service}
              onBack={() => setStep('rates')}
              onFinished={onClose}
              onBusyChange={setPayBusy}
            />
          )}
        </div>

        {step !== 'pay' && (
          <div className="p-4 bg-gray-50 border-t border-gray-100 flex justify-between gap-3">
            {step === 'rates' ? (
              <button
                type="button"
                onClick={() => setStep('summary')}
                className="px-4 py-2 text-gray-600 font-bold text-sm hover:bg-gray-100 rounded-lg flex items-center gap-2"
              >
                <ArrowLeft size={16} /> {t('sqBack')}
              </button>
            ) : (
              <button type="button" onClick={handleClose} className="px-4 py-2 text-gray-600 font-bold text-sm hover:bg-gray-100 rounded-lg">
                {t('cancel')}
              </button>
            )}
            {step === 'summary' && (
              <button
                type="button"
                onClick={fetchRates}
                disabled={!addressId || loading}
                className="bg-amber-500 text-white hover:bg-amber-600 px-6 py-2 rounded-lg font-bold text-sm shadow-md flex items-center gap-2 disabled:opacity-60"
              >
                {loading && <Loader2 className="animate-spin" size={16} />}
                {loading ? t('sqLoadingRates') : t('sqViewRates')}
              </button>
            )}
            {step === 'rates' && (
              <button
                type="button"
                onClick={() => setStep('pay')}
                disabled={!selectedRate}
                className="bg-amber-500 text-white hover:bg-amber-600 px-6 py-2 rounded-lg font-bold text-sm shadow-md disabled:opacity-60"
              >
                {t('sqContinuePay')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
