import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

type RedeemResult =
  | { ok: true; amount: number }
  | { ok: false; code: 'INVALID' | 'USED' | 'EXPIRED' };

export async function POST(req: Request) {
  try {
    const prisma = (await import('@/lib/prisma')).default;
    const { getSessionUser, normalizeCode, getCurrentTenantId } = await import('@/lib/promo');
    const { creditWallet } = await import('@/lib/wallet');

    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ ok: false, code: 'UNAUTHORIZED' }, { status: 401 });

    const { code } = await req.json();
    const normalized = normalizeCode(code);
    if (!normalized) {
      return NextResponse.json({ ok: false, code: 'EMPTY' }, { status: 400 });
    }

    const tenantId = await getCurrentTenantId();

    const result: RedeemResult = await prisma.$transaction(async (tx) => {
      const card = await tx.giftCard.findUnique({ where: { code: normalized } });
      if (!card) return { ok: false, code: 'INVALID' };
      if (tenantId && card.tenant_id && card.tenant_id !== tenantId) {
        return { ok: false, code: 'INVALID' };
      }
      if (card.status !== 'ACTIVE') {
        return { ok: false, code: 'USED' };
      }
      if (card.expiresAt && card.expiresAt < new Date()) {
        return { ok: false, code: 'EXPIRED' };
      }

      // Reclamo atómico: si dos personas lo canjean a la vez, solo una gana.
      const claimed = await tx.giftCard.updateMany({
        where: { id: card.id, status: 'ACTIVE' },
        data: { status: 'REDEEMED', redeemedById: user.id, redeemedAt: new Date() },
      });
      if (claimed.count === 0) {
        return { ok: false, code: 'USED' };
      }

      // Suma redondeada a centavos (evita decimales flotantes en el saldo)
      await creditWallet(tx, user.id, Number(card.amount));

      await tx.walletTransaction.create({
        data: {
          userId: user.id,
          amount: card.amount,
          type: 'GIFT_CARD',
          reference: card.id,
          note: `Gift card ${card.code.slice(0, 4)}...${card.code.slice(-4)}`,
        },
      });

      return { ok: true, amount: card.amount };
    });

    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (error: any) {
    console.error('Error redeeming gift card:', error);
    return NextResponse.json({ ok: false, code: 'ERROR' }, { status: 500 });
  }
}