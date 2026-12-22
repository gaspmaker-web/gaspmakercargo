'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, X, Loader2, Plus, Trash2, AlertTriangle, Ship } from 'lucide-react';

type Piece = { weight: string; length: string; width: string; height: string };

const EMPTY_PIECE: Piece = { weight: '', length: '', width: '', height: '' };

// Id del formulario -> nombre de la tarifa en la base (el precio siempre sale de la base)
const CONTAINERS = [
  { id: 'EH', label: 'EH Container', rateKey: 'container_eh' },
  { id: 'E', label: 'E Container', rateKey: 'container_e' },
  { id: 'D', label: 'D Container', rateKey: 'container_d' },
  { id: 'JUMBO_FIBER', label: 'Jumbo Fiber', rateKey: 'container_jumbo_fiber' },
  { id: 'REGULAR', label: 'Caja Regular', rateKey: 'container_caja_regular' },
];

const SPECIAL_CHARGES = [
  { key: 'hazmatPrepFee', label: 'Hazmat prep fee', rateKey: 'hazmat_prep_fee' },
  { key: 'hazmatShippingLineFee', label: 'Shipping line fee', rateKey: 'hazmat_shipping_line_fee' },
  { key: 'airHazmat', label: 'Air hazmat compliance', rateKey: 'air_hazmat_fee' },
  { key: 'eei', label: 'EEI filing (customs)', rateKey: 'eei_fee' },
];

const money = (n?: number) => (typeof n === 'number' ? `$${n.toFixed(2)}` : 'no rate');

