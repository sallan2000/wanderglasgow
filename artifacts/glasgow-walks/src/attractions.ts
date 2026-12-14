import type { AccessDetails } from './access-details';
import { tours, type Theme } from './tours';

export type Position = { lat: number; lon: number };
export type AttractionImage = { key: string; alt: string; credit: string };
export const IMAGE_KEY_PATTERN = /^attractions\/[0-9a-f]{64}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
// Match the database's legacy constraints without normalising stored metadata.
export function validateStoredImageMetadata(image: AttractionImage): AttractionImage {
  if (!image || typeof image.key !== 'string' || !IMAGE_KEY_PATTERN.test(image.key)) throw new Error('Invalid attraction photo key.');
  if (typeof image.alt !== 'string' || Array.from(image.alt).length < 1 || Array.from(image.alt).length > 250) throw new Error('Invalid stored photo alternative text.');
  if (typeof image.credit !== 'string' || Array.from(image.credit).length > 500) throw new Error('Invalid stored photo credit.');
  return { ...image };
}
export function validateImageMetadata(image: AttractionImage): AttractionImage {
  if (typeof image.key !== 'string' || !IMAGE_KEY_PATTERN.test(image.key)) throw new Error('Invalid attraction photo key.');
  if (typeof image.alt !== 'string' || !image.alt.trim() || Array.from(image.alt.trim()).length > 250) throw new Error('Enter photo alternative text between 1 and 250 characters.');
  if (typeof image.credit !== 'string' || Array.from(image.credit.trim()).length > 500) throw new Error('Keep photo credit under 500 characters.');
  return { key: image.key, alt: image.alt.trim(), credit: image.credit.trim() };
}
export type Attraction = Position & {
  access?: AccessDetails;
  image?: AttractionImage;
  images: AttractionImage[]; // Main image first.
  id: string;
  name: string;
  description: string;
  place: string;
  theme: Theme;
  categories?: Theme[];
};

// Legacy API rows and bundled fallback sights have one category.
export function attractionCategories(attraction: Attraction): Theme[] {
  return attraction.categories ?? [attraction.theme];
}

// Original catalogue: used by the one-time Supabase seed and explicitly
// labelled visitor planning before shared storage is installed.
export const attractions: Attraction[] = Array.from(
  new Map(tours.flatMap(tour => tour.stops.map(stop => {
    const id = stop.name.toLowerCase().replace(/^the /, '').normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return [id, { id, name: stop.name, description: stop.story, place: stop.place,
      lat: stop.lat, lon: stop.lon, theme: tour.theme, images: [] as AttractionImage[] }] as const;
  }))).values(),
);

export function distanceKm(a: Position, b: Position): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(b.lat - a.lat);
  const dLon = radians(b.lon - a.lon);
  const value = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}