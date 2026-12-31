'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { loadStripe } from '@stripe/stripe-js';
import { Elements } from '@stripe/react-stripe-js';
import { CheckCircle, Loader2, Package, X } from 'lucide-react';
import StripeCardForm from '@/components/dashboard/StripeCardForm';

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!);

interface Quote {
  packageIds: string[];
  lines: { id: string; tracking: string; description: string; storageFee: number }[];
  total: number;
  walletBalance: number;
  customerSessionClientSecret: string | null;
}

interface Preview { promoDiscount: number; walletUsed: number; feeAmount: number; finalAmount: number }

const money = (n: number) => `$${Number(n || 0).toFixed(2)}`;

async function post(url: string, body: any) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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

export default function StorageDebtModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useTranslations('Dashboard');
  const router = useRouter();

  const [quote, setQuote] = useState<Quote | null>(null);
  const [pv, setPv] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [useWallet, setUseWallet] = useState(false);
  const [calc, setCalc] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [paidUnconfirmed, setPaidUnconfirmed] = useState(false);
  const startedRef = useRef(false);

  const errMsg = useCallback((data: any) => {
    const key = `sdErr_${data?.code}`;
    return data?.code && t.has(key as any) ? t(key as any) : t('sdErrGeneric');
  }, [t]);

  const previewOf = (total: number, wallet: boolean) =>
    post('/api/payments/preview-discounts', { scope: 'STORAGE', subtotal: total, useWallet: wallet, feeIncluded: false });

  // Solo lee: no crea nada en la base
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    (async () => {
      try {
        const r = await fetch('/api/storage-debt/quote?session=1', { cache: 'no-store' });
        const data: any = await r.json().catch(() => ({}));
        if (!r.ok) { setError(errMsg(data)); return; }
        if (!data.lines?.length || !(data.total > 0)) { setError(t('sdErr_NOTHING_TO_PAY')); return; }
        const p = await previewOf(data.total, false);
        if (!p.ok) { setError(p.data?.message || t('sdErrGeneric')); return; }
        setQuote(data as Quote);
        setPv(p.data);
      } catch {
        setError(t('sdErrGeneric'));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onToggleWallet = async () => {
    if (calc || !quote) return;
    const next = !useWallet;
    setCalc(true);
    setError(null);
    const p = await previewOf(quote.total, next);
    if (!p.ok) setError(p.data?.message || t('sdErrGeneric'));
    else { setPv(p.data); setUseWallet(next); }
    setCalc(false);
  };

  const payCard = async (stripe: any, elements: any) => {
    if (!quote || !pv) return;
    setError(null);
    setBusy(true);
    try {
      const sub = await elements.submit();
      if (sub.error) { setError(sub.error.message || t('sqPayErrGeneric')); return; }

      const co = await post('/api/storage-debt/pay', { useWallet });
      if (!co.ok || !co.data?.clientSecret) { setError(errMsg(co.data)); return; }

      const result = await stripe.confirmPayment({
        elements,
        clientSecret: co.data.clientSecret,
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });
      if (result.error) { setError(result.error.message || t('sqPayErrGeneric')); return; }
      if (result.paymentIntent?.status !== 'succeeded') { setError(t('sqPayErrGeneric')); return; }

      // El dinero ya se cobró. Si la confirmación falla, el webhook libera los paquetes igual.
      const cf = await post('/api/storage-debt/confirm', { paymentIntentId: result.paymentIntent.id });
      if (!cf.ok) setPaidUnconfirmed(true);
      setDone(true);
      router.refresh();
    } catch {
      setError(t('sqPayErrGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const close = () => { if (!busy) onClose(); };

  let body: React.ReactNode;
  if (done) {
    body = (
      <div className="space-y-4 text-center py-4">
        <CheckCircle className="mx-auto text-green-600" size={48} />
        <p className="text-lg font-bold text-gray-900">{t('sdDoneTitle')}</p>
        <p className="text-sm text-gray-600">{t('sdDoneDesc')}</p>
        {paidUnconfirmed && <p className="rounded-lg bg-yellow-50 border border-yellow-200 p-3 text-xs text-yellow-800">{t('sqPaidConfirmError')}</p>}
        <button type="button" onClick={onDone} className="w-full bg-gray-900 text-white py-3 rounded-xl font-bold text-sm">{t('sqClose')}</button>
      </div>
    );
  } else if (!quote || !pv) {
    body = (
      <div className="space-y-4">
        {error ? (
          <p className="rounded-lg bg-red-50 border border-red-100 p-3 text-xs text-red-700">{error}</p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="animate-spin" size={16} /> {t('sqPreparing')}</p>
        )}
        <button type="button" onClick={onClose} className="px-4 py-2 text-gray-600 font-bold text-sm hover:bg-gray-100 rounded-lg">{t('btnCancel')}</button>
      </div>
    );
  } else {
    const cents = Math.round(pv.finalAmount * 100);
    body = (
      <div className="space-y-5">
        <p className="text-xs text-gray-600">{t('sdNote')}</p>

        <div className="rounded-xl border border-gray-200 divide-y divide-gray-100">
          {quote.lines.map(l => (
            <div key={l.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
              <span className="min-w-0">
                <span className="block font-mono font-bold text-gray-800 truncate">{l.tracking}</span>
                {l.description && <span className="block text-gray-500 truncate">{l.description}</span>}
              </span>
              <span className="font-bold text-gray-800 shrink-0">{money(l.storageFee)}</span>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-gray-200 p-3 space-y-1">
          <Row label={t('feeStorage')} value={money(quote.total)} />
          {pv.walletUsed > 0 && <Row label={t('sqWalletLine')} value={`-${money(pv.walletUsed)}`} />}
          <Row label={t('sqTotalToPay')} value={money(pv.finalAmount)} bold />
        </div>

        {error && <p className="rounded-lg bg-red-50 border border-red-100 p-3 text-xs text-red-700">{error}</p>}

        {quote.walletBalance > 0 && (
          <label className="flex items-center justify-between rounded-lg border border-yellow-200 bg-yellow-50 px-3 py-2 cursor-pointer">
            <span>
              <span className="block text-xs font-bold text-yellow-800">{t('sqUseWallet')}</span>
              <span className="block text-[11px] text-yellow-700">{t('sqWalletAvailable', { amount: money(quote.walletBalance) })}</span>
            </span>
            <input type="checkbox" checked={useWallet} onChange={onToggleWallet} disabled={calc || busy} className="h-4 w-4" />
          </label>
        )}

        {cents >= 50 ? (
          <Elements
            stripe={stripePromise}
            options={{
              mode: 'payment',
              amount: cents,
              currency: 'usd',
              paymentMethodTypes: ['card'],
              ...(quote.customerSessionClientSecret ? { customerSessionClientSecret: quote.customerSessionClientSecret, setupFutureUsage: 'on_session' as const } : {}),
            }}
          >
            <StripeCardForm
              label={t('sdPay', { amount: money(pv.finalAmount) })}
              payingLabel={t('sqPaying')}
              disabled={calc}
              onSubmit={payCard}
            />
          </Elements>
        ) : (
          <p className="rounded-lg bg-yellow-50 border border-yellow-200 p-3 text-xs text-yellow-800">{t('sdErr_AMOUNT_TOO_LOW')}</p>
        )}

        <button type="button" onClick={close} disabled={busy} className="w-full py-2 text-gray-500 text-sm font-bold disabled:opacity-60">{t('btnCancel')}</button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="bg-gray-50 p-4 border-b border-gray-100 flex justify-between items-center shrink-0">
          <h3 className="font-bold text-gray-800 flex items-center gap-2">
            <Package className="text-orange-600" size={20} />
            {t('sdModalTitle')}
          </h3>
          <button type="button" onClick={close} disabled={busy} aria-label={t('sqClose')} className="text-gray-400 hover:text-red-500 disabled:opacity-40">
            <X size={24} />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{body}</div>
      </div>
    </div>
  );
}
