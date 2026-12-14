import { createClient } from '@supabase/supabase-js';
import { attractions, validateImageMetadata, validateStoredImageMetadata, type Attraction, type AttractionImage } from './attractions';
import { DEFAULT_CATEGORIES, type Theme } from './tours';
import { validateAccessDetails, type AccessState } from './access-details';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
// Capture this before the SDK consumes and clears the recovery URL.
export const initialPasswordRecovery = typeof window !== 'undefined' &&
  new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery';
export const supabase = url && key ? createClient(url, key, {
  auth: { storageKey: 'glasgow-walks-admin', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
}) : null;

// A photo operation never uses the shared client's mutable authentication for
// writes. A session transition aborts it; any request already sent remains
// subject to the server's authorization and cannot be rolled back here.
export function createPhotoOperation(expectedUserId?: string) {
  if (!supabase || !url || !key) throw new CatalogueError('Supabase is not configured.');
  let active = true, epoch = 0;
  let boundToken: string | undefined;
  const controller = new AbortController();
  const cancel = () => { active = false; controller.abort(); };
  const { data: listener } = supabase.auth.onAuthStateChange((event) => {
    if (event === 'INITIAL_SESSION') return;
    epoch++; cancel();
  });
  const assertActive = () => { if (!active) throw new DOMException('Photo operation cancelled because the session or editor changed.', 'AbortError'); };
  return {
    cancel,
    close() { cancel(); listener.subscription.unsubscribe(); },
    assertActive,
    async client() {
      const before = epoch;
      const { data, error } = await supabase!.auth.getSession();
      assertActive();
      if (error || !expectedUserId || !data.session?.access_token || data.session.user.id !== expectedUserId || epoch !== before) {
        cancel(); throw new DOMException('Photo operation cancelled because the session changed.', 'AbortError');
      }
      boundToken = data.session.access_token;
      const token = boundToken;
      return createClient(url!, key!, {
        accessToken: async () => { assertActive(); return token; },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { fetch: (input, init) => {
          assertActive();
          return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal });
        } },
      });
    },
  };
}

export type ManagedAttraction = Attraction & { published: boolean; updatedAt?: string };
export type AttractionInput = Omit<ManagedAttraction, 'id' | 'updatedAt' | 'images'> & { images?: AttractionImage[] };
type Row = {
  id: string; name: string; description: string; place: string; theme: Theme; categories?: Theme[];
  latitude: number; longitude: number; published: boolean; updated_at: string;
  step_free_access?: AccessState; accessible_toilet?: AccessState; seating?: AccessState; access_notes?: string;
  image_object_key?: string | null; image_alt?: string | null; image_credit?: string | null;
  images?: AttractionImage[] | null;
};

