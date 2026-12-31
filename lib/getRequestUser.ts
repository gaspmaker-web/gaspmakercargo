import { getMobileUser } from '@/lib/getMobileUser';

export type RequestUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  via: 'session' | 'bearer';
};

// Una sola puerta de autenticación para web (sesión) y app (Bearer).
// Siempre vuelve a comprobar la cuenta en la base de datos y rechaza las eliminadas.
export async function getRequestUser(req: Request): Promise<RequestUser | null> {
  const { auth } = await import('@/auth');
  const session = await auth();

  if (session?.user?.id) {
    const prisma = (await import('@/lib/prisma')).default;
    const u = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { id: true, email: true, name: true, role: true },
    });
    if (!u || u.role === 'DELETED') return null;
    return { id: u.id, email: (u.email || '') as string, name: (u.name || '') as string, role: u.role as string, via: 'session' };
  }

  const mobile = await getMobileUser(req);
  return mobile ? { ...mobile, via: 'bearer' } : null;
}