export default function EditConsolidationButton({ shipment }: { shipment: any }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [rates, setRates] = useState<Record<string, number>>({});
  const [countries, setCountries] = useState<string[]>([]);
  const [country, setCountry] = useState('');
  const [declaredValue, setDeclaredValue] = useState('');
  const [pieces, setPieces] = useState<Piece[]>([{ ...EMPTY_PIECE }]);
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [qty, setQty] = useState<Record<string, number>>({});

  const isOcean = shipment.serviceType === 'OCEAN_CONSOLIDATION';
  const pieceLabel = isOcean ? 'Pallet' : 'Box';

  // Tarifas generales y lista de países con tarifa (aérea o marítima), todo desde la base
  const loadRates = async (): Promise<{ map: Record<string, number>; list: string[] }> => {
    const res = await fetch('/api/admin/rates');
    const data = await res.json();
    const map: Record<string, number> = {};
    const list: string[] = [];
    const countryConcept = isOcean ? 'ocean_per_cuft' : 'air_per_lb';
    (data.rates || []).forEach((r: any) => {
      if (!r.countryCode) map[r.concept] = Number(r.value);
      else if (r.concept === countryConcept && Number(r.value) > 0) list.push(String(r.countryCode).toUpperCase());
    });
    return { map, list: Array.from(new Set(list)).sort() };
  };

  const prefill = (r: Record<string, number>, list: string[]) => {
    const ec = shipment.extraCharges || {};
    const details = Array.isArray(shipment.auraDetails) ? shipment.auraDetails : [];
    const source =
      details.length > 0
        ? details
        : [{ weight: shipment.weightLbs, length: shipment.lengthIn, width: shipment.widthIn, height: shipment.heightIn }];
    setPieces(
      source.map((p: any) => ({
        weight: String(p.weight ?? p.realWeight ?? ''),
        length: String(p.length ?? ''),
        width: String(p.width ?? ''),
        height: String(p.height ?? ''),
      }))
    );
    setDeclaredValue(shipment.declaredValue ? String(shipment.declaredValue) : '');
    setFlags(SPECIAL_CHARGES.reduce((acc: any, c) => ({ ...acc, [c.key]: !!ec[c.key] }), {}));

    const current = String(shipment.destinationCountryCode || '').toUpperCase();
    setCountry(list.includes(current) ? current : '');

    const q: Record<string, number> = {};
    if (ec.containerQuantities && typeof ec.containerQuantities === 'object') {
      CONTAINERS.forEach((c) => {
        q[c.id] = Number(ec.containerQuantities[c.id]) || 0;
      });
      setNote('');
    } else if (Number(ec.containerFee) > 0) {
      const c = CONTAINERS.find((x) => x.id === ec.containerType);
      if (c) {
        const price = r[c.rateKey];
        q[c.id] = price > 0 ? Math.max(1, Math.round(Number(ec.containerFee) / price)) : 1;
        setNote('');
      } else {
        setNote(`The saved container (${ec.containerType}, $${Number(ec.containerFee).toFixed(2)}) could not be preloaded. Select it again.`);
      }
    } else {
      setNote('');
    }
    setQty(q);
  };

  const openModal = async () => {
    setOpen(true);
    setError('');
    setLoading(true);
    try {
      const { map, list } = await loadRates();
      setRates(map);
      setCountries(list);
      prefill(map, list);
    } catch {
      setError('Could not load rates. Close and try again.');
    } finally {
      setLoading(false);
    }
  };

  const changePiece = (i: number, field: keyof Piece, value: string) =>
    setPieces((prev) => prev.map((p, idx) => (idx === i ? { ...p, [field]: value } : p)));
  const addPiece = () => setPieces((prev) => [...prev, { ...EMPTY_PIECE }]);
  const removePiece = (i: number) => setPieces((prev) => prev.filter((_, idx) => idx !== i));
  const changeQty = (id: string, delta: number) =>
    setQty((prev) => ({ ...prev, [id]: Math.max(0, (prev[id] || 0) + delta) }));

  const save = async () => {
    setError('');
    if (!country) {
      setError('Choose the destination country.');
      return;
    }
    if (pieces.some((p) => !(parseFloat(p.weight) > 0))) {
      setError(`Every ${pieceLabel.toLowerCase()} needs a weight greater than 0.`);
      return;
    }
    if (isOcean && pieces.some((p) => !(parseFloat(p.length) > 0 && parseFloat(p.width) > 0 && parseFloat(p.height) > 0))) {
      setError('Every pallet needs length, width and height.');
      return;
    }
    setSaving(true);
    try {
      const ids = CONTAINERS.filter((c) => (qty[c.id] || 0) > 0).map((c) => c.id);
      const res = await fetch('/api/admin/consolidate-edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consolidationId: shipment.id,
          destinationCountryCode: country,
          pieces,
          declaredValue,
          extraCharges: flags,
          containerQuantities: qty,
          containerType: ids.length > 0 ? ids.join(',') : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message || 'Could not save the changes.');
        return;
      }
      setOpen(false);
      router.refresh();
    } catch {
      setError('Connection error.');
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'w-full border border-gray-300 p-2 rounded-lg text-center font-mono text-sm outline-none focus:ring-2 focus:ring-indigo-500';

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          openModal();
        }}
        className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-white text-indigo-700 text-xs font-bold hover:bg-indigo-50 flex items-center gap-1.5"
      >
        <Pencil size={12} /> Edit
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full p-6 max-h-[95vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-1">
              <h3 className="text-lg font-bold text-gray-900">Edit {shipment.gmcShipmentNumber}</h3>
              <button type="button" onClick={() => setOpen(false)}>
                <X size={20} className="text-gray-400 hover:text-red-500" />
              </button>
            </div>
            <p className="text-xs text-gray-500 mb-4">
              {shipment.user?.name} · {isOcean ? 'Ocean' : 'Air'}. The customer is not notified: tell them if the price changes.
            </p>

            {loading ? (
              <div className="py-10 flex justify-center">
                <Loader2 className="animate-spin text-indigo-600" />
              </div>
            ) : (
              <>
                <label className="block text-xs font-bold text-gray-600 uppercase mb-1">Destination country</label>
                <select
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg p-3 font-bold text-gray-800 mb-1 outline-none focus:ring-2 focus:ring-indigo-500 bg-white"
                >
                  <option value="">Select a country…</option>
                  {countries.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {!country && shipment.destinationCountryCode && (
                  <p className="text-[11px] text-amber-700 mb-3">
                    Saved destination “{shipment.destinationCountryCode}” has no {isOcean ? 'ocean' : 'air'} rate. Choose the real one.
                  </p>
                )}
                <div className="mb-3" />

                <label className="block text-xs font-bold text-blue-600 uppercase mb-1">Total declared value ($)</label>
                <input
                  type="number"
                  value={declaredValue}
                  onChange={(e) => setDeclaredValue(e.target.value)}
                  placeholder="0.00"
                  className="w-full border border-blue-200 bg-blue-50/30 rounded-lg p-3 font-bold text-blue-800 mb-4 outline-none focus:ring-2 focus:ring-blue-500"
                />

                <div className="space-y-3 mb-4 max-h-64 overflow-y-auto pr-1">
                  {pieces.map((p, i) => (
                    <div key={i} className="p-3 rounded-xl border border-gray-300 shadow-sm">
                      <div className="flex justify-between items-center mb-2">
                        <span className="text-xs font-bold uppercase px-2 py-1 rounded bg-gray-100 text-gray-800">
                          {pieceLabel} {i + 1}
                        </span>
                        {pieces.length > 1 && (
                          <button type="button" onClick={() => removePiece(i)} className="text-red-400 hover:text-red-600">
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-4 gap-2">
                        {(['weight', 'length', 'width', 'height'] as (keyof Piece)[]).map((f) => (
                          <div key={f}>
                            <label className="block text-[10px] font-bold text-gray-500 uppercase mb-1">
                              {f === 'weight' ? 'Lbs' : f === 'length' ? 'L' : f === 'width' ? 'W' : 'H'}
                            </label>
                            <input
                              type="number"
                              value={p[f]}
                              placeholder={f === 'weight' ? '0' : 'In'}
                              onChange={(e) => changePiece(i, f, e.target.value)}
                              className={inputCls}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addPiece}
                    className="w-full py-3 border-2 border-dashed border-gray-300 rounded-xl text-xs font-bold uppercase text-gray-500 hover:border-black hover:text-black flex justify-center items-center gap-2"
                  >
                    <Plus size={16} /> Add {pieceLabel.toLowerCase()}
                  </button>
                </div>

                <div className="bg-orange-50/50 p-3 rounded-xl border border-orange-200 mb-4">
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle size={16} className="text-orange-500" />
                    <span className="text-xs font-bold text-orange-800 uppercase tracking-wider">Special charges</span>
                  </div>
                  <div className="space-y-2">
                    {SPECIAL_CHARGES.map((c) => (
                      <label key={c.key} className="flex items-center gap-2 p-2 rounded-lg border border-orange-100 bg-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={!!flags[c.key]}
                          onChange={() => setFlags((prev) => ({ ...prev, [c.key]: !prev[c.key] }))}
                          className="w-4 h-4 shrink-0"
                        />
                        <span className="text-[11px] font-bold text-gray-800 uppercase flex-1">{c.label}</span>
                        <span className="text-[11px] text-orange-600 font-bold">+{money(rates[c.rateKey])}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="bg-blue-50/50 p-3 rounded-xl border border-blue-200 mb-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Ship size={16} className="text-blue-600" />
                    <span className="text-xs font-bold text-blue-800 uppercase tracking-wider">Maritime container (optional)</span>
                  </div>
                  {note && <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2 mb-2">{note}</p>}
                  <div className="space-y-2">
                    {CONTAINERS.map((c) => (
                      <div key={c.id} className="flex items-center justify-between bg-white border border-blue-100 rounded-lg px-3 py-2">
                        <div>
                          <p className="text-[11px] font-bold text-gray-800 uppercase">{c.label}</p>
                          <p className="text-[10px] text-blue-600 font-bold">+{money(rates[c.rateKey])} each</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button type="button" onClick={() => changeQty(c.id, -1)} className="w-7 h-7 rounded-full border border-gray-300 text-gray-600 font-bold hover:bg-red-50">
                            −
                          </button>
                          <span className="w-6 text-center font-bold text-sm">{qty[c.id] || 0}</span>
                          <button type="button" onClick={() => changeQty(c.id, 1)} className="w-7 h-7 rounded-full border border-blue-300 text-blue-600 font-bold hover:bg-blue-100">
                            +
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg p-3 mb-3">{error}</p>}

                <button
                  type="button"
                  onClick={save}
                  disabled={saving}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold py-3.5 rounded-xl flex items-center justify-center gap-2"
                >
                  {saving ? <Loader2 className="animate-spin" size={18} /> : <Pencil size={16} />}
                  Save changes
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}