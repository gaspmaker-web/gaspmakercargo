'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { ArrowLeft, CheckCircle, Loader2 } from 'lucide-react';

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!);

interface Summary {
  deliveryMode: 'LOCAL' | 'INTERNATIONAL';
  carrier: string;
  service: string;
  freight: number;
  handling: number;
  insurance: number;
  specialTotal: number;
  subtotal: number;
  processingFee: number;
  totalCard: number;
  totalZelle: number;
  zellePhone: string | null;
  suiteNo: string | null;
  walletBalance: number;
  customerSessionClientSecret: string | null;
}

interface Preview {
  promoDiscount: number;
  walletUsed: number;
  feeAmount: number;
  finalAmount: number;
}

interface Props {
  packageId: string;
  serviceType: 'AERIAL' | 'OCEAN';
  shippingAddressId: string;
  carrier: string;
  service: string;
  onBack: () => void;
  onFinished: () => void;
  onBusyChange: (busy: boolean) => void;
}

const money = (n: number) => `$${Number(n || 0).toFixed(2)}`;

async function post(url: string, body: any) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data: any = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between text-xs ${bold ? 'font-bold text-gray-900 text-sm pt-1 border-t border-gray-200' : 'text-gray-600'}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function CardForm({ label, payingLabel, disabled, onSubmit }: {
  label: string;
  payingLabel: string;
  disabled: boolean;
  onSubmit: (stripe: any, elements: any) => Promise<void>;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-3">
      <PaymentElement />
      <button
        type="button"
        disabled={!stripe || !elements || busy || disabled}
        onClick={async () => {
          if (!stripe || !elements || busy) return;
          setBusy(true);
          try { await onSubmit(stripe, elements); } finally { setBusy(false); }
        }}
        className="w-full bg-gray-900 text-white py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
      >
        {busy && <Loader2 className="animate-spin" size={16} />}
        {busy ? payingLabel : label}
      </button>
    </div>
  );
}

