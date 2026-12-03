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

export default function AttractionImage({ image, retryToken }: { image?: ImageMetadata; retryToken?: object | null }) {
  const [failure, setFailure] = useState<{ url: string; token: object | null | undefined }>();
  const url = image && attractionImageUrl(image.key);
  if (!url || (failure?.url === url && failure.token === retryToken) || typeof image?.alt !== 'string' || !image.alt.trim() || typeof image.credit !== 'string') return null;
  return <figure className="attraction-image">
    <img src={url} alt={image.alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailure({ url, token: retryToken })} />
    {image.credit.trim() && <figcaption>{image.credit}</figcaption>}
  </figure>;
}

// Only a freshly read public catalogue can provide photos. Failure clears them;
// changing the map on success permits one image retry per catalogue refresh.
export function useCatalogueImages(enabled: boolean | object | null) {
  const [result, setResult] = useState<{ owner: boolean | object; images: Map<string, ImageMetadata> } | null>(null);
  useEffect(() => {
    if (!enabled) { setResult(null); return; }
    let active = true;
    let controller: AbortController | undefined;
    let run = 0;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      const id = ++run;
      setResult({ owner: enabled, images: new Map() });
      void loadPublicCatalogue(controller.signal).then(result => {
        if (!active || id !== run) return;
        setResult({ owner: enabled, images: new Map(result.attractions.filter(item => item.image).map(item => [item.id, item.image!])) });
      }).catch(() => { if (active && id === run) setResult({ owner: enabled, images: new Map() }); });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { active = false; controller?.abort(); window.removeEventListener('focus', refresh); };
  }, [enabled]);
  return result?.owner === enabled ? result.images : null;
}
