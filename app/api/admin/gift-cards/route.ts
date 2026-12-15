import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

async function requireAdmin() {
  const { getSessionUser } = await import('@/lib/promo');
  const user = await getSessionUser();
  if (!user || user.role !== 'ADMIN') return null;
  return user;
}

export async function GET() {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ message: 'No autorizado.' }, { status: 401 });

    const prisma = (await import('@/lib/prisma')).default;
    const { getCurrentTenantId } = await import('@/lib/promo');
    const tenantId = await getCurrentTenantId();

    const cards = await prisma.giftCard.findMany({
      where: tenantId ? { tenant_id: tenantId } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    const ids = Array.from(new Set(cards.map((c) => c.redeemedById).filter(Boolean))) as string[];
    const users = ids.length
      ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } })
      : [];
    const byId = new Map(users.map((u) => [u.id, u]));

    return NextResponse.json({
      cards: cards.map((c) => ({
        ...c,
        redeemedBy: c.redeemedById ? byId.get(c.redeemedById) ?? null : null,
      })),
    });
  } catch (error: any) {
    console.error('Error listing gift cards:', error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ message: 'No autorizado.' }, { status: 401 });

    const prisma = (await import('@/lib/prisma')).default;
    const { generateCode, round2, getCurrentTenantId } = await import('@/lib/promo');
    const tenantId = await getCurrentTenantId();

    const body = await req.json();
    const amount = Number(body.amount);
    if (!(amount > 0) || amount > 5000) {
      return NextResponse.json({ message: 'Amount must be between $0.01 and $5,000.' }, { status: 400 });
    }

    const quantity = Math.min(50, Math.max(1, Math.floor(Number(body.quantity) || 1)));

    let expiresAt: Date | null = null;
    if (body.expiresAt) {
      expiresAt = new Date(body.expiresAt);
      if (isNaN(expiresAt.getTime())) {
        return NextResponse.json({ message: 'Invalid expiration date.' }, { status: 400 });
      }
    }

    const created: any[] = [];
    for (let i = 0; i < quantity; i++) {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const card = await prisma.giftCard.create({
            data: {
              tenant_id: tenantId,
              code: generateCode('GIFT', 3, 4),
              amount: round2(amount),
              note: body.note ? String(body.note).slice(0, 200) : null,
              recipientEmail: body.recipientEmail ? String(body.recipientEmail).trim().toLowerCase() : null,
              expiresAt,
              createdById: admin.id,
            },
          });
          created.push(card);
          break;
        } catch (e: any) {
          if (e?.code === 'P2002') continue;
          throw e;
        }
      }
    }

    return NextResponse.json({ success: true, cards: created });
  } catch (error: any) {
    console.error('Error creating gift cards:', error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ message: 'No autorizado.' }, { status: 401 });

    const prisma = (await import('@/lib/prisma')).default;
    const { id } = await req.json();
    if (!id) return NextResponse.json({ message: 'Missing id.' }, { status: 400 });

    // Solo se puede anular una tarjeta que todavía no fue canjeada.
    const res = await prisma.giftCard.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: 'VOID' },
    });
    if (res.count === 0) {
      return NextResponse.json({ message: 'Only active gift cards can be voided.' }, { status: 409 });
    }
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error voiding gift card:', error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}