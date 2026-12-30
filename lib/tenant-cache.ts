// lib/tenant-cache.ts
// 🏢 CARGOOS: Tenant cache con Upstash Redis
// Evita queries a Supabase en cada request. Las claves llevan el id de la base
// de datos, así desarrollo y producción no se pisan aunque compartan Redis.

import { Redis } from '@upstash/redis';
import prisma from '@/lib/prisma';
import { nsKey } from '@/lib/cache-namespace';

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
});

const CACHE_TTL = 300; // 5 minutos

export async function getTenantId(slug: string): Promise<string | null> {
  const key = nsKey(`tenant:${slug}`);

  // 1. Cache. Si Redis falla se sigue con la base de datos, nunca con un id escrito a mano.
  try {
    const cached = await redis.get<string>(key);
    if (cached) return cached;
  } catch (error) {
    console.error('Error leyendo el cache del tenant:', error);
  }

  // 2. Base de datos
  try {
    const tenant = await prisma.tenant.findFirst({
      where: { slug },
      select: { id: true },
    });
    if (!tenant) return null;

    try {
      await redis.set(key, tenant.id, { ex: CACHE_TTL });
    } catch (error) {
      console.error('Error guardando el cache del tenant:', error);
    }
    return tenant.id;
  } catch (error) {
    console.error('Error buscando el tenant en la base de datos:', error);
    return null;
  }
}
