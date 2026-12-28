import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { r2Client, R2_BUCKET, R2_PUBLIC_URL } from './r2';

// Borra un archivo de R2 a partir de su URL pública.
// Devuelve false si la URL no es de nuestro almacenamiento (no se toca).
export async function deleteFromR2ByUrl(url?: string | null): Promise<boolean> {
  if (!url) return true;
  const prefix = `${R2_PUBLIC_URL}/`;
  if (!url.startsWith(prefix)) return false;
  const key = decodeURIComponent(url.slice(prefix.length).split('?')[0]);
  await r2Client.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: key }));
  return true;
}