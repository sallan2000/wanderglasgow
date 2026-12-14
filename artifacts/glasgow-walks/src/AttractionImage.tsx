import { useEffect, useState } from 'react';
import { IMAGE_KEY_PATTERN, type AttractionImage as ImageMetadata } from './attractions';
import { loadPublicCatalogue } from './attraction-store';

// Only storage keys, never catalogue-provided URLs, are used as image sources.
export function attractionImageUrl(key: string): string | undefined {
  if (typeof key !== 'string' || !IMAGE_KEY_PATTERN.test(key)) return undefined;
  try {
    const base = new URL(import.meta.env.VITE_SUPABASE_URL);
    if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) return undefined;
    return `${base.href.replace(/\/$/, '')}/storage/v1/object/public/attraction-images/${key}`;
  } catch { return undefined; }
}

export default function AttractionImage({ images, retryToken }: { images?: ImageMetadata[]; retryToken?: object | null }) {
  const [state, setState] = useState<{ token: object | null | undefined; index: number; failed: string[] }>({ token: retryToken, index: 0, failed: [] });
  // A fresh catalogue retries failed URLs without resetting the selected position.
  const current = state.token === retryToken ? state : { token: retryToken, index: state.index, failed: [] };
  const available = (images ?? []).flatMap(image => {
    const url = image && attractionImageUrl(image.key);
    return url && !current.failed.includes(url) && typeof image.alt === 'string' && image.alt.trim() && typeof image.credit === 'string' ? [{ image, url }] : [];
  });
  if (!available.length) return null;
  const index = current.index % available.length;
  const { image, url } = available[index];
  const move = (offset: number) => setState({ ...current, index: (index + offset + available.length) % available.length });
  return <figure className="attraction-image">
    <img src={url} alt={image.alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setState({ ...current, index, failed: [...current.failed, url] })} />
    {image.credit.trim() && <figcaption>{image.credit}</figcaption>}
    {available.length > 1 && <div className="attraction-image-controls" role="group" aria-label="Photo carousel">
      <button type="button" aria-label="Previous photo" onClick={() => move(-1)}>Previous</button>
      <span aria-live="polite">{index + 1} / {available.length}: {image.alt}{image.credit.trim() ? ` — ${image.credit}` : ''}</span>
      <button type="button" aria-label="Next photo" onClick={() => move(1)}>Next</button>
    </div>}
  </figure>;
}

// Only a freshly read public catalogue can provide photos. Failure clears them;
// changing the map on success permits one image retry per catalogue refresh.
export function useCatalogueImages(enabled: boolean | object | null) {
  const [result, setResult] = useState<{ owner: boolean | object; images: Map<string, ImageMetadata[]> } | null>(null);
  useEffect(() => {
    if (!enabled) { setResult(null); return; }
    let active = true;
    let controller: AbortController | undefined;
    let run = 0;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      const id = ++run;

      void loadPublicCatalogue(controller.signal).then(result => {
        if (!active || id !== run) return;
        setResult({ owner: enabled, images: new Map(result.attractions.map(item => {
          // The optional structural type also supports catalogues from before multi-photo rollout.
          const photos = (item as typeof item & { images?: ImageMetadata[] }).images;
          return [item.id, Array.isArray(photos) ? photos : item.image ? [item.image] : []];
        })) });
      }).catch(() => { if (active && id === run) setResult({ owner: enabled, images: new Map() }); });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; controller?.abort(); window.removeEventListener('focus', refresh); };
  }, [enabled]);
  return result?.owner === enabled ? result.images : null;
}
