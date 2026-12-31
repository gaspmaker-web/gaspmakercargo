'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CreditCard } from 'lucide-react';
import StorageDebtModal from '@/components/dashboard/StorageDebtModal';

// Tarjeta "Almacenaje pendiente" de Pending Bills. Se oculta sola cuando no hay paquetes bloqueados.
export default function StorageDebtSection() {
  const t = useTranslations('Dashboard');
  const router = useRouter();
  const [data, setData] = useState<{ lines: any[]; total: number } | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/storage-debt/quote', { cache: 'no-store' });
      if (!r.ok) { setData(null); return; }
      setData(await r.json());
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const hasDebt = !!data && data.lines.length > 0 && data.total > 0;

  return (
    <>
      {hasDebt && data && (
        <div className="max-w-6xl mx-auto mb-6">
          <div className="bg-white border border-orange-200 rounded-2xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="bg-orange-50 text-orange-600 p-2 rounded-xl shrink-0"><AlertTriangle size={22} /></div>
              <div>
                <h3 className="font-bold text-amber-900">{t('sdTitle')}</h3>
                <p className="text-xs text-amber-700 mt-0.5">{t('sdSubtitle', { count: data.lines.length })}</p>
                <p className="text-3xl font-bold font-mono text-orange-600 mt-2">${data.total.toFixed(2)}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="bg-orange-600 hover:bg-orange-700 text-white font-bold text-sm px-5 py-3 rounded-xl flex items-center justify-center gap-2 transition-colors"
            >
              <CreditCard size={16} /> {t('sdPayCta')}
            </button>
          </div>
        </div>
      )}
      {open && (
        <StorageDebtModal
          onClose={() => setOpen(false)}
          onDone={() => { setOpen(false); load(); router.refresh(); }}
        />
      )}
    </>
  );
}
