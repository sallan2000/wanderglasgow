import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { supabase, saveAttractionImages, reloadManagedAttraction, ensureAttractionGalleryAvailable, createPhotoOperation, type ManagedAttraction } from './attraction-store';
import { ATTRACTION_IMAGE_BUCKET, imageKey, prepareImage, validateImageMetadata } from './attraction-image';
import { validateStoredImageMetadata, type AttractionImage } from './attractions';
import './attraction-image-editor.css';

type Props = {
  item?: ManagedAttraction;
  userId?: string;
  onChanged: (item: ManagedAttraction, refreshed?: boolean) => void;
  onBusy: (busy: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onRefreshRequired: (required: boolean) => void;
};
type Prepared = Awaited<ReturnType<typeof prepareImage>>;
type Draft = { id: string; key?: string; alt: string; credit: string; prepared?: Prepared };
const savedImages = (item?: ManagedAttraction): AttractionImage[] => item?.images ?? (item?.image ? [item.image] : []);
const draftsFor = (item?: ManagedAttraction): Draft[] => savedImages(item).map(image => ({ ...image, id: image.key }));
const placeholderKey = `attractions/${'0'.repeat(64)}/00000000-0000-0000-0000-000000000000.jpg`;

function PhotoPreview({ draft }: { draft: Draft }) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    if (!draft.prepared) { setPreview(''); return; }
    const url = URL.createObjectURL(draft.prepared.blob); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [draft.prepared]);
  const url = preview || (draft.key && supabase ? supabase.storage.from(ATTRACTION_IMAGE_BUCKET).getPublicUrl(draft.key).data.publicUrl : '');
  return url ? <img className="adm-image-preview" src={url} alt={draft.alt.trim() || 'Photo preview'} /> : null;
}

