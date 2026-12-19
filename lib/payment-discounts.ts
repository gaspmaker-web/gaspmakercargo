const round2 = (n: number) => Math.round(n * 100) / 100;

export type DiscountScope = 'SHIPPING' | 'PICKUP' | 'SHOPPER' | 'ALL_DEBT' | 'STORAGE' | 'MAILBOX';

// Política: el saldo de la billetera vale en todos los pagos.
// Los códigos promocionales solo en los servicios con margen.
const PROMO_SCOPES: DiscountScope[] = ['SHIPPING', 'PICKUP', 'SHOPPER'];

export type DiscountResult =
  | {
      ok: true;
      subtotal: number;
      promoId: string;
      promoCode: string;
      promoDiscount: number;
      walletUsed: number;
      finalAmount: number;
      metadata: Record<string, string>;
    }
  | { ok: false; status: number; message: string };

/**
 * ANTES de cobrar: valida el código, lee el saldo real de la base y calcula el monto final.
 * Nada de lo que manda el cliente se acepta sin verificar.
 */
export async function computeDiscounts(opts: {
  userId: string;
  subtotal: number;
  promoCode?: string | null;
  useWallet?: boolean;
  scope: DiscountScope;
}): Promise<DiscountResult> {
  const prisma = (await import('@/lib/prisma')).default;

  const subtotal = round2(Number(opts.subtotal));
  if (!(subtotal > 0)) return { ok: false, status: 400, message: 'Invalid amount.' };

  let promoId = '';
  let promoCode = '';
  let promoDiscount = 0;

  if (opts.promoCode) {
    if (!PROMO_SCOPES.includes(opts.scope)) {
      return { ok: false, status: 400, message: 'Promo codes are not available for this payment.' };
    }
    const { checkPromo, getCurrentTenantId } = await import('@/lib/promo');
    const r = await checkPromo({
      code: String(opts.promoCode),
      userId: opts.userId,
      subtotal,
      tenantId: await getCurrentTenantId(),
    });
    if (!r.ok) {
      return { ok: false, status: 400, message: (r as { ok: false; reason: string }).reason };
    }
    promoId = r.promoId;
    promoCode = r.code;
    promoDiscount = round2(r.discount);
  }

  let walletUsed = 0;
  if (opts.useWallet === true) {
    const u = await prisma.user.findUnique({ where: { id: opts.userId }, select: { walletBalance: true } });
    const balance = Number(u?.walletBalance || 0);
    if (balance > 0) {
      walletUsed = round2(Math.max(0, Math.min(balance, subtotal - promoDiscount - 0.50)));
    }
  }

  const finalAmount = round2(subtotal - promoDiscount - walletUsed);

  return {
    ok: true,
    subtotal,
    promoId,
    promoCode,
    promoDiscount,
    walletUsed,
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
 * Quien la llama debe asegurar que se ejecuta UNA sola vez por pago (reclamo atómico del envío).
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