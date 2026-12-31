'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MapPin, Check } from 'lucide-react';

export interface ShippingAddress {
  id: string;
  fullName: string;
  address: string;
  city?: string | null;
  cityZip?: string | null;
  country: string;
  isDefault?: boolean;
  isLocal?: boolean;
}

interface Props {
  selectedId: string | null;
  onSelect: (id: string, address: ShippingAddress) => void;
}

// Los datos guardados a veces traen comas sobrantes ("barbaddos,"): se limpian solo al mostrar.
const clean = (s?: string | null) => String(s || '').replace(/[\s,]+$/, '').trim();

const join = (parts: Array<string | null | undefined>) => parts.map(clean).filter(Boolean).join(', ');

const placeLine = (a: ShippingAddress) => join([a.address, a.cityZip || a.city, a.country]);

export default function ShippingAddressPicker({ selectedId, onSelect }: Props) {
  const t = useTranslations('Dashboard');
  const [addresses, setAddresses] = useState<ShippingAddress[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/user/addresses');
        const data = await res.json();
        const list: ShippingAddress[] = Array.isArray(data?.addresses) ? data.addresses : [];
        if (cancelled) return;
        setAddresses(list);
        if (!selectedId && list.length > 0) {
          const def = list.find((a) => a.isDefault) || list[0];
          onSelect(def.id, def);
        }
      } catch {
        if (!cancelled) setAddresses([]);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (addresses === null) {
    return <div className="h-24 rounded-xl bg-gray-50 animate-pulse" />;
  }
  if (addresses.length === 0) {
    return (
      <p className="text-xs text-gray-500 text-center p-3 bg-gray-50 rounded-xl">{t('sqNoAddress')}</p>
    );
  }

  const selected = addresses.find((a) => a.id === selectedId) || addresses[0];

  return (
    <div className="rounded-xl border border-sky-200 bg-sky-50 p-4">
      <p className="flex items-center gap-1.5 text-xs font-bold text-sky-800">
        <MapPin size={14} /> {t('sqDeliveryAddress')}
      </p>
      <p className="mt-2 text-base font-bold text-gray-900">{selected.fullName}</p>
      <p className="text-sm text-gray-600">{placeLine(selected)}</p>

      {addresses.length > 1 && (
        <div className="mt-3">
          <p className="text-xs font-bold text-sky-800 mb-2">{t('sqChangeAddress')}</p>
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {addresses.map((a) => {
              const active = a.id === selected.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onSelect(a.id, a)}
                  className={`w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                    active
                      ? 'border-orange-500 bg-orange-50 text-gray-900'
                      : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                  }`}
                >
                  <span className="truncate">
                    {a.fullName} — {join([a.cityZip || a.city, a.country])}
                  </span>
                  {active && <Check size={16} className="text-orange-500 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