export default function AttractionImageEditor({ item, userId, onChanged, onBusy, onDirty, onRefreshRequired }: Props) {
  const [drafts, setDrafts] = useState<Draft[]>(() => draftsFor(item));
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const operation = useRef<ReturnType<typeof createPhotoOperation>>();
  const owner = useRef<symbol | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; operation.current?.close(); }; }, []);
  const dirty = JSON.stringify(drafts.map(({ key, alt, credit }) => ({ key, alt, credit }))) !== JSON.stringify(savedImages(item).map(({ key, alt, credit }) => ({ key, alt, credit })));
  // Publish the committed draft state before the success message is observable.
  useLayoutEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  const runBusy = (value: boolean) => { setBusy(value); onBusy(value); };
  const acquire = () => {
    if (owner.current) return null;
    const token = Symbol('photo-operation'); owner.current = token; runBusy(true); return token;
  };
  const release = (token: symbol) => {
    if (owner.current !== token) return;
    owner.current = null;
    if (mounted.current) runBusy(false);
  };
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []); event.target.value = '';
    if (!files.length) return;
    if (drafts.length + files.length > 20) { setError('Use at most 20 photos per attraction.'); return; }
    const token = acquire(); if (!token) return;
    setError(''); setMessage('');
    try {
      // Prepare the whole selection before adding anything: a bad file does not
      // silently discard an existing draft or create a partially added selection.
      const added: Draft[] = [];
      for (const file of files) added.push({ id: crypto.randomUUID(), alt: '', credit: '', prepared: await prepareImage(file) });
      if (mounted.current) setDrafts(current => [...current, ...added]);
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : 'The image could not be processed.'); }
    finally { release(token); }
  };
  const update = (id: string, changes: Partial<Draft>) => setDrafts(current => current.map(draft => draft.id === id ? { ...draft, ...changes } : draft));
  const save = async () => {
    if (owner.current || needsRefresh) return;
    if (!item || !supabase || !item.updatedAt) { setError('Save or refresh the attraction before editing its photos.'); return; }
    setError(''); setMessage('');
    let metadata: AttractionImage[];
    try {
      // Validate before uploading. Only unchanged fields on the same saved key
      // retain legacy values; new or changed fields use the stricter rules.
      if (drafts.length > 20) throw new Error('Use at most 20 photos per attraction.');
      const previous = new Map(savedImages(item).map(image => [image.key, image]));
      metadata = drafts.map(draft => {
        const original = !draft.prepared && draft.key ? previous.get(draft.key) : undefined;
        const sameAlt = original?.alt === draft.alt;
        const sameCredit = original?.credit === draft.credit;
        const strict = validateImageMetadata({ key: draft.key ?? placeholderKey, alt: sameAlt ? 'unchanged' : draft.alt, credit: sameCredit ? '' : draft.credit });
        return validateStoredImageMetadata({ key: strict.key, alt: sameAlt ? draft.alt : strict.alt, credit: sameCredit ? draft.credit : strict.credit });
      });
    } catch (e) { setError((e as Error).message); return; }
    const token = acquire(); if (!token) return;
    let scope: ReturnType<typeof createPhotoOperation> | undefined;
    try {
      scope = createPhotoOperation(userId); operation.current = scope;
      const scoped = await scope.client();
      if (drafts.some(draft => draft.prepared)) {
        try {
          await ensureAttractionGalleryAvailable(scoped, item.id);
        } catch (e) {
          if (mounted.current) setError(e instanceof Error ? e.message : 'Could not check attraction photo storage. Try again.');
          return;
        }
        scope.assertActive();
      }
      const images: AttractionImage[] = [];
      for (const [index, draft] of drafts.entries()) {
        let key = draft.key;
        if (draft.prepared) {
          key = await imageKey(item.id, draft.prepared.extension);
          scope.assertActive();
          const { error: uploadError } = await scoped.storage.from(ATTRACTION_IMAGE_BUCKET).upload(key, draft.prepared.blob, { contentType: draft.prepared.blob.type, upsert: false });
          scope.assertActive();
          if (uploadError) {
            const status = Number(uploadError.statusCode);
            if (status >= 400 && status < 500 && status !== 408) {
              setError('Photo upload was rejected. Check the attraction-images bucket and administrator storage permissions, then try again. Previously uploaded objects are not deleted automatically.');
              return;
            }
            throw new Error('The photo upload result is uncertain.');
          }
        }
        if (!key) throw new Error('Choose a photo first.');
        images.push({ ...metadata[index], key });
      }
      scope.assertActive();
      const updated = await saveAttractionImages(item, images, scoped);
      scope.assertActive();
      onChanged(updated); setDrafts(draftsFor(updated));
      setMessage('Photos saved.');
    } catch (e) {
      if (!mounted.current) return;
      // Neither failed uploads nor failed commits prove that an object is unused.
      setNeedsRefresh(true); onRefreshRequired(true);
      setError(`${e instanceof Error ? e.message : 'Photo update failed.'} Refresh this attraction before trying again; the result may be uncertain.`);
    } finally { scope?.close(); if (operation.current === scope) operation.current = undefined; release(token); }
  };
  const refresh = async () => {
    if (!item || owner.current) return;
    if (dirty && !window.confirm('Refreshing will discard all unsaved photo changes, including every photo draft. Unsaved attraction fields will be kept. Continue?')) return;
    const token = acquire(); if (!token) return;
    setError('');
    let scope: ReturnType<typeof createPhotoOperation> | undefined;
    try {
      scope = createPhotoOperation(userId); operation.current = scope;
      const scoped = await scope.client();
      const updated = await reloadManagedAttraction(item.id, scoped);
      scope.assertActive();
      onChanged(updated, true); setDrafts(draftsFor(updated));
      setNeedsRefresh(false); onRefreshRequired(false);
      setMessage('Attraction refreshed. Unsaved attraction fields were kept; review them and the latest photos before saving. Pending photo edits were discarded.');
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : 'Refresh failed. Try again.'); }
    finally { scope?.close(); if (operation.current === scope) operation.current = undefined; release(token); }
  };
  if (!item) return <section><h3 className="adm-lab">Attraction photos</h3><p className="adm-hint">Save this attraction first, then reopen it to add photos.</p></section>;
  return <section className="adm-image" aria-labelledby="photo-heading">
    <div><h3 className="adm-lab" id="photo-heading">Attraction photos</h3>
      <p className="adm-hint">Add JPEG, PNG or WebP images up to 5 MiB each. Images are resized to 1,600 pixels and metadata is removed. Photo changes save separately from the rest of this form.</p></div>
    <div><button type="button" className="adm-btn adm-image-upload" disabled={busy || needsRefresh} onClick={() => fileInput.current?.click()}>Add photos</button>
      <input ref={fileInput} id="photo-file" className="adm-image-file" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy || needsRefresh} onChange={choose} tabIndex={-1} aria-label="Choose attraction photos" />
      <p className="adm-hint">You can select several photos at once.</p></div>
    {!drafts.length && <p className="adm-hint">No photos yet. Add a photo to get started.</p>}
    <div className="adm-image-grid">{drafts.map((draft, index) => <article className="adm-image-card" key={draft.id} aria-label={`Photo ${index + 1}`}>
      <div className="adm-image-card-heading"><strong>{index === 0 ? 'Main photo' : `Photo ${index + 1}`}</strong>{index === 0 && <span className="adm-image-badge">Main</span>}</div>
      <PhotoPreview draft={draft} />
      <label className="adm-lab" htmlFor={`photo-alt-${draft.id}`}>Alternative text (required)</label>
      <input id={`photo-alt-${draft.id}`} className="adm-in" value={draft.alt} disabled={busy || needsRefresh} onChange={e => update(draft.id, { alt: e.target.value })} />
      <label className="adm-lab" htmlFor={`photo-credit-${draft.id}`}>Photo credit (optional)</label>
      <input id={`photo-credit-${draft.id}`} className="adm-in" value={draft.credit} disabled={busy || needsRefresh} onChange={e => update(draft.id, { credit: e.target.value })} />
      <div className="adm-image-card-actions">{index > 0 && <button type="button" className="adm-btn" disabled={busy || needsRefresh} onClick={() => setDrafts(current => [current[index], ...current.filter((_, i) => i !== index)])}>Make main</button>}
        <button type="button" className="adm-btn" disabled={busy || needsRefresh} onClick={() => setDrafts(current => current.filter(entry => entry.id !== draft.id))}>Remove photo</button></div>
    </article>)}</div>
    <div className="adm-acts"><button type="button" className="adm-btn pri" disabled={busy || needsRefresh || !dirty} onClick={() => void save()}>Save photos</button>
      {dirty && <button type="button" className="adm-btn" disabled={busy || needsRefresh} onClick={() => { setDrafts(draftsFor(item)); setError(''); }}>Discard photo changes</button>}</div>
    {error && <p className="adm-err" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {needsRefresh && <><p className="adm-hint">Refreshing keeps unsaved attraction fields but discards all unsaved photo changes and drafts.</p><button type="button" className="adm-btn" disabled={busy} onClick={() => void refresh()}>Refresh attraction</button></>}
    <p className="adm-hint">Removed or failed-upload objects are not deleted automatically. An administrator should periodically identify and safely clean up unreferenced bucket objects.</p>
  </section>;
}
