import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Límite de intentos por usuario (mejor esfuerzo; en serverless es por instancia).
// La protección real contra adivinar códigos es que son largos y aleatorios.
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 10;
const WINDOW_MS = 10 * 60 * 1000;

function tooManyAttempts(userId: string): boolean {
  const now = Date.now();
  const entry = attempts.get(userId);
  if (!entry || entry.resetAt < now) {
    attempts.set(userId, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_ATTEMPTS;
}

export async function POST(req: Request) {
  try {
    const { getSessionUser, checkPromo, getCurrentTenantId } = await import('@/lib/promo');

    const user = await getSessionUser(req);
    if (!user) return NextResponse.json({ ok: false, reason: 'Unauthorized' }, { status: 401 });

    if (tooManyAttempts(user.id)) {
      return NextResponse.json(
        { ok: false, reason: 'Too many attempts. Try again in a few minutes.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const tenantId = await getCurrentTenantId();

    const result = await checkPromo({
      code: String(body?.code ?? ''),
      userId: user.id,
      subtotal: Number(body?.subtotal) || 0,
      tenantId,
    });

    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (error: any) {
    console.error('Error validating promo:', error);
    return NextResponse.json({ ok: false, reason: 'Could not validate the code.' }, { status: 500 });
  }
}