export class CatalogueError extends Error {
  constructor(message: string) { super(message); this.name = 'CatalogueError'; }
}
const missingSchema = (error: { code?: string }) => ['PGRST205', 'PGRST202', '42P01', '42883'].includes(error.code ?? '');
function fail(error: { code?: string; message?: string }): never {
  if (['PGRST204', '42703'].includes(error.code ?? '') && /\bimage_(object_key|alt|credit)\b/i.test(error.message ?? '')) {
    throw new CatalogueError('Attraction photos are not enabled yet. Run attraction-images-upgrade.sql in your Supabase SQL Editor, then refresh.');
  }
  if (['PGRST204', '42703'].includes(error.code ?? '') && /\bcategories\b/i.test(error.message ?? '')) {
    throw new CatalogueError('Multiple categories are not enabled yet. Run the updated categories-upgrade.sql in your Supabase SQL Editor, then refresh.');
  }
  if (['PGRST204', '42703'].includes(error.code ?? '')) throw new CatalogueError('Access details are not enabled yet. Run access-details-upgrade.sql in your Supabase SQL Editor, then try again.');
  if (missingSchema(error)) throw new CatalogueError('Attraction storage is not set up yet. Run the supplied Supabase setup.sql, then try again.');
  if (error.code === '42501') throw new CatalogueError('Permission denied. This account must be authorised as an attraction administrator.');
  if (error.code === '23505') throw new CatalogueError('An attraction with that name already exists. Edit the existing entry instead.');
  if (error.code === '23503') throw new CatalogueError('That category is no longer available. Refresh the catalogue and select an existing category.');
  throw new CatalogueError('Supabase could not complete the request. Check your connection and project settings, then try again.');
}
function client() {
  if (!supabase) throw new CatalogueError('Supabase is not configured. Add the project URL and public publishable key, then rebuild the website.');
  return supabase;
}
function fromRow(row: Row): ManagedAttraction {
  const legacyImage = imageFromRow(row);
  let images: AttractionImage[];
  try {
    if (row.images !== undefined && !Array.isArray(row.images)) throw new Error('Invalid gallery');
    images = Array.isArray(row.images) ? row.images.map(validateStoredImageMetadata) : legacyImage ? [legacyImage] : [];
  } catch { throw new CatalogueError('Attraction photo metadata could not be read safely. No photos were discarded; contact the project owner.'); }
  return { id: row.id, name: row.name, description: row.description, place: row.place,
    theme: row.theme, categories: row.categories ?? [row.theme], lat: Number(row.latitude), lon: Number(row.longitude),
    published: row.published, updatedAt: row.updated_at, access: accessFromRow(row), image: images[0], images };
}

function imageFromRow(row: Row): AttractionImage | undefined {
  if (!row.image_object_key) return undefined;
  try { return validateStoredImageMetadata({ key: row.image_object_key, alt: row.image_alt ?? '', credit: row.image_credit ?? '' }); }
  catch { throw new CatalogueError('Attraction photo metadata could not be read safely. No photos were discarded; contact the project owner.'); }
}

function accessFromRow(row: Row) {
  return validateAccessDetails({
    stepFree: row.step_free_access ?? 'unknown',
    accessibleToilet: row.accessible_toilet ?? 'unknown',
    seating: row.seating ?? 'unknown',
    notes: row.access_notes ?? '',
  });
}

export function validateAttraction(input: AttractionInput): AttractionInput {
  const data = { ...input, name: input.name.trim(), description: input.description.trim(), place: input.place.trim() };
  if (data.name.length < 2 || data.name.length > 200) throw new CatalogueError('Use an attraction name between 2 and 200 characters.');
  if (data.description.length < 10 || data.description.length > 5000) throw new CatalogueError('Use a description between 10 and 5,000 characters.');
  if (data.place.length > 300) throw new CatalogueError('Keep the address or location label under 300 characters.');
  const categories = input.categories ?? [input.theme];
  if (!Array.isArray(categories) || !categories.length || new Set(categories).size !== categories.length ||
      categories.some(name => typeof name !== 'string' || name !== name.trim() || name.length < 2 || name.length > 40 || name.toLowerCase() === 'all')) {
    throw new CatalogueError('Choose one or more distinct categories from the shared list.');
  }
  data.categories = [...categories];
  data.theme = categories[0];
  if (!Number.isFinite(data.lat) || data.lat < -90 || data.lat > 90 ||
      !Number.isFinite(data.lon) || data.lon < -180 || data.lon > 180) throw new CatalogueError('Enter valid latitude and longitude coordinates, or select a point on the map.');
  if (typeof data.published !== 'boolean') throw new CatalogueError('Choose whether the attraction is published.');
  try { data.access = validateAccessDetails(input.access); }
  catch (error) { throw new CatalogueError((error as Error).message); }
  return data;
}

export async function checkAdmin(): Promise<boolean> {
  const { data, error } = await client().rpc('is_attraction_admin');
  if (error) fail(error);
  return data === true;
}

export function sortCategoryNames(names: string[]): string[] {
  return [...new Set(names)].sort((a, b) => {
    const ai = DEFAULT_CATEGORIES.indexOf(a), bi = DEFAULT_CATEGORIES.indexOf(b);
    if (ai >= 0 || bi >= 0) return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
    return a.localeCompare(b);
  });
}