export default function SinglePackagePayment({ packageId, serviceType, shippingAddressId, carrier, service, onBack, onFinished, onBusyChange }: Props) {
  const t = useTranslations('Dashboard');
  const tPb = useTranslations('PendingBills');
  const router = useRouter();

  const [sum, setSum] = useState<Summary | null>(null);
  const [cardPv, setCardPv] = useState<Preview | null>(null);
  const [zellePv, setZellePv] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'card' | 'zelle'>('card');
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState('');
  const [promoMsg, setPromoMsg] = useState<string | null>(null);
  const [useWallet, setUseWallet] = useState(false);
  const [calc, setCalc] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<'card' | 'zelle' | null>(null);
  const [paidUnconfirmed, setPaidUnconfirmed] = useState(false);
  const startedRef = useRef(false);

  useEffect(() => { onBusyChange(busy); }, [busy, onBusyChange]);

  const errMsg = useCallback((data: any) => {
    const key = `sqErr_${data?.code}`;
    return data?.code && t.has(key as any) ? t(key as any) : data?.message || t('sqErrGeneric');
  }, [t]);

  const loadPreview = useCallback(async (s: Summary, promo: string, wallet: boolean) => {
    const common = { scope: 'SHIPPING', promoCode: promo || undefined, useWallet: wallet };
    const [c, z] = await Promise.all([
      post('/api/payments/preview-discounts', { ...common, subtotal: s.totalCard, feeIncluded: true }),
      post('/api/payments/preview-discounts', { ...common, subtotal: s.totalZelle, feeIncluded: false }),
    ]);
    return { c, z };
  }, []);

  // Solo lee: no crea nada en la base
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    (async () => {
      const r = await post('/api/shipments/payment-summary', { packageId, serviceType, shippingAddressId, carrier, service });
      if (!r.ok) { setError(errMsg(r.data)); return; }
      const s = r.data as Summary;
      const pv = await loadPreview(s, '', false);
      if (!pv.c.ok || !pv.z.ok) {
        setError(pv.c.data?.message || pv.z.data?.message || t('sqErrGeneric'));
        return;
      }
      setCardPv(pv.c.data);
      setZellePv(pv.z.data);
      setSum(s);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recalcula en el servidor. Devuelve un mensaje de error o null.
  const recompute = async (promo: string, wallet: boolean): Promise<string | null> => {
    if (!sum) return t('sqErrGeneric');
    const pv = await loadPreview(sum, promo, wallet);
    if (!pv.c.ok || !pv.z.ok) return pv.c.data?.message || pv.z.data?.message || t('sqErrGeneric');
    setCardPv(pv.c.data);
    setZellePv(pv.z.data);
    return null;
  };

  const onApply = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code || calc) return;
    setCalc(true);
    setPromoMsg(null);
    const err = await recompute(code, useWallet);
    if (err) setPromoMsg(err); else setAppliedPromo(code);
    setCalc(false);
  };

  const onRemovePromo = async () => {
    if (calc) return;
    setCalc(true);
    setPromoMsg(null);
    const err = await recompute('', useWallet);
    if (err) { setPromoMsg(err); } else { setAppliedPromo(''); setPromoInput(''); }
    setCalc(false);
  };

  const onToggleWallet = async () => {
    if (calc) return;
    const next = !useWallet;
    setCalc(true);
    setError(null);
    const err = await recompute(appliedPromo, next);
    if (err) setError(err); else setUseWallet(next);
    setCalc(false);
  };

  const payload = () => ({
    packageId, serviceType, shippingAddressId, carrier, service,
    promoCode: appliedPromo || undefined,
    useWallet,
  });

  const payCard = async (stripe: any, elements: any) => {
    if (!sum || !cardPv) return;
    setError(null);
    setBusy(true);
    try {
      const sub = await elements.submit();
      if (sub.error) { setError(sub.error.message || t('sqPayErrGeneric')); return; }

      const co = await post('/api/shipments/pay-single', payload());
      if (!co.ok || !co.data?.clientSecret) { setError(errMsg(co.data)); return; }

      const result = await stripe.confirmPayment({
        elements,
        clientSecret: co.data.clientSecret,
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });
      if (result.error) { setError(result.error.message || t('sqPayErrGeneric')); return; }
      if (result.paymentIntent?.status !== 'succeeded') { setError(t('sqPayErrGeneric')); return; }

      // El dinero ya se cobró. Si la confirmación falla, el webhook crea el envío igual.
      const cf = await post('/api/shipments/confirm-single', { paymentIntentId: result.paymentIntent.id });
      if (!cf.ok) setPaidUnconfirmed(true);
      setDone('card');
      router.refresh();
    } catch {
      setError(t('sqPayErrGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const sendZelle = async () => {
    if (!sum || !zellePv || busy) return;
    setError(null);
    setBusy(true);
    try {
      const r = await post('/api/shipments/zelle-single', { ...payload(), expectedAmount: zellePv.finalAmount });
      if (!r.ok) {
        if (r.data?.code === 'ZELLE_FAILED') {
          setError(r.status === 409 ? tPb('zelleAmountChanged') : tPb('zelleError'));
          if (r.status === 409) await recompute(appliedPromo, useWallet);
        } else {
          setError(errMsg(r.data));
        }
        return;
      }
      setDone('zelle');
      router.refresh();
    } catch {
      setError(tPb('zelleError'));
    } finally {
      setBusy(false);
    }
  };

  // ---------- Pantallas ----------
  if (done) {
    const isZelle = done === 'zelle';
    return (
      <div className="space-y-4 text-center py-4">
        <CheckCircle className={`mx-auto ${isZelle ? 'text-purple-600' : 'text-green-600'}`} size={48} />
        <p className="text-lg font-bold text-gray-900">{isZelle ? t('sqZelleDoneTitle') : t('sqPaidTitle')}</p>
        <p className="text-sm text-gray-600">{isZelle ? t('sqZelleDoneDesc') : t('sqPaidDesc')}</p>
        {paidUnconfirmed && <p className="rounded-lg bg-yellow-50 border border-yellow-200 p-3 text-xs text-yellow-800">{t('sqPaidConfirmError')}</p>}
        <button type="button" onClick={onFinished} className="w-full bg-gray-900 text-white py-3 rounded-xl font-bold text-sm">{t('sqClose')}</button>
      </div>
    );
  }

  if (!sum || !cardPv || !zellePv) {
    return (
      <div className="space-y-4">
        {error ? (
          <p className="rounded-lg bg-red-50 border border-red-100 p-3 text-xs text-red-700">{error}</p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="animate-spin" size={16} /> {t('sqPreparing')}</p>
        )}
        <button type="button" onClick={onBack} className="px-4 py-2 text-gray-600 font-bold text-sm hover:bg-gray-100 rounded-lg flex items-center gap-2">
          <ArrowLeft size={16} /> {t('sqBack')}
        </button>
      </div>
    );
  }

  const pv = tab === 'zelle' ? zellePv : cardPv;
  const showZelle = !!sum.zellePhone;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-gray-200 p-3 space-y-1">
        <p className="text-sm font-bold text-gray-800">{sum.carrier}</p>
        <p className="text-xs text-gray-500 mb-2">{sum.service}</p>
        <Row label={t('freightLabel')} value={money(sum.freight)} />
        {sum.handling > 0 && <Row label={t('sqHandling')} value={money(sum.handling)} />}
        {sum.insurance > 0 && <Row label={t('sqInsurance')} value={money(sum.insurance)} />}
        {sum.specialTotal > 0 && <Row label={t('sqSpecial')} value={money(sum.specialTotal)} />}
        {pv.promoDiscount > 0 && <Row label={t('sqPromoLine')} value={`-${money(pv.promoDiscount)}`} />}
        {pv.walletUsed > 0 && <Row label={t('sqWalletLine')} value={`-${money(pv.walletUsed)}`} />}
        {tab === 'card' && pv.feeAmount > 0 && <Row label={t('processingFeeLabel')} value={money(pv.feeAmount)} />}
        <Row label={t('sqTotalToPay')} value={money(pv.finalAmount)} bold />
      </div>

      <div className="space-y-2">
        {appliedPromo ? (
          <div className="flex items-center justify-between rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-xs text-green-800">
            <span className="flex items-center gap-1 font-bold"><CheckCircle size={14} /> {t('sqPromoApplied', { amount: money(cardPv.promoDiscount) })}</span>
            <button type="button" onClick={onRemovePromo} disabled={calc || busy} className="font-bold underline">{t('sqPromoRemove')}</button>
          </div>
        ) : (
          <div className="flex gap-2">
            <input
              type="text"
              value={promoInput}
              onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
              placeholder={t('sqPromoPlaceholder')}
              className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-amber-500"
            />
            <button type="button" onClick={onApply} disabled={calc || busy || !promoInput.trim()} className="px-4 py-2 rounded-lg bg-gray-900 text-white text-sm font-bold disabled:opacity-60">
              {t('sqApply')}
            </button>
          </div>
        )}
        {promoMsg && <p className="text-xs text-red-600">{promoMsg}</p>}

        {sum.walletBalance > 0 && (
          <label className="flex items-center justify-between rounded-lg border border-yellow-200 bg-yellow-50 px-3 py-2 cursor-pointer">
            <span>
              <span className="block text-xs font-bold text-yellow-800">{t('sqUseWallet')}</span>
              <span className="block text-[11px] text-yellow-700">{t('sqWalletAvailable', { amount: money(sum.walletBalance) })}</span>
            </span>
            <input type="checkbox" checked={useWallet} onChange={onToggleWallet} disabled={calc || busy} className="h-4 w-4" />
          </label>
        )}
      </div>

      {showZelle && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('card')}
            className={`flex-1 py-2 rounded-lg text-sm font-bold border ${tab === 'card' ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 text-gray-600'}`}
          >
            {t('sqTabCard')}
          </button>
          <button
            type="button"
            onClick={() => setTab('zelle')}
            className={`flex-1 py-2 rounded-lg text-sm font-bold border ${tab === 'zelle' ? 'border-[#6D1ED4] bg-[#6D1ED4] text-white' : 'border-gray-200 text-gray-600'}`}
          >
            {tPb('zelleBtn')}
          </button>
        </div>
      )}

      {error && <p className="rounded-lg bg-red-50 border border-red-100 p-3 text-xs text-red-700">{error}</p>}

      {tab === 'card' && (
        <Elements
          stripe={stripePromise}
          options={{
            mode: 'payment',
            amount: Math.round(cardPv.finalAmount * 100),
            currency: 'usd',
            paymentMethodTypes: ['card'],
            ...(sum.customerSessionClientSecret ? { customerSessionClientSecret: sum.customerSessionClientSecret, setupFutureUsage: 'on_session' as const } : {}),
          }}
        >
          <CardForm
            label={t('sqPay', { amount: money(cardPv.finalAmount) })}
            payingLabel={t('sqPaying')}
            disabled={calc}
            onSubmit={payCard}
          />
        </Elements>
      )}

      {tab === 'zelle' && showZelle && (
        <div className="space-y-3">
          <div className="bg-purple-50 rounded-xl p-4 text-center">
            <p className="text-sm font-bold text-purple-800 mb-1">{tPb('zelleTitle')}</p>
            <p className="text-xs text-gray-600 mb-2">{tPb('zelleDesc')}</p>
            <p className="text-2xl font-bold text-purple-700">{money(zellePv.finalAmount)}</p>
            <p className="text-sm text-gray-500 mt-1">{t('sqZelleTo')}</p>
            <p className="text-xl font-bold text-gray-900">{sum.zellePhone}</p>
            {sum.suiteNo && <p className="text-xs text-gray-500 mt-2">{t('sqZelleMemo', { suite: sum.suiteNo })}</p>}
          </div>
          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3">
            <p className="text-xs text-yellow-700 font-medium">⚠️ {tPb('zelleWarning')}</p>
          </div>
          <button
            type="button"
            onClick={sendZelle}
            disabled={busy || calc}
            className="w-full py-3 bg-[#6D1ED4] text-white font-bold rounded-xl flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {busy && <Loader2 className="animate-spin" size={16} />}
            {tPb('zelleSent')}
          </button>
          <button type="button" onClick={onBack} disabled={busy} className="w-full py-2 text-gray-500 text-sm">
            {tPb('zelleCancel')}
          </button>
        </div>
      )}

      {tab === 'card' && (
        <button type="button" onClick={onBack} disabled={busy} className="px-4 py-2 text-gray-600 font-bold text-sm hover:bg-gray-100 rounded-lg flex items-center gap-2 disabled:opacity-60">
          <ArrowLeft size={16} /> {t('sqBack')}
        </button>
      )}
    </div>
  );
}
