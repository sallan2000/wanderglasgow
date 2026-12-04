import { createPhotoOperation, supabase } from './attraction-store';
import { ATTRACTION_IMAGE_BUCKET } from './attraction-image';

export type CategoryPhoto = { name: string; image_key: string | null; image_alt: string | null; image_credit: string | null; image_version: string };
type Scoped = Awaited<ReturnType<ReturnType<typeof createPhotoOperation>['client']>>;
const columns = 'name,image_key,image_alt,image_credit,image_version';
export const CATEGORY_IMAGE_KEY = /^categories\/[0-9a-f]{64}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

function fail(error: { code?: string; message?: string }): never {
  if (['42703', 'PGRST204'].includes(error.code ?? '') || /image_(key|alt|credit|version)/i.test(error.message ?? ''))
    throw new Error('Category photos need the latest category database upgrade. Run category-images-upgrade.sql, then retry.');
  throw new Error('Category photo request failed. Check your connection and administrator permissions, then retry.');
}
function checked(data: unknown): CategoryPhoto {
  const row = data as CategoryPhoto | null;
  if (!row || typeof row.name !== 'string' || typeof row.image_version !== 'string' || !row.image_version ||
      (row.image_key !== null && (typeof row.image_key !== 'string' || !CATEGORY_IMAGE_KEY.test(row.image_key))) ||
      (row.image_alt !== null && typeof row.image_alt !== 'string') || (row.image_credit !== null && typeof row.image_credit !== 'string'))
    throw new Error('Category photo data is unavailable or invalid. Refresh and check the database upgrade.');
  return row;
}
export function categoryPhotoOperation(expectedUserId?: string) {
  return createPhotoOperation(expectedUserId);
}
export async function loadCategoryPhoto(name: string, scoped: Scoped): Promise<CategoryPhoto> {
  const { data, error } = await scoped.from('glasgow_attraction_categories').select(columns).eq('name', name).maybeSingle();
  if (error) fail(error);
  return checked(data);
}
export async function saveCategoryPhoto(current: CategoryPhoto, image: { key: string; alt: string; credit: string } | null, scoped: Scoped): Promise<CategoryPhoto> {
  if (image && (!CATEGORY_IMAGE_KEY.test(image.key) || !image.alt.trim() || image.alt.trim().length > 250 || image.credit.trim().length > 500)) throw new Error('Enter alternative text (up to 250 characters) and an optional credit (up to 500 characters).');
  const { data, error } = await scoped.from('glasgow_attraction_categories').update({ image_key: image?.key ?? null, image_alt: image?.alt.trim() ?? null, image_credit: image?.credit.trim() || null }).eq('name', current.name).eq('image_version', current.image_version).select(columns).maybeSingle();
  if (error) fail(error);
  if (!data) throw new Error('This category changed or is no longer available.');
  return checked(data);
}
export async function categoryImageKey(name: string, extension: 'jpg' | 'png' | 'webp') {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `categories/${hash}/${crypto.randomUUID()}.${extension}`;
}
export function categoryPhotoUrl(key: string) {
  return supabase && CATEGORY_IMAGE_KEY.test(key) ? supabase.storage.from(ATTRACTION_IMAGE_BUCKET).getPublicUrl(key).data.publicUrl : '';
}
