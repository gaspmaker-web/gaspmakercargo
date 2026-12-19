import { randomBytes } from 'crypto';

// Sin 0/O/1/I para que los códigos no se confundan al leerlos o dictarlos.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function normalizeCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
}

// 32 letras posibles y 256 % 32 === 0, así que no hay sesgo al usar el módulo.
export function generateCode(prefix: string, groups = 3, groupLen = 4): string {
  const bytes = randomBytes(groups * groupLen);
  const parts: string[] = [];
  for (let g = 0; g < groups; g++) {
    let part = '';
    for (let i = 0; i < groupLen; i++) {
      part += ALPHABET[bytes[g * groupLen + i] % ALPHABET.length];
    }
    parts.push(part);
  }
  return `${prefix}-${parts.join('-')}`;
}

export async function getSessionUser(req?: Request): Promise<{ id: string; role: string } | null> {
  const { auth } = await import('@/auth');
  const session = await auth();
  const u = session?.user as any;
  if (u?.id) return { id: String(u.id), role: String(u.role || '') };

  // App móvil: token Bearer
  if (req) {
    const { getMobileUser } = await import('@/lib/getMobileUser');
    const m = await getMobileUser(req);
    if (m?.id) return { id: String(m.id), role: String(m.role || '') };
  }
  return null;
}

export async function getCurrentTenantId(): Promise<string | null> {
  const prisma = (await import('@/lib/prisma')).default;
  const tenant = await prisma.tenant.findFirst({
    where: { slug: process.env.TENANT_SLUG || 'gaspmaker' },
    select: { id: true },
  });
  return tenant?.id || null;
}

export type PromoCheck =
  | { ok: true; promoId: string; code: string; discount: number; description: string | null }
  | { ok: false; reason: string };

const fail = (reason: string): PromoCheck => ({ ok: false, reason });
const GENERIC = 'Invalid or expired code.';

/**
 * Valida un código contra la base de datos y calcula el descuento.
 * Mensajes genéricos a propósito: no revelamos si un código existe pero es de otro cliente.
 */
export async function checkPromo(opts: {
  code: string;
  userId: string;
  subtotal: number;
  tenantId?: string | null;
}): Promise<PromoCheck> {
  const prisma = (await import('@/lib/prisma')).default;

  const code = normalizeCode(opts.code);
  if (!code) return fail('Enter a code.');

  const promo = await prisma.promoCode.findUnique({ where: { code } });
  if (!promo || !promo.active) return fail(GENERIC);
  if (opts.tenantId && promo.tenant_id && promo.tenant_id !== opts.tenantId) return fail(GENERIC);

  const now = new Date();
  if (promo.startsAt && promo.startsAt > now) return fail(GENERIC);
  if (promo.expiresAt && promo.expiresAt < now) return fail(GENERIC);
  if (promo.assignedUserId && promo.assignedUserId !== opts.userId) return fail(GENERIC);

  if (promo.maxUses !== null && promo.usedCount >= promo.maxUses) {
    return fail('This code has reached its usage limit.');
  }

  const userUses = await prisma.promoRedemption.count({
    where: { promoId: promo.id, userId: opts.userId },
  });
  if (userUses >= promo.perUserLimit) return fail('You have already used this code.');

  const subtotal = Number(opts.subtotal) || 0;
  if (subtotal < promo.minPurchase) {
    return fail(`Valid on purchases of $${promo.minPurchase.toFixed(2)} or more.`);
  }

  let discount = promo.discountType === 'PERCENT' ? (subtotal * promo.value) / 100 : promo.value;
  if (promo.discountType === 'PERCENT' && promo.maxDiscount) {
    discount = Math.min(discount, promo.maxDiscount);
  }
  // Stripe no cobra menos de $0.50: nunca dejamos el total por debajo de eso.
  discount = round2(Math.min(discount, Math.max(0, subtotal - 0.5)));
  if (discount <= 0) return fail(GENERIC);

  return { ok: true, promoId: promo.id, code: promo.code, discount, description: promo.description };
}

/**
 * Registra el uso de un código. Llamar SOLO después de que el cobro fue exitoso.
 * El límite de usos totales se protege con un update atómico (sin carreras).
 */
export async function recordRedemption(opts: {
  promoId: string;
  userId: string;
  amount: number;
  invoiceRef?: string | null;
}): Promise<void> {
  const prisma = (await import('@/lib/prisma')).default;

  await prisma.$transaction(async (tx) => {
    const promo = await tx.promoCode.findUnique({ where: { id: opts.promoId } });
    if (!promo) throw new Error('Promo not found');

    if (promo.maxUses !== null) {
      const upd = await tx.promoCode.updateMany({
        where: { id: promo.id, usedCount: { lt: promo.maxUses } },
        data: { usedCount: { increment: 1 } },
      });
      if (upd.count === 0) throw new Error('Promo usage limit reached');
    } else {
      await tx.promoCode.update({ where: { id: promo.id }, data: { usedCount: { increment: 1 } } });
    }

    await tx.promoRedemption.create({
      data: {
        promoId: opts.promoId,
        userId: opts.userId,
        amount: round2(opts.amount),
        invoiceRef: opts.invoiceRef ?? null,
      },
    });
  });
}