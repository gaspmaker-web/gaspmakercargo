// lib/cache-namespace.ts
// Separa las claves de Redis por base de datos: desarrollo y producción pueden
// compartir el mismo Upstash sin pisarse el caché.

const hash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

const dbId = (() => {
  const url = process.env.DATABASE_URL || '';
  const ref = url.match(/postgres\.([a-z0-9]+)/)?.[1];
  return ref || hash(url.replace(/:\/\/[^@]*@/, '://'));
})();

export const nsKey = (key: string) => `db:${dbId}:${key}`;
