import { deleteFromR2ByUrl } from './r2-delete';
import { isCloudinaryUrl, deleteFromCloudinaryByUrl } from './cloudinary-delete';

export async function deleteStoredFile(url?: string | null): Promise<boolean> {
  if (!url) return true;
  if (isCloudinaryUrl(url)) return deleteFromCloudinaryByUrl(url);
  return deleteFromR2ByUrl(url);
}