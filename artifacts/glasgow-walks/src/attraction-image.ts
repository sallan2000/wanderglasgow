export { IMAGE_KEY_PATTERN, validateImageMetadata } from './attractions';

export const ATTRACTION_IMAGE_BUCKET = 'attraction-images';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function imageKey(id: string, extension: 'jpg' | 'png' | 'webp'): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `attractions/${hash}/${crypto.randomUUID()}.${extension}`;
}

// Decode and redraw; do not upload original EXIF, GPS, or other metadata.
export async function prepareImage(file: File): Promise<{ blob: Blob; extension: 'jpg' | 'png' | 'webp' }> {
  const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
  const extension = extensions[file.type as keyof typeof extensions];
  if (!extension || file.size === 0 || file.size > MAX_IMAGE_BYTES) throw new Error('Choose a JPEG, PNG or WebP image up to 5 MiB.');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = [137,80,78,71,13,10,26,10].every((b, i) => bytes[i] === b);
  const webp = bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (!(extension === 'jpg' ? jpeg : extension === 'png' ? png : webp)) throw new Error('The image contents do not match its file type.');
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('The selected image could not be decoded.'); }
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40_000_000) throw new Error('The image dimensions are too large to process.');
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is not available in this browser.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, file.type, 0.88));
    if (!blob || blob.type !== file.type || blob.size > MAX_IMAGE_BYTES) throw new Error('The processed image could not be encoded within 5 MiB.');
    return { blob, extension };
  } finally { bitmap.close(); }
}
