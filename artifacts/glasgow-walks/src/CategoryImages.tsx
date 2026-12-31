import { useEffect, useMemo, useState } from 'react';
import equal from 'fast-deep-equal';
import { supabase } from './attraction-store';
import './CategoryImages.css';

type Photo = { name: string; url: string; alt: string; credit: string };

// Treat catalogue values as storage keys, never as arbitrary URLs or paths.
function photoFromRow(row: Record<string, unknown>): Photo | null {
  const { name, image_key: key, image_alt: alt, image_credit: credit, image_version: version } = row;
  if (typeof name !== 'string' || typeof key !== 'string' ||
      !/^categories\/[0-9a-f]{64}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/.test(key) ||
      typeof alt !== 'string' || !alt.trim() || (credit != null && typeof credit !== 'string') || !supabase) return null;
  const url = supabase.storage.from('attraction-images').getPublicUrl(key).data.publicUrl;
  return { name, url: version == null ? url : `${url}?v=${encodeURIComponent(String(version))}`, alt: alt.trim(), credit: typeof credit === 'string' ? credit.trim() : '' };
}

export function useCategoryImages(categories: string[]) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    let serial = 0;
    let controller: AbortController;
    const refresh = async () => {
      controller?.abort();
      controller = new AbortController();
      const id = ++serial;
      try {
        const rows: Record<string, unknown>[] = [];
        for (let offset = 0; ;) {
          const { data, error, count } = await client.from('glasgow_attraction_categories')
            .select('name,image_key,image_alt,image_credit,image_version', { count: 'exact' }).order('name').range(offset, offset + 999).abortSignal(controller.signal);
          if (error) throw error;
          rows.push(...(data ?? []));
          offset += data?.length ?? 0;
          if (count == null || (!data?.length && offset < count)) throw new Error('Category image pagination stalled.');
          if (offset >= count) break;
        }
        const candidates = rows.map(photoFromRow).filter((photo): photo is Photo => !!photo);
        // Resolve every candidate once, then install the whole set in a single
        // state update. Images that fail to load are filtered out here; keeping
        // the previous set visible avoids blanking the slideshow on refocus.
        const loaded = await Promise.all(candidates.map(photo => new Promise<Photo | null>(resolve => {
          const image = new Image();
          image.onload = () => resolve(photo);
          image.onerror = () => resolve(null);
          image.src = photo.url;
        })));
        if (active && id === serial) {
          const next = loaded.filter((photo): photo is Photo => photo !== null);
          setPhotos(current => equal(current, next) ? current : next);
        }
      } catch { if (active && id === serial) setPhotos([]); }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; serial++; controller?.abort(); window.removeEventListener('focus', refresh); };
  }, []);
  return useMemo(() => photos.filter(photo => categories.includes(photo.name)), [photos, categories]);
}

export default function CategoryImages({ photos, selected, slideshow = false }: { photos: Photo[]; selected: string; slideshow?: boolean }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setReduced(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => { setFailed([]); }, [photos]);
  const available = photos.filter(photo => (selected === 'All' || photo.name === selected) && !failed.includes(photo.url));
  useEffect(() => {
    if (!slideshow || selected !== 'All' || paused || reduced || available.length < 2) return;
    const timer = window.setInterval(() => setIndex(current => current + 1), 5000);
    return () => window.clearInterval(timer);
  }, [slideshow, selected, paused, reduced, available.length]);
  const photo = available[index % available.length];
  return <div className="category-photo" data-testid={slideshow ? 'category-slideshow' : 'selected-category-photo'}>
    {photo ? <figure key={photo.url}><img src={photo.url} alt={photo.alt} loading="lazy" decoding="async" onError={() => setFailed(current => [...current, photo.url])} />
      <figcaption><span>{photo.name}</span>{photo.credit && <span>Photo: {photo.credit}</span>}</figcaption></figure>
      : <div className="category-photo-fallback">{selected === 'All' ? 'Explore Glasgow by interest' : `${selected} in Glasgow`}</div>}
    {slideshow && selected === 'All' && available.length > 1 && !reduced && <button type="button" className="category-photo-pause" onClick={() => setPaused(value => !value)}>{paused ? 'Resume photos' : 'Pause photos'}</button>}
  </div>;
}