export class CategorySetupError extends CatalogueError {
  constructor() {
    super('Custom categories are not enabled yet. Run categories-upgrade.sql in your Supabase SQL Editor, then refresh.');
    this.name = 'CategorySetupError';
  }
}

export class CategoryManagementSetupError extends CatalogueError {
  constructor() {
    super('Category removal is not enabled in Supabase yet. Run the updated categories-upgrade.sql in the Supabase SQL Editor, then refresh.');
    this.name = 'CategoryManagementSetupError';
  }
}

export type CategoryUsage = {
  category: string;
  attractions: number;
  walks: number;
};

export type CategoryRemovalResult = {
  attractionsMoved: number;
  walksMoved: number;
};

function categoryRpcError(error: { code?: string; message?: string }): never {
  if (['PGRST202', 'PGRST203', '42883'].includes(error.code ?? '')) throw new CategoryManagementSetupError();
  if (error.code === '42501') throw new CatalogueError('Only an authorised administrator can manage categories.');
  if (error.code === '40001') throw new CatalogueError('Category usage changed while you were reviewing it. Refresh the counts and confirm again.');
  if (error.code === 'P0002') throw new CatalogueError('A selected category no longer exists. Refresh and try again.');
  if (error.code === '22023') throw new CatalogueError('Choose an existing category and a different replacement.');
  throw new CatalogueError('Category usage could not be updated. Refresh the category list and try again.');
}

export async function listAttractionCategoryUsage(): Promise<CategoryUsage[]> {
  const { data, error } = await client().rpc('list_attraction_category_usage');
  if (error) categoryRpcError(error);
  if (!Array.isArray(data) || data.some((row: any) =>
    typeof row.category_name !== 'string' ||
    !Number.isSafeInteger(Number(row.attraction_count)) || Number(row.attraction_count) < 0 ||
    !Number.isSafeInteger(Number(row.curated_walk_count)) || Number(row.curated_walk_count) < 0)) {
    throw new CatalogueError('Category usage could not be checked. Refresh and try again.');
  }
  return data.map((row: any) => ({
    category: row.category_name,
    attractions: Number(row.attraction_count),
    walks: Number(row.curated_walk_count),
  }));
}

export async function removeAttractionCategory(
  category: string,
  replacement: string,
  expectedAttractions: number,
  expectedWalks: number,
): Promise<CategoryRemovalResult> {
  const { data, error } = await client().rpc('remove_attraction_category', {
    p_category_name: category,
    p_replacement_name: replacement,
    p_expected_attractions: expectedAttractions,
    p_expected_curated_walks: expectedWalks,
  });
  if (error) categoryRpcError(error);
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
  const attractionsMoved = Number(row?.attractions_moved);
  const walksMoved = Number(row?.curated_walks_moved);
  if (!Number.isSafeInteger(attractionsMoved) || attractionsMoved < 0 ||
    !Number.isSafeInteger(walksMoved) || walksMoved < 0) {
    throw new CatalogueError('The category could not be removed. Refresh the category list and try again.');
  }
  return { attractionsMoved, walksMoved };
}

export async function listAttractionCategories(signal?: AbortSignal): Promise<string[]> {
  const names: string[] = [];
  // Exact totals avoid an out-of-range probe; advance by rows returned, not the requested limit.
  for (let offset = 0; ;) {
    if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError');
    let query = client().from('glasgow_attraction_categories').select('name', { count: 'exact' }).order('name').range(offset, offset + 999);
    if (signal) query = query.abortSignal(signal);
    const { data, error, count } = await query;
    if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError');
    if (error) {
      if (missingSchema(error)) throw new CategorySetupError();
      throw new CatalogueError('Attraction categories could not be loaded. Check your connection and try again.');
    }
    names.push(...data.map((row: { name: string }) => row.name));
    offset += data.length;
    if (count === null || count === undefined || (!data.length && offset < count)) throw new CatalogueError('Attraction categories could not be loaded. Check your connection and try again.');
    if (offset >= count) return sortCategoryNames(names);
  }
}

