"use client";

import React, { useCallback, useEffect, useState } from "react";

type Promo = {
  id: string;
  code: string;
  description: string | null;
  discountType: "FIXED" | "PERCENT";
  value: number;
  maxDiscount: number | null;
  minPurchase: number;
  maxUses: number | null;
  perUserLimit: number;
  usedCount: number;
  expiresAt: string | null;
  active: boolean;
  assignedTo: { email: string; name: string | null } | null;
};

type Gift = {
  id: string;
  code: string;
  amount: number;
  status: string;
  note: string | null;
  recipientEmail: string | null;
  expiresAt: string | null;
  createdAt: string;
  redeemedAt: string | null;
  redeemedBy: { email: string } | null;
};

const money = (n: number) => `$${n.toFixed(2)}`;
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString() : "—");
const endOfDayISO = (d: string) => (d ? new Date(`${d}T23:59:59`).toISOString() : null);

const inputCls =
  "w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#EAD8B1]";
const labelCls = "block text-xs font-semibold text-gray-600 mb-1";
const btnCls =
  "bg-[#222b3c] text-white px-4 py-2 rounded-lg text-sm font-bold hover:brightness-125 disabled:opacity-50";

export default function PromosAndGiftCardsPage() {
  const [tab, setTab] = useState<"promos" | "gifts">("promos");
  const [promos, setPromos] = useState<Promo[]>([]);
  const [gifts, setGifts] = useState<Gift[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [newCodes, setNewCodes] = useState<string[]>([]);

  // Formulario de promo
  const [pCode, setPCode] = useState("");
  const [pType, setPType] = useState<"FIXED" | "PERCENT">("FIXED");
  const [pValue, setPValue] = useState("");
  const [pMaxDiscount, setPMaxDiscount] = useState("");
  const [pMin, setPMin] = useState("");
  const [pEmail, setPEmail] = useState("");
  const [pMaxUses, setPMaxUses] = useState("");
  const [pPerUser, setPPerUser] = useState("1");
  const [pExpires, setPExpires] = useState("");
  const [pDesc, setPDesc] = useState("");

  // Formulario de gift card
  const [gAmount, setGAmount] = useState("");
  const [gQty, setGQty] = useState("1");
  const [gEmail, setGEmail] = useState("");
  const [gExpires, setGExpires] = useState("");
  const [gNote, setGNote] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pr, gr] = await Promise.all([fetch("/api/admin/promos"), fetch("/api/admin/gift-cards")]);
      if (pr.ok) setPromos((await pr.json()).promos || []);
      if (gr.ok) setGifts((await gr.json()).cards || []);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setMsg({ type: "ok", text: `Copied ${text}` });
    } catch {
      setMsg({ type: "error", text: "Could not copy. Select the code and copy it manually." });
    }
  };

  const createPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setNewCodes([]);
    try {
      const res = await fetch("/api/admin/promos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: pCode,
          discountType: pType,
          value: pValue,
          maxDiscount: pMaxDiscount,
          minPurchase: pMin,
          assignedEmail: pEmail,
          maxUses: pMaxUses,
          perUserLimit: pPerUser,
          expiresAt: endOfDayISO(pExpires),
          description: pDesc,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "error", text: data.message || "Could not create the code." });
      } else {
        setNewCodes([data.promo.code]);
        setMsg({ type: "ok", text: "Promo code created." });
        setPCode("");
        setPValue("");
        setPMaxDiscount("");
        setPMin("");
        setPEmail("");
        setPMaxUses("");
        setPPerUser("1");
        setPExpires("");
        setPDesc("");
        load();
      }
    } catch {
      setMsg({ type: "error", text: "Connection error." });
    } finally {
      setBusy(false);
    }
  };

  const togglePromo = async (p: Promo) => {
    const res = await fetch("/api/admin/promos", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: p.id, active: !p.active }),
    });
    if (res.ok) load();
    else setMsg({ type: "error", text: "Could not update the code." });
  };

  const createGifts = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setNewCodes([]);
    try {
      const res = await fetch("/api/admin/gift-cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: gAmount,
          quantity: gQty,
          recipientEmail: gEmail,
          expiresAt: endOfDayISO(gExpires),
          note: gNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "error", text: data.message || "Could not create the gift cards." });
      } else {
        setNewCodes((data.cards || []).map((c: Gift) => c.code));
        setMsg({ type: "ok", text: `${data.cards.length} gift card(s) created.` });
        setGAmount("");
        setGQty("1");
        setGEmail("");
        setGExpires("");
        setGNote("");
        load();
      }
    } catch {
      setMsg({ type: "error", text: "Connection error." });
    } finally {
      setBusy(false);
    }
  };

  const voidGift = async (g: Gift) => {
    if (!confirm(`Void gift card ${g.code}? This cannot be undone.`)) return;
    const res = await fetch("/api/admin/gift-cards", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: g.id }),
    });
    const data = await res.json();
    if (res.ok) load();
    else setMsg({ type: "error", text: data.message || "Could not void the gift card." });
  };

  const promoValueText = (p: Promo) =>
    p.discountType === "PERCENT"
      ? `${p.value}%${p.maxDiscount ? ` (max ${money(p.maxDiscount)})` : ""}`
      : money(p.value);

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold text-gray-900">Promo codes and gift cards</h1>
      <p className="text-sm text-gray-500 mb-6">
        A promo code lowers the price of a payment. A gift card adds balance to the client's wallet.
      </p>

      <div className="flex gap-2 mb-6">
        {(["promos", "gifts"] as const).map((t) => (
          <button
            key={t}
            onClick={() => {
              setTab(t);
              setMsg(null);
              setNewCodes([]);
            }}
            className={`px-4 py-2 rounded-lg text-sm font-bold border ${
              tab === t ? "bg-[#222b3c] text-white border-[#222b3c]" : "bg-white text-gray-700 border-gray-300"
            }`}
          >
            {t === "promos" ? "Promo codes" : "Gift cards"}
          </button>
        ))}
      </div>

      {msg && (
        <div
          className={`mb-4 px-4 py-3 rounded-lg text-sm font-semibold ${
            msg.type === "ok" ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"
          }`}
        >
          {msg.text}
        </div>
      )}

      {newCodes.length > 0 && (
        <div className="mb-6 bg-amber-50 border border-amber-200 rounded-xl p-4">
          <p className="text-xs font-bold text-amber-800 mb-2">Send this to the client:</p>
          <div className="flex flex-wrap gap-2">
            {newCodes.map((c) => (
              <button
                key={c}
                onClick={() => copy(c)}
                className="font-mono text-sm bg-white border border-amber-300 rounded-lg px-3 py-1.5 hover:bg-amber-100"
                title="Click to copy"
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      )}

      {tab === "promos" ? (
        <>
          <form onSubmit={createPromo} className="bg-white border border-gray-200 rounded-xl p-4 md:p-6 mb-8 shadow-sm">
            <h2 className="font-bold text-gray-900 mb-4">New promo code</h2>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className={labelCls}>Type</label>
                <select className={inputCls} value={pType} onChange={(e) => setPType(e.target.value as "FIXED" | "PERCENT")}>
                  <option value="FIXED">Fixed amount ($)</option>
                  <option value="PERCENT">Percentage (%)</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>{pType === "FIXED" ? "Discount ($)" : "Discount (%)"}</label>
                <input className={inputCls} type="number" step="0.01" min="0" required value={pValue} onChange={(e) => setPValue(e.target.value)} />
              </div>
              {pType === "PERCENT" && (
                <div>
                  <label className={labelCls}>Max discount ($, optional)</label>
                  <input className={inputCls} type="number" step="0.01" min="0" value={pMaxDiscount} onChange={(e) => setPMaxDiscount(e.target.value)} />
                </div>
              )}
              <div>
                <label className={labelCls}>Minimum purchase ($)</label>
                <input className={inputCls} type="number" step="0.01" min="0" placeholder="0" value={pMin} onChange={(e) => setPMin(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Only for this client (email, optional)</label>
                <input className={inputCls} type="email" placeholder="client@email.com" value={pEmail} onChange={(e) => setPEmail(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Total uses (blank = unlimited)</label>
                <input className={inputCls} type="number" min="1" value={pMaxUses} onChange={(e) => setPMaxUses(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Uses per client</label>
                <input className={inputCls} type="number" min="1" value={pPerUser} onChange={(e) => setPPerUser(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Expires on (optional)</label>
                <input className={inputCls} type="date" value={pExpires} onChange={(e) => setPExpires(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Code (blank = generate one)</label>
                <input className={`${inputCls} uppercase`} placeholder="AUTO" value={pCode} onChange={(e) => setPCode(e.target.value)} />
              </div>
              <div className="md:col-span-3">
                <label className={labelCls}>Internal note (optional)</label>
                <input className={inputCls} maxLength={200} value={pDesc} onChange={(e) => setPDesc(e.target.value)} />
              </div>
            </div>
            <button type="submit" disabled={busy} className={`${btnCls} mt-4`}>
              {busy ? "Creating..." : "Create code"}
            </button>
          </form>

          <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 text-gray-600 text-xs">
                <tr>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Discount</th>
                  <th className="px-4 py-3">For</th>
                  <th className="px-4 py-3">Used</th>
                  <th className="px-4 py-3">Min.</th>
                  <th className="px-4 py-3">Expires</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="text-gray-800">
                {loading && (
                  <tr><td className="px-4 py-6 text-gray-500" colSpan={7}>Loading...</td></tr>
                )}
                {!loading && promos.length === 0 && (
                  <tr><td className="px-4 py-6 text-gray-500" colSpan={7}>No promo codes yet. Create the first one above.</td></tr>
                )}
                {promos.map((p) => (
                  <tr key={p.id} className="border-t border-gray-100">
                    <td className="px-4 py-3">
                      <button onClick={() => copy(p.code)} className="font-mono font-bold hover:underline" title="Copy">
                        {p.code}
                      </button>
                      {p.description && <div className="text-xs text-gray-500">{p.description}</div>}
                    </td>
                    <td className="px-4 py-3">{promoValueText(p)}</td>
                    <td className="px-4 py-3">{p.assignedTo ? p.assignedTo.email : "Anyone"}</td>
                    <td className="px-4 py-3">
                      {p.usedCount}
                      {p.maxUses !== null ? ` / ${p.maxUses}` : ""}
                    </td>
                    <td className="px-4 py-3">{p.minPurchase > 0 ? money(p.minPurchase) : "—"}</td>
                    <td className="px-4 py-3">{fmtDate(p.expiresAt)}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => togglePromo(p)}
                        className={`px-3 py-1 rounded-full text-xs font-bold ${
                          p.active ? "bg-green-100 text-green-800" : "bg-gray-200 text-gray-600"
                        }`}
                      >
                        {p.active ? "Active" : "Disabled"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <form onSubmit={createGifts} className="bg-white border border-gray-200 rounded-xl p-4 md:p-6 mb-8 shadow-sm">
            <h2 className="font-bold text-gray-900 mb-4">New gift card</h2>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className={labelCls}>Amount ($)</label>
                <input className={inputCls} type="number" step="0.01" min="0" required value={gAmount} onChange={(e) => setGAmount(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>How many</label>
                <input className={inputCls} type="number" min="1" max="50" value={gQty} onChange={(e) => setGQty(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Recipient email (note only)</label>
                <input className={inputCls} type="email" value={gEmail} onChange={(e) => setGEmail(e.target.value)} />
              </div>
              <div>
                <label className={labelCls}>Expires on (optional)</label>
                <input className={inputCls} type="date" value={gExpires} onChange={(e) => setGExpires(e.target.value)} />
              </div>
              <div className="md:col-span-4">
                <label className={labelCls}>Internal note (optional)</label>
                <input className={inputCls} maxLength={200} value={gNote} onChange={(e) => setGNote(e.target.value)} />
              </div>
            </div>
            <button type="submit" disabled={busy} className={`${btnCls} mt-4`}>
              {busy ? "Creating..." : "Create gift card"}
            </button>
          </form>

          <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 text-gray-600 text-xs">
                <tr>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Redeemed by</th>
                  <th className="px-4 py-3">Expires</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="text-gray-800">
                {loading && (
                  <tr><td className="px-4 py-6 text-gray-500" colSpan={6}>Loading...</td></tr>
                )}
                {!loading && gifts.length === 0 && (
                  <tr><td className="px-4 py-6 text-gray-500" colSpan={6}>No gift cards yet. Create the first one above.</td></tr>
                )}
                {gifts.map((g) => (
                  <tr key={g.id} className="border-t border-gray-100">
                    <td className="px-4 py-3">
                      <button onClick={() => copy(g.code)} className="font-mono font-bold hover:underline" title="Copy">
                        {g.code}
                      </button>
                      {(g.note || g.recipientEmail) && (
                        <div className="text-xs text-gray-500">{[g.note, g.recipientEmail].filter(Boolean).join(" · ")}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">{money(g.amount)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold ${
                          g.status === "ACTIVE"
                            ? "bg-green-100 text-green-800"
                            : g.status === "REDEEMED"
                            ? "bg-blue-100 text-blue-800"
                            : "bg-gray-200 text-gray-600"
                        }`}
                      >
                        {g.status === "ACTIVE" ? "Active" : g.status === "REDEEMED" ? "Redeemed" : "Void"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {g.redeemedBy ? `${g.redeemedBy.email} (${fmtDate(g.redeemedAt)})` : "—"}
                    </td>
                    <td className="px-4 py-3">{fmtDate(g.expiresAt)}</td>
                    <td className="px-4 py-3 text-right">
                      {g.status === "ACTIVE" && (
                        <button onClick={() => voidGift(g)} className="text-xs font-bold text-red-600 hover:underline">
                          Void
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}