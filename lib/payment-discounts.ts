const round2 = (n: number) => Math.round(n * 100) / 100;

export type DiscountScope = 'SHIPPING' | 'PICKUP' | 'SHOPPER' | 'ALL_DEBT' | 'STORAGE' | 'MAILBOX';

// Política: el saldo de la billetera vale en todos los pagos.
// Los códigos promocionales solo en los servicios con margen.
const PROMO_SCOPES: DiscountScope[] = ['SHIPPING', 'PICKUP', 'SHOPPER'];

// Límite de intentos fallidos de código (en memoria, por instancia del servidor)
const failedAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_FAILED = 10;
const WINDOW_MS = 10 * 60 * 1000;

function isBlocked(userId: string): boolean {
  const e = failedAttempts.get(userId);
  if (!e) return false;
  if (Date.now() > e.resetAt) { failedAttempts.delete(userId); return false; }
  return e.count >= MAX_FAILED;
}
function registerFailure(userId: string) {
  const now = Date.now();
  const e = failedAttempts.get(userId);
  if (!e || now > e.resetAt) failedAttempts.set(userId, { count: 1, resetAt: now + WINDOW_MS });
  else e.count += 1;
}

export type DiscountResult =
  | {
      ok: true;
      subtotal: number;      // monto original recibido
      net: number;           // monto sin cargo de procesamiento
      promoId: string;
      promoCode: string;
      promoDiscount: number;
      walletUsed: number;
      feeAmount: number;     // cargo de procesamiento sobre lo que va a la tarjeta
      finalAmount: number;   // lo que se cobra en Stripe
      metadata: Record<string, string>;
    }
  | { ok: false; status: number; message: string };

async function getPricingContext(userId: string, needsFee: boolean):
  Promise<
    | { ok: true; pct: number; fixed: number; balance: number }
    | { ok: false; status: number; message: string }
  > {
  const prisma = (await import('@/lib/prisma')).default;

  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { planType: true, walletBalance: true },
  });
  const isVip = u?.planType === 'VIP_WHOLESALE';
  const balance = Number(u?.walletBalance || 0);

  // Sin cargo incluido no se usan tarifas de procesamiento
  if (!needsFee) return { ok: true, pct: 0, fixed: 0, balance };

  // Las tarifas salen solo de la base. Si falta una, se detiene y se nombra.
  const missing: string[] = [];
  let pct = 0;
  let fixed = 0;
  try {
    const { getCurrentTenantId } = await import('@/lib/promo');
    const { getTenantRate } = await import('@/lib/tenant-rates');
    const tenantId = await getCurrentTenantId();
    if (!tenantId) {
      return { ok: false, status: 500, message: 'Tenant not resolved.' };
    }

    const read = async (concept: string): Promise<number | null> => {
      const v = await getTenantRate(tenantId, concept);
      const n = v === undefined || v === null ? NaN : Number(v);
      if (!Number.isFinite(n)) {
        missing.push(concept);
        return null;
      }
      return n;
    };

    if (isVip) {
      pct = (await read('processing_fee_vip_pct')) ?? 0;
      fixed = 0; // VIP nunca paga el cargo fijo
    } else {
      pct = (await read('processing_fee_pct')) ?? 0;
      fixed = (await read('stripe_fixed_fee')) ?? 0;
    }
  } catch (e) {
    console.error('payment-discounts: no se pudieron leer las tarifas', e);
    return { ok: false, status: 500, message: 'Could not read rates.' };
  }

  if (missing.length > 0) {
    console.error(`payment-discounts: faltan tarifas (${missing.join(', ')})`);
    return { ok: false, status: 500, message: `Missing rate(s): ${missing.join(', ')}` };
  }

  return { ok: true, pct, fixed, balance };
}

/**
 * ANTES de cobrar: valida el código, lee el saldo real de la base y calcula el monto final.
 * feeIncluded=true: el subtotal ya trae el cargo de procesamiento adentro (caso de la app);
 * el descuento se aplica al neto y el cargo se recalcula sobre lo que queda en la tarjeta.
 */