export async function loadPublicCategories(signal?: AbortSignal): Promise<{ categories: string[]; notice?: string }> {
  if (!supabase) return { categories: DEFAULT_CATEGORIES, notice: 'Shared categories are not configured; the original categories are shown.' };
  try {
    return { categories: await listAttractionCategories(signal) };
  } catch (error) {
    // Older installations retain their original category list until the owner upgrades.
    // A genuine service failure is reported rather than silently substituting defaults.
    if (error instanceof CategorySetupError) {
      return { categories: DEFAULT_CATEGORIES, notice: 'The original categories are shown while custom category support is being enabled.' };
    }
    throw error;
  }
}

export async function addAttractionCategory(input: string): Promise<string> {
  const name = input.trim();
  if (name.length < 2 || name.length > 40) throw new CatalogueError('Use a category name between 2 and 40 characters.');
  if (name.toLowerCase() === 'all') throw new CatalogueError('“All” is reserved for showing every category. Choose another name.');
  const { data, error } = await client().from('glasgow_attraction_categories').insert({ name }).select('name').single();
  if (error) {
    if (missingSchema(error)) throw new CategorySetupError();
    if (error.code === '23505') throw new CatalogueError('A category with that name already exists.');
    if (error.code === '23514') throw new CatalogueError('Use a category name between 2 and 40 characters, other than “All”.');
    fail(error);
  }
  return data.name;
}

