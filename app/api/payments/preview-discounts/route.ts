import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const SCOPES = ['SHIPPING', 'PICKUP', 'SHOPPER', 'ALL_DEBT', 'STORAGE', 'MAILBOX'];

export async function POST(req: Request) {
  try {
    const { getSessionUser } = await import('@/lib/promo');
    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ ok: false, message: 'Unauthorized' }, { status: 401 });

    const body = await req.json();
    const scope = SCOPES.includes(body?.scope) ? body.scope : 'SHIPPING';

    const { computeDiscounts } = await import('@/lib/payment-discounts');
    const result = await computeDiscounts({
      userId: user.id,
      subtotal: Number(body?.subtotal),
      promoCode: body?.promoCode || null,
      useWallet: body?.useWallet === true,
      scope,
      feeIncluded: body?.feeIncluded === true,
    });

    if (!result.ok) {
      const err = result as { ok: false; status: number; message: string };
      return NextResponse.json({ ok: false, message: err.message }, { status: err.status });
    }

    return NextResponse.json({
      ok: true,
      subtotal: result.subtotal,
      net: result.net,
      promoCode: result.promoCode,
      promoDiscount: result.promoDiscount,
      walletUsed: result.walletUsed,
      feeAmount: result.feeAmount,
      finalAmount: result.finalAmount,
    });
  } catch (error: any) {
    console.error('❌ preview-discounts:', error);
    return NextResponse.json({ ok: false, message: 'Server error' }, { status: 500 });
  }
}