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

    const promos = await prisma.promoCode.findMany({
      where: tenantId ? { tenant_id: tenantId } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    const ids = Array.from(new Set(promos.map((p) => p.assignedUserId).filter(Boolean))) as string[];
    const users = ids.length
      ? await prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, email: true, name: true },
        })
      : [];
    const byId = new Map(users.map((u) => [u.id, u]));

    return NextResponse.json({
      promos: promos.map((p) => ({
        ...p,
        assignedTo: p.assignedUserId ? byId.get(p.assignedUserId) ?? null : null,
      })),
    });
  } catch (error: any) {
    console.error('Error listing promos:', error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ message: 'No autorizado.' }, { status: 401 });

    const prisma = (await import('@/lib/prisma')).default;
    const { generateCode, normalizeCode, round2, getCurrentTenantId } = await import('@/lib/promo');
    const tenantId = await getCurrentTenantId();

    const body = await req.json();

    const discountType = body.discountType === 'PERCENT' ? 'PERCENT' : 'FIXED';
    const value = Number(body.value);
    if (!(value > 0)) {
      return NextResponse.json({ message: 'The discount value must be greater than 0.' }, { status: 400 });
    }
    if (discountType === 'PERCENT' && value > 100) {
      return NextResponse.json({ message: 'A percentage cannot be more than 100.' }, { status: 400 });
    }

    const toNumberOrNull = (v: any) => (v === '' || v === null || v === undefined ? null : Number(v));
    const maxUses = toNumberOrNull(body.maxUses);
    const maxDiscount = toNumberOrNull(body.maxDiscount);
    const minPurchase = Number(body.minPurchase) || 0;
    const perUserLimit = Math.max(1, Number(body.perUserLimit) || 1);

    if (maxUses !== null && !(maxUses >= 1)) {
      return NextResponse.json({ message: 'Max uses must be at least 1.' }, { status: 400 });
    }

    const parseDate = (v: any) => {
      if (!v) return null;
      const d = new Date(v);
      return isNaN(d.getTime()) ? null : d;
    };
    const startsAt = parseDate(body.startsAt);
    const expiresAt = parseDate(body.expiresAt);
    if (body.expiresAt && !expiresAt) {
      return NextResponse.json({ message: 'Invalid expiration date.' }, { status: 400 });
    }

    // Código para un cliente específico: se busca por email.
    let assignedUserId: string | null = null;
    const assignedEmail = String(body.assignedEmail || '').trim().toLowerCase();
    if (assignedEmail) {
      const target = await prisma.user.findUnique({ where: { email: assignedEmail }, select: { id: true } });
      if (!target) {
        return NextResponse.json({ message: `No client found with email ${assignedEmail}.` }, { status: 404 });
      }
      assignedUserId = target.id;
    }

    const customCode = normalizeCode(body.code);
    const data = {
      tenant_id: tenantId,
      description: body.description ? String(body.description).slice(0, 200) : null,
      discountType,
      value: round2(value),
      maxDiscount: maxDiscount && maxDiscount > 0 ? round2(maxDiscount) : null,
      minPurchase: round2(minPurchase),
      maxUses,
      perUserLimit,
      assignedUserId,
      startsAt,
      expiresAt,
      createdById: admin.id,
    };

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = customCode || generateCode('GMC', 2, 4);
      try {
        const created = await prisma.promoCode.create({ data: { ...data, code } });
        return NextResponse.json({ success: true, promo: created });
      } catch (e: any) {
        if (e?.code === 'P2002') {
          if (customCode) {
            return NextResponse.json({ message: `The code ${customCode} already exists.` }, { status: 409 });
          }
          continue; // colisión de un código autogenerado: reintentar
        }
        throw e;
      }
    }
    return NextResponse.json({ message: 'Could not generate a unique code. Try again.' }, { status: 500 });
  } catch (error: any) {
    console.error('Error creating promo:', error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const admin = await requireAdmin();
    if (!admin) return NextResponse.json({ message: 'No autorizado.' }, { status: 401 });

    const prisma = (await import('@/lib/prisma')).default;
    const { id, active } = await req.json();
    if (!id || typeof active !== 'boolean') {
      return NextResponse.json({ message: 'Missing id or active flag.' }, { status: 400 });
    }

    const updated = await prisma.promoCode.update({ where: { id }, data: { active } });
    return NextResponse.json({ success: true, promo: updated });
  } catch (error: any) {
    console.error('Error updating promo:', error);
    return NextResponse.json({ message: error.message }, { status: 500 });
  }
}