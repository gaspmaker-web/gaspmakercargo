'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { CheckCircle, Loader2, MapPin, X } from 'lucide-react';

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!);

interface PickupSummary {
  packageIds: string[];
  totalStorage: number;
  totalHandling: number;
  grandTotal: number;
  free: boolean;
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

interface PickupDay {
  date: string;
  slots: any[];
}

interface Schedule {
  openTime: string;
  closeTime: string;
  openDays: any[];
  days: PickupDay[];
}

interface Props {
  packageIds: string[];
  onClose: () => void;
  onDone: () => void;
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

const slotTime = (s: any): string => (typeof s === 'string' ? s : String(s?.time ?? s?.value ?? ''));

// Las fechas llegan como YYYY-MM-DD de la bodega; se formatean sin zona horaria para que no se corran de día
function fmtDay(date: string, locale: string, opts: Intl.DateTimeFormatOptions) {
  const [y, m, d] = String(date).split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { ...opts, timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

function fmtTime(hhmm: string, locale: string) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return String(hhmm || '');
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h, m)));
}

// dow: 0 = domingo. El 4 de enero de 2026 es domingo.
function fmtWeekday(dow: number, locale: string) {
  return new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + dow, 12)));
}

function daysLabel(openDays: any[], locale: string) {
  const d = Array.from(new Set((openDays || []).map(Number))).filter(n => n >= 0 && n <= 6).sort((a, b) => a - b);
  if (!d.length) return '';
  const contiguous = d.every((n, i) => i === 0 || n === d[i - 1] + 1);
  if (contiguous && d.length > 2) return `${fmtWeekday(d[0], locale)} – ${fmtWeekday(d[d.length - 1], locale)}`;
  return d.map(n => fmtWeekday(n, locale)).join(', ');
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

export default function WarehousePickupModal({ packageIds, onClose, onDone }: Props) {
  const t = useTranslations('Dashboard');
  const tPb = useTranslations('PendingBills');
  const locale = useLocale();
  const router = useRouter();

  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [sum, setSum] = useState<PickupSummary | null>(null);
  const [pv, setPv] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [tab, setTab] = useState<'card' | 'zelle'>('card');
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState('');
  const [promoMsg, setPromoMsg] = useState<string | null>(null);
  const [useWallet, setUseWallet] = useState(false);
  const [calc, setCalc] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<'card' | 'zelle' | 'free' | null>(null);
  const [paidUnconfirmed, setPaidUnconfirmed] = useState(false);
  const startedRef = useRef(false);

  const errMsg = useCallback((data: any) => {
    const key = `wpErr_${data?.code}`;
    return data?.code && t.has(key as any) ? t(key as any) : t('wpErrGeneric');
  }, [t]);

  const loadAvailability = useCallback(async () => {
    const r = await fetch('/api/warehouse-pickup/availability', { cache: 'no-store' });
    const data: any = await r.json().catch(() => ({}));
    return { ok: r.ok, data };
  }, []);

  const previewOf = (total: number, promo: string, wallet: boolean) =>
    post('/api/payments/preview-discounts', {
      scope: 'PICKUP',
      subtotal: total,
      promoCode: promo || undefined,
      useWallet: wallet,
      feeIncluded: false, // el retiro no lleva comisión de procesamiento
    });

  // Solo lee: no crea nada en la base
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    (async () => {
      const [av, su] = await Promise.all([
        loadAvailability(),
        post('/api/warehouse-pickup/summary', { packageIds }),
      ]);
      if (!su.ok) { setError(errMsg(su.data)); return; }
      if (!av.ok) { setError(errMsg(av.data)); return; }
      const s = (av.data?.schedule ?? av.data) as Schedule;
      if (!s || !Array.isArray(s.days)) { setError(t('wpErrGeneric')); return; }
      let preview: Preview | null = null;
      if (!su.data.free) {
        const p = await previewOf(su.data.grandTotal, '', false);
        if (!p.ok) { setError(p.data?.message || t('wpErrGeneric')); return; }
        preview = p.data;
      }
      setSchedule(s);
      setSum(su.data as PickupSummary);
      setPv(preview);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recalcula en el servidor. Devuelve un mensaje de error o null.
  const recompute = async (promo: string, wallet: boolean): Promise<string | null> => {
    if (!sum) return t('wpErrGeneric');
    const p = await previewOf(sum.grandTotal, promo, wallet);
    if (!p.ok) return p.data?.message || t('wpErrGeneric');
    setPv(p.data);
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
    packageIds,
    scheduledDate: date,
    scheduledTime: time,
    promoCode: appliedPromo || undefined,
    useWallet,
  });

  // Si la hora ya no está disponible se recarga el calendario y se pide elegir otra
  const handleFailure = async (data: any) => {
    if (data?.code === 'SLOT_NOT_AVAILABLE') {
      const av = await loadAvailability();
      const s = (av.data?.schedule ?? av.data) as Schedule;
      if (av.ok && s && Array.isArray(s.days)) {
        setSchedule(s);
        if (!s.days.some(d => d.date === date)) setDate('');
      }
      setTime('');
    }
    setError(errMsg(data));
  };

  const payCard = async (stripe: any, elements: any) => {
    if (!sum || !pv) return;
    setError(null);
    setBusy(true);
    try {
      const sub = await elements.submit();
      if (sub.error) { setError(sub.error.message || t('sqPayErrGeneric')); return; }

      const co = await post('/api/warehouse-pickup/pay', payload());
      if (!co.ok || !co.data?.clientSecret) { await handleFailure(co.data); return; }

      const result = await stripe.confirmPayment({
        elements,
        clientSecret: co.data.clientSecret,
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });
      if (result.error) { setError(result.error.message || t('sqPayErrGeneric')); return; }
      if (result.paymentIntent?.status !== 'succeeded') { setError(t('sqPayErrGeneric')); return; }

      // El dinero ya se cobró. Si la confirmación falla, el webhook crea el retiro igual.
      const cf = await post('/api/warehouse-pickup/confirm', { paymentIntentId: result.paymentIntent.id });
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
    if (!sum || !pv || busy) return;
    setError(null);
    setBusy(true);
    try {
      const r = await post('/api/warehouse-pickup/zelle', { ...payload(), expectedAmount: pv.finalAmount });
      if (!r.ok) {
        if (r.data?.code === 'ZELLE_FAILED') {
          setError(r.status === 409 ? tPb('zelleAmountChanged') : tPb('zelleError'));
          if (r.status === 409) await recompute(appliedPromo, useWallet);
        } else {
          await handleFailure(r.data);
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

  const confirmFree = async () => {
    if (!sum || busy) return;
    setError(null);
    setBusy(true);
    try {
      const r = await post('/api/warehouse-pickup/free', { packageIds, scheduledDate: date, scheduledTime: time });
      if (!r.ok) { await handleFailure(r.data); return; }
      setDone('free');
      router.refresh();
    } catch {
      setError(t('wpErrGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const close = () => { if (!busy) onClose(); };

  // ---------- Pantallas ----------
  let body: React.ReactNode;

  if (done) {
    const isZelle = done === 'zelle';
    const when = date && time
      ? t('wpDoneDesc', { date: fmtDay(date, locale, { weekday: 'long', month: 'long', day: 'numeric' }), time: fmtTime(time, locale) })
      : '';
    body = (
      <div className="space-y-4 text-center py-4">
        <CheckCircle className={`mx-auto ${isZelle ? 'text-purple-600' : 'text-green-600'}`} size={48} />
        <p className="text-lg font-bold text-gray-900">{isZelle ? t('sqZelleDoneTitle') : t('wpDoneTitle')}</p>
        <p className="text-sm text-gray-600">{isZelle ? t('wpZelleDoneDesc') : when}</p>
        {paidUnconfirmed && <p className="rounded-lg bg-yellow-50 border border-yellow-200 p-3 text-xs text-yellow-800">{t('sqPaidConfirmError')}</p>}
        <button type="button" onClick={onDone} className="w-full bg-gray-900 text-white py-3 rounded-xl font-bold text-sm">{t('sqClose')}</button>
      </div>
    );
  } else if (!schedule || !sum || (!sum.free && !pv)) {
    body = (
      <div className="space-y-4">
        {error ? (
          <p className="rounded-lg bg-red-50 border border-red-100 p-3 text-xs text-red-700">{error}</p>
        ) : (
          <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="animate-spin" size={16} /> {t('sqPreparing')}</p>
        )}
        <button type="button" onClick={onClose} className="px-4 py-2 text-gray-600 font-bold text-sm hover:bg-gray-100 rounded-lg">
          {t('btnCancel')}
        </button>
      </div>
    );
  } else {
    const ready = !!date && !!time;
    const day = schedule.days.find(d => d.date === date);
    const slots = (day?.slots || []).map(slotTime).filter(Boolean);
    const hoursText = t('wpHours', {
      days: daysLabel(schedule.openDays, locale),
      from: fmtTime(schedule.openTime, locale),
      to: fmtTime(schedule.closeTime, locale),
    });
    const cents = pv ? Math.round(pv.finalAmount * 100) : 0;
    const showZelle = !!sum.zellePhone;

    body = (
      <div className="space-y-5">
        <div className="space-y-1">
          <p className="text-xs text-gray-600 flex items-start gap-2"><MapPin size={14} className="mt-0.5 shrink-0" /> {hoursText}</p>
          <p className="text-xs text-gray-500">{t('sqPackages', { count: sum.packageIds.length })}</p>
        </div>

        <div>
          <p className="text-sm font-bold text-gray-800 mb-2">{t('wpChooseDay')}</p>
          {schedule.days.length === 0 ? (
            <p className="text-xs text-gray-500">{t('wpNoDays')}</p>
          ) : (
            <div className="flex gap-2 overflow-x-auto pb-2">
              {schedule.days.map(d => {
                const active = d.date === date;
                return (
                  <button
                    key={d.date}
                    type="button"
                    disabled={busy}
                    onClick={() => { setDate(d.date); setTime(''); setError(null); }}
                    className={`shrink-0 w-16 rounded-xl border py-2 text-center transition-colors ${active ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}
                  >
                    <span className="block text-[11px] opacity-80">{fmtDay(d.date, locale, { weekday: 'short' })}</span>
                    <span className="block text-lg font-bold leading-tight">{fmtDay(d.date, locale, { day: 'numeric' })}</span>
                    <span className="block text-[11px] opacity-80">{fmtDay(d.date, locale, { month: 'short' })}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {date && (
          <div>
            <p className="text-sm font-bold text-gray-800 mb-2">{t('wpChooseTime')}</p>
            {slots.length === 0 ? (
              <p className="text-xs text-gray-500">{t('wpNoSlots')}</p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {slots.map(s => {
                  const active = s === time;
                  return (
                    <button
                      key={s}
                      type="button"
                      disabled={busy}
                      onClick={() => { setTime(s); setError(null); }}
                      className={`rounded-lg border py-2 text-xs font-bold transition-colors ${active ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}
                    >
                      {fmtTime(s, locale)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="rounded-xl border border-gray-200 p-3 space-y-1">
          <Row label={t('feeStorage')} value={money(sum.totalStorage)} />
          <Row label={t('feeHandling')} value={money(sum.totalHandling)} />
          {pv && pv.promoDiscount > 0 && <Row label={t('sqPromoLine')} value={`-${money(pv.promoDiscount)}`} />}
          {pv && pv.walletUsed > 0 && <Row label={t('sqWalletLine')} value={`-${money(pv.walletUsed)}`} />}
          <Row label={t('sqTotalToPay')} value={money(sum.free ? 0 : pv ? pv.finalAmount : sum.grandTotal)} bold />
        </div>

        {!ready && <p className="text-xs text-gray-500">{t('wpChooseFirst')}</p>}
        {error && <p className="rounded-lg bg-red-50 border border-red-100 p-3 text-xs text-red-700">{error}</p>}

        {sum.free ? (
          <div className="space-y-3">
            <p className="rounded-lg bg-green-50 border border-green-200 p-3 text-xs text-green-800">{t('wpFreeNote')}</p>
            <button
              type="button"
              onClick={confirmFree}
              disabled={!ready || busy}
              className="w-full bg-gray-900 text-white py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {busy && <Loader2 className="animate-spin" size={16} />}
              {t('wpConfirmFree')}
            </button>
          </div>
        ) : (
          pv && (
            <>
              <div className="space-y-2">
                {appliedPromo ? (
                  <div className="flex items-center justify-between rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-xs text-green-800">
                    <span className="flex items-center gap-1 font-bold"><CheckCircle size={14} /> {t('sqPromoApplied', { amount: money(pv.promoDiscount) })}</span>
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

              {tab === 'card' && (
                cents >= 50 ? (
                  <Elements
                    stripe={stripePromise}
                    options={{
                      mode: 'payment',
                      amount: cents,
                      currency: 'usd',
                      paymentMethodTypes: ['card'],
                      ...(sum.customerSessionClientSecret ? { customerSessionClientSecret: sum.customerSessionClientSecret, setupFutureUsage: 'on_session' as const } : {}),
                    }}
                  >
                    <CardForm
                      label={t('wpPayConfirm', { amount: money(pv.finalAmount) })}
                      payingLabel={t('sqPaying')}
                      disabled={calc || !ready}
                      onSubmit={payCard}
                    />
                  </Elements>
                ) : (
                  <p className="rounded-lg bg-yellow-50 border border-yellow-200 p-3 text-xs text-yellow-800">{t('wpErr_AMOUNT_TOO_LOW')}</p>
                )
              )}

              {tab === 'zelle' && showZelle && (
                <div className="space-y-3">
                  <div className="bg-purple-50 rounded-xl p-4 text-center">
                    <p className="text-sm font-bold text-purple-800 mb-1">{tPb('zelleTitle')}</p>
                    <p className="text-xs text-gray-600 mb-2">{tPb('zelleDesc')}</p>
                    <p className="text-2xl font-bold text-purple-700">{money(pv.finalAmount)}</p>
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
                    disabled={busy || calc || !ready}
                    className="w-full py-3 bg-[#6D1ED4] text-white font-bold rounded-xl flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {busy && <Loader2 className="animate-spin" size={16} />}
                    {tPb('zelleSent')}
                  </button>
                </div>
              )}
            </>
          )
        )}

        <button type="button" onClick={close} disabled={busy} className="w-full py-2 text-gray-500 text-sm font-bold disabled:opacity-60">
          {t('btnCancel')}
        </button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden">
        <div className="bg-gray-50 p-4 border-b border-gray-100 flex justify-between items-center">
          <h3 className="font-bold text-gray-800 flex items-center gap-2">
            <MapPin className="text-gmc-dorado-principal" size={20} />
            {t('modalPickupTitle')}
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