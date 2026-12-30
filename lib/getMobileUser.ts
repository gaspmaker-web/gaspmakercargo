import { jwtVerify } from 'jose';

export async function getMobileUser(req: Request): Promise<{ id: string; email: string; name: string; role: string } | null> {
  try {
    const authHeader = req.headers.get('authorization') || req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7);
    const secret = new TextEncoder().encode(process.env.NEXTAUTH_SECRET || 'secret');
    const { payload } = await jwtVerify(token, secret);
    if (!payload.id) return null;

    // The token is only proof of identity at login time. Re-check the account
    // so deleted (anonymized) users cannot keep using an old token.
    const prisma = (await import('@/lib/prisma')).default;
    const user = await prisma.user.findUnique({
      where: { id: payload.id as string },
      select: { id: true, email: true, name: true, role: true },
    });
    if (!user || user.role === 'DELETED') return null;

    return { id: user.id, email: user.email as string, name: user.name as string, role: user.role as string };
  } catch (e) {
    console.error('[getMobileUser] JWT error:', e instanceof Error ? e.message : 'unknown');
    return null;
  }
}
