import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

type RedeemResult = { ok: true; amount: number } | { ok: false; reason: string };

export async function POST(req: Request) {
  try {
    const prisma = (await import('@/lib/prisma')).default;
    const { getSessionUser, normalizeCode, getCurrentTenantId } = await import('@/lib/promo');

    const user = await getSessionUser();
    if (!user) return NextResponse.json({ ok: false, reason: 'Unauthorized' }, { status: 401 });

    const { code } = await req.json();
    const normalized = normalizeCode(code);
    if (!normalized) {
      return NextResponse.json({ ok: false, reason: 'Enter a gift card code.' }, { status: 400 });
    }

    const tenantId = await getCurrentTenantId();

    const result: RedeemResult = await prisma.$transaction(async (tx) => {
      const card = await tx.giftCard.findUnique({ where: { code: normalized } });
      if (!card) return { ok: false, reason: 'Invalid gift card code.' };
      if (tenantId && card.tenant_id && card.tenant_id !== tenantId) {
        return { ok: false, reason: 'Invalid gift card code.' };
      }
      if (card.status !== 'ACTIVE') {
        return { ok: false, reason: 'This gift card was already used or is no longer valid.' };
      }
      if (card.expiresAt && card.expiresAt < new Date()) {
        return { ok: false, reason: 'This gift card has expired.' };
      }

      // Reclamo atómico: si dos personas lo canjean a la vez, solo una gana.
      const claimed = await tx.giftCard.updateMany({
        where: { id: card.id, status: 'ACTIVE' },
        data: { status: 'REDEEMED', redeemedById: user.id, redeemedAt: new Date() },
      });
      if (claimed.count === 0) {
        return { ok: false, reason: 'This gift card was already used or is no longer valid.' };
      }

      await tx.user.update({
        where: { id: user.id },
        data: { walletBalance: { increment: card.amount } },
      });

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
    return NextResponse.json({ ok: false, reason: 'Could not redeem the gift card.' }, { status: 500 });
  }
}