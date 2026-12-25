'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

interface Props {
  consolidationId: string;
  userName: string;
  userEmail?: string;
  carrier?: string | null;
  service?: string | null;
  weightLbs?: number | null;
  packageCount?: number;
  expectedAmount: number; // monto de Zelle que debe aparecer en el banco
  walletUsed?: number;
  promoDiscount?: number;
  promoCode?: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export default function BotonConfirmarZelle({
  consolidationId,
  userName,
  userEmail,
  carrier,
  service,
  weightLbs,
  packageCount = 0,
  expectedAmount,
  walletUsed = 0,
  promoDiscount = 0,
  promoCode,
}: Props) {
  const t = useTranslations('AdminZelle');
  const [loading, setLoading] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [showUndoConfirm, setShowUndoConfirm] = useState(false);
  const [received, setReceived] = useState('');
  const router = useRouter();

  const expected = round2(Number(expectedAmount || 0));
  const wallet = round2(Number(walletUsed || 0));
  const promo = round2(Number(promoDiscount || 0));
  const listSubtotal = round2(expected + wallet + promo);

  const receivedNum = round2(parseFloat(received));
  const hasReceived = received.trim() !== '' && !isNaN(receivedNum) && receivedNum > 0;
  const matches = hasReceived && Math.abs(receivedNum - expected) <= 0.01;

  const handleUndo = async () => {
    setUndoing(true);
    try {
      const res = await fetch('/api/admin/consolidations/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shipmentId: consolidationId }),
      });
      const data = await res.json();
      if (res.ok) {
        router.refresh();
      } else {
        alert(data.error || 'Error al cancelar');
      }
    } catch (e) {
      alert('Error de conexión');
    } finally {
      setUndoing(false);
      setShowUndoConfirm(false);
    }
  };

  const handleConfirm = async () => {
    if (!matches) return;
    if (!confirm(t('confirmPrompt', { amount: receivedNum.toFixed(2), name: userName }))) return;
    setLoading(true);
    try {
      const res = await fetch('/api/admin/confirm-zelle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consolidationId, amountReceived: receivedNum }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        alert('✅ ' + t('confirmed'));
        router.refresh();
      } else {
        alert('❌ ' + (data.error === 'AMOUNT_MISMATCH' ? t('errorAmountMismatch') : t('errorGeneric')));
      }
    } catch (e) {
      alert('❌ ' + t('connectionError'));
    } finally {
      setLoading(false);
    }
  };

  const serviceLabel = [carrier, service].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-col gap-2">
      <div className="rounded-xl border border-purple-200 bg-purple-50 p-3 text-sm text-gray-800 space-y-1">
        <div className="font-semibold">
          {userName}
          {userEmail ? <span className="font-normal text-gray-500"> · {userEmail}</span> : null}
        </div>
        <div className="text-gray-600">
          {t('service')}: {serviceLabel || '—'} · {weightLbs ?? 0} lb · {packageCount} {t('boxes')}
        </div>
        <div className="flex justify-between"><span>{t('subtotal')}</span><span>${listSubtotal.toFixed(2)}</span></div>
        {wallet > 0 && (
          <div className="flex justify-between text-green-700"><span>{t('wallet')}</span><span>-${wallet.toFixed(2)}</span></div>
        )}
        {promo > 0 && (
          <div className="flex justify-between text-green-700">
            <span>{t('promo')}{promoCode ? ` (${promoCode})` : ''}</span><span>-${promo.toFixed(2)}</span>
          </div>
        )}
        <div className="flex justify-between border-t border-purple-200 pt-1 font-bold text-purple-800">
          <span>{t('expected')}</span><span>${expected.toFixed(2)}</span>
        </div>
      </div>

      <label className="text-xs font-semibold text-gray-600">
        {t('receivedLabel')}
        <input
          type="number"
          step="0.01"
          inputMode="decimal"
          value={received}
          onChange={(e) => setReceived(e.target.value)}
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
        />
      </label>
      {hasReceived && !matches && (
        <p className="text-xs font-semibold text-red-600">{t('mismatch')}</p>
      )}

      <button
        onClick={handleConfirm}
        disabled={loading || !matches}
        className="w-full bg-purple-600 hover:bg-purple-700 text-white font-bold py-2 px-4 rounded-lg text-sm flex items-center justify-center gap-2 disabled:opacity-50"
      >
        {loading ? '...' : `💜 ${t('confirmButton')}`}
      </button>

      {showUndoConfirm ? (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex gap-2">
          <button onClick={handleUndo} disabled={undoing} className="flex-1 bg-red-600 text-white py-2 rounded-lg font-bold text-sm hover:bg-red-700 disabled:opacity-50">
            {undoing ? 'Cancelando...' : 'Sí, cancelar envío'}
          </button>
          <button onClick={() => setShowUndoConfirm(false)} className="flex-1 bg-gray-100 text-gray-700 py-2 rounded-lg font-bold text-sm">
            No, volver
          </button>
        </div>
      ) : (
        <button onClick={() => setShowUndoConfirm(true)} className="w-full border border-red-200 text-red-600 py-2 rounded-xl font-bold text-sm hover:bg-red-50 transition">
          ↩️ Cancelar Envío
        </button>
      )}
    </div>
  );
}
