import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// Cierra una sesión cuyo usuario ya no existe o fue eliminado (cookie válida, pero sin cuenta).
// Evita el bucle login <-> dashboard entre el middleware y la página.
export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('locale') || 'en';
  const locale = /^[a-z]{2}$/.test(raw) ? raw : 'en';
  const res = NextResponse.redirect(new URL(`/${locale}/login-cliente`, req.url));
  for (const c of req.cookies.getAll()) {
    if (/(authjs|next-auth)\.session-token/.test(c.name)) {
      res.cookies.set(c.name, '', { maxAge: 0, path: '/', secure: c.name.startsWith('__Secure-') });
    }
  }
  return res;
}
