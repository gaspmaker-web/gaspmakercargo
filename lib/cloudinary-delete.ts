import crypto from 'crypto';

export function isCloudinaryUrl(url: string): boolean {
  return url.startsWith('https://res.cloudinary.com/');
}

// Borra un archivo de Cloudinary a partir de su URL.
// Devuelve false si el servidor no tiene credenciales o la URL no se reconoce.
export async function deleteFromCloudinaryByUrl(url: string): Promise<boolean> {
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!apiKey || !apiSecret) return false;

  const match = url.match(/^https:\/\/res\.cloudinary\.com\/([^/]+)\/(image|raw|video)\/upload\/(.+)$/);
  if (!match) return false;
  const [, cloud, resourceType, rest] = match;

  const withoutVersion = rest.split('?')[0].replace(/^(?:.*?\/)?v\d+\//, '');
  const publicId = decodeURIComponent(
    resourceType === 'raw' ? withoutVersion : withoutVersion.replace(/\.[^/.]+$/, ''),
  );

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHash('sha1')
    .update(`public_id=${publicId}&timestamp=${timestamp}${apiSecret}`)
    .digest('hex');

  const form = new URLSearchParams({
    public_id: publicId,
    timestamp: String(timestamp),
    api_key: apiKey,
    signature,
  });
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/${resourceType}/destroy`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  return res.ok && (data.result === 'ok' || data.result === 'not found');
}