async function readRows(publicOnly: boolean, signal?: AbortSignal): Promise<ManagedAttraction[]> {
  const rows: ManagedAttraction[] = [];
  // Explicit pagination prevents Supabase's default row limit truncating the catalogue.
  for (let offset = 0; ;) {
    if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError');
    let query = client().from('glasgow_attractions').select('*', { count: 'exact' }).order('id').range(offset, offset + 999);
    if (publicOnly) query = query.eq('published', true);
    if (signal) query = query.abortSignal(signal);
    const { data, error, count } = await query;
    if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError');
    if (error) fail(error);
    rows.push(...(data as Row[]).map(fromRow));
    offset += data.length;
    if (count === null || count === undefined || (!data.length && offset < count)) throw new CatalogueError('Attractions could not be loaded. Check your connection and try again.');
    if (offset >= count) break;
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadPublicCatalogue(signal?: AbortSignal): Promise<{ attractions: Attraction[]; notice?: string }> {
  if (!supabase) return { attractions, notice: 'Shared attraction storage is not configured. This walk uses the original catalogue.' };
  try {
    return { attractions: await readRows(true, signal) };
  } catch (error) {
    // Keep the existing visitor experience usable during the explicit initial setup.
    // Never conceal a live service failure or replace an intentionally empty catalogue.
    if (error instanceof CatalogueError && error.message.startsWith('Attraction storage is not set up')) {
      return { attractions, notice: 'Shared attraction storage has not been set up yet. This walk uses the original catalogue; admin-added attractions are not available yet.' };
    }
    throw error;
  }
}
export function listManagedAttractions() { return readRows(false); }

export async function reloadManagedAttraction(id: string, scoped: NonNullable<typeof supabase>): Promise<ManagedAttraction> {
  const { data, error } = await scoped.from('glasgow_attractions').select('*').eq('id', id).maybeSingle();
  if (error) fail(error);
  if (!data) throw new CatalogueError('This attraction no longer exists or is not accessible. Your unsaved edits remain here; copy them before closing.');
  if (!data.updated_at) throw new CatalogueError('The attraction has no concurrency token. Your edits remain here; try refreshing again.');
  return fromRow(data as Row);
}

export async function saveAttraction(input: AttractionInput, existing?: ManagedAttraction): Promise<ManagedAttraction> {
  const valid = validateAttraction(input);
  const row = { name: valid.name, description: valid.description, place: valid.place, theme: valid.theme, categories: valid.categories,
    latitude: valid.lat, longitude: valid.lon, published: valid.published,
    step_free_access: valid.access!.stepFree, accessible_toilet: valid.access!.accessibleToilet,
    seating: valid.access!.seating, access_notes: valid.access!.notes };
  let query;
  if (existing) {
    let update = client().from('glasgow_attractions').update(row).eq('id', existing.id);
    if (existing.updatedAt) update = update.eq('updated_at', existing.updatedAt);
    query = update.select().maybeSingle();
  } else {
    query = client().from('glasgow_attractions').insert({ ...row, id: crypto.randomUUID() }).select().single();
  }
  const { data, error } = await query;
  if (error) fail(error);
  if (!data) throw new CatalogueError('This entry was changed or removed by another administrator. Refresh the list before editing again.');
  return fromRow(data as Row);
}

// Photo writes are separate so ordinary saves work on pre-image schemas.
// Read the actual column (rather than select('*')) before any storage upload.
export async function ensureAttractionGalleryAvailable(scoped: NonNullable<typeof supabase>, attractionId: string): Promise<void> {
  const { data, error } = await scoped.from('glasgow_attractions').select('images').eq('id', attractionId).maybeSingle();
  if (error) {
    if (['PGRST204', '42703'].includes(error.code ?? '') && /\bimages\b/i.test(error.message ?? '')) {
      throw new CatalogueError('Multiple attraction photos are not enabled yet. Run attraction-images-upgrade.sql in your Supabase SQL Editor, then refresh.');
    }
    fail(error);
  }
  if (!data) throw new CatalogueError('This attraction no longer exists or is not accessible. Refresh the list before editing again.');
  if (!Array.isArray(data.images)) throw new CatalogueError('Attraction photo metadata could not be read safely. No photos were discarded; contact the project owner.');
}

export async function saveAttractionImages(existing: ManagedAttraction, images: AttractionImage[], scoped: NonNullable<typeof supabase>): Promise<ManagedAttraction> {
  if (!existing.updatedAt) throw new CatalogueError('Refresh this attraction before changing its photo.');
  if (!Array.isArray(images) || images.length > 20) throw new CatalogueError('Use at most 20 photos per attraction.');
  const valid = images.map(validateStoredImageMetadata);
  if (new Set(valid.map(image => image.key)).size !== valid.length) throw new CatalogueError('Each attraction photo must be unique.');
  const { data, error } = await scoped.from('glasgow_attractions').update({ images: valid })
    .eq('id', existing.id).eq('updated_at', existing.updatedAt).select().maybeSingle();
  if (error) {
    if (['PGRST204', '42703'].includes(error.code ?? '') && /\bimages\b/i.test(error.message ?? '')) {
      throw new CatalogueError('Multiple attraction photos are not enabled yet. Run attraction-images-upgrade.sql in your Supabase SQL Editor, then refresh.');
    }
    fail(error);
  }
  if (!data) throw new CatalogueError('This entry was changed or removed by another administrator. Refresh the list before editing again.');
  return fromRow(data as Row);
}

export async function saveAttractionImage(existing: ManagedAttraction, image: AttractionImage | undefined, scoped: NonNullable<typeof supabase>): Promise<ManagedAttraction> {
  if (!existing.updatedAt) throw new CatalogueError('Refresh this attraction before changing its photo.');
  const valid = image ? validateImageMetadata(image) : undefined;
  const { data, error } = await scoped.from('glasgow_attractions').update({
    image_object_key: valid?.key ?? null, image_alt: valid?.alt ?? null, image_credit: valid?.credit ?? null,
  }).eq('id', existing.id).eq('updated_at', existing.updatedAt).select().maybeSingle();
  if (error) fail(error);
  if (!data) throw new CatalogueError('This entry was changed or removed by another administrator. Refresh the list before editing again.');
  return fromRow(data as Row);
}

export async function deleteAttraction(item: ManagedAttraction): Promise<void> {
  let query = client().from('glasgow_attractions').delete().eq('id', item.id);
  if (item.updatedAt) query = query.eq('updated_at', item.updatedAt);
  const { data, error } = await query.select('id');
  if (error) fail(error);
  if (!data?.length) throw new CatalogueError('This entry changed or you no longer have permission. Refresh the list before deleting again.');
}