export async function computeDiscounts(opts: {
  userId: string;
  subtotal: number;
  promoCode?: string | null;
  useWallet?: boolean;
  scope: DiscountScope;
  feeIncluded?: boolean;
}): Promise<DiscountResult> {
  const subtotal = round2(Number(opts.subtotal));
  if (!(subtotal > 0)) return { ok: false, status: 400, message: 'Invalid amount.' };

  const feeIncluded = opts.feeIncluded === true;
     const ctx = await getPricingContext(opts.userId, feeIncluded);
  if (!ctx.ok) {
    const err = ctx as { ok: false; status: number; message: string };
    return { ok: false, status: err.status, message: err.message };
  }
  const { pct, fixed, balance } = ctx as { ok: true; pct: number; fixed: number; balance: number };

  const net = feeIncluded ? round2(subtotal * (1 - pct) - fixed) : subtotal;
  if (!(net > 0)) return { ok: false, status: 400, message: 'Invalid amount.' };

  let promoId = '';
  let promoCode = '';
  let promoDiscount = 0;

  if (opts.promoCode) {
    if (!PROMO_SCOPES.includes(opts.scope)) {
      return { ok: false, status: 400, message: 'Promo codes are not available for this payment.' };
    }
    if (isBlocked(opts.userId)) {
      return { ok: false, status: 429, message: 'Too many attempts. Try again in a few minutes.' };
    }
    const { checkPromo, getCurrentTenantId } = await import('@/lib/promo');
    const r = await checkPromo({
      code: String(opts.promoCode),
      userId: opts.userId,
      subtotal: net,
      tenantId: await getCurrentTenantId(),
    });
    if (!r.ok) {
      registerFailure(opts.userId);
      return { ok: false, status: 400, message: (r as { ok: false; reason: string }).reason };
    }
    promoId = r.promoId;
    promoCode = r.code;
    promoDiscount = round2(r.discount);
  }

  // Neto mínimo que deja un cobro de al menos $0.50 en Stripe
  const minNet = feeIncluded ? round2(Math.max(0, 0.50 * (1 - pct) - fixed)) : 0.50;

  let walletUsed = 0;
  if (opts.useWallet === true && balance > 0) {
    walletUsed = round2(Math.max(0, Math.min(balance, net - promoDiscount - minNet)));
  }

  const remainingNet = round2(net - promoDiscount - walletUsed);

  let finalAmount: number;
  if (promoDiscount === 0 && walletUsed === 0) {
    finalAmount = subtotal; // sin descuentos: exactamente el monto original
  } else if (feeIncluded) {
    finalAmount = round2((remainingNet + fixed) / (1 - pct));
    if (finalAmount < 0.5) finalAmount = 0.5;
  } else {
    finalAmount = remainingNet;
  }

  const feeAmount = feeIncluded ? round2(Math.max(0, finalAmount - remainingNet)) : 0;

  return {
    ok: true,
    subtotal,
    net,
    promoId,
    promoCode,
    promoDiscount,
    walletUsed,
    feeAmount,
    finalAmount,
    metadata: {
      promoId,
      promoCode,
      promoDiscount: String(promoDiscount),
      walletUsed: String(walletUsed),
      amountCharged: String(finalAmount),
    },
  };
}

/**
 * DESPUÉS de confirmar el pago en Stripe: resta el saldo (con historial) y registra el canje.
 * Quien la llama debe asegurar que se ejecuta UNA sola vez por pago (reclamo atómico).
 */
export async function settleDiscounts(opts: {
  userId: string;
  paymentIntentId: string;
  metadata: Record<string, string>;
  type: string;
  note: string;
}): Promise<void> {
  const prisma = (await import('@/lib/prisma')).default;

  const walletUsed = Number(opts.metadata.walletUsed || 0);
  if (walletUsed > 0) {
    await prisma.$transaction(async (tx) => {
      const dec = await tx.user.updateMany({
        where: { id: opts.userId, walletBalance: { gte: walletUsed } },
        data: { walletBalance: { decrement: walletUsed } },
      });
      if (dec.count === 0) {
        console.error(`⚠️ settleDiscounts: saldo insuficiente al confirmar. user=${opts.userId} pi=${opts.paymentIntentId} walletUsed=${walletUsed}`);
        return;
      }
      await tx.walletTransaction.create({
        data: {
          userId: opts.userId,
          amount: -walletUsed,
          type: opts.type,
          reference: opts.paymentIntentId,
          note: opts.note,
        },
      });
    });
  }

  if (opts.metadata.promoId) {
    try {
      const { recordRedemption } = await import('@/lib/promo');
      await recordRedemption({
        promoId: opts.metadata.promoId,
        userId: opts.userId,
        amount: Number(opts.metadata.promoDiscount || 0),
        invoiceRef: opts.paymentIntentId,
      });
    } catch (promoErr) {
      console.error('⚠️ Cobro exitoso pero no se pudo registrar el promo code:', promoErr);
    }
  }
}