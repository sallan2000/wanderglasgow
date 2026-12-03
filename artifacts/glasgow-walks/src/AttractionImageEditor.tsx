import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { supabase, saveAttractionImage, reloadManagedAttraction, createPhotoOperation, type ManagedAttraction } from './attraction-store';
import { ATTRACTION_IMAGE_BUCKET, imageKey, prepareImage, validateImageMetadata } from './attraction-image';

type Props = {
  item?: ManagedAttraction;
  userId?: string;
  onChanged: (item: ManagedAttraction, refreshed?: boolean) => void;
  onBusy: (busy: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onRefreshRequired: (required: boolean) => void;
};

export default function AttractionImageEditor({ item, userId, onChanged, onBusy, onDirty, onRefreshRequired }: Props) {
  const [alt, setAlt] = useState(item?.image?.alt ?? '');
  const [credit, setCredit] = useState(item?.image?.credit ?? '');
  const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof prepareImage>>>();
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const operation = useRef<ReturnType<typeof createPhotoOperation>>();
  const owner = useRef<symbol | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; operation.current?.close(); }; }, []);
  const dirty = !!prepared || alt !== (item?.image?.alt ?? '') || credit !== (item?.image?.credit ?? '');
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => { if (!prepared) { setPreview(''); return; } const url = URL.createObjectURL(prepared.blob); setPreview(url); return () => URL.revokeObjectURL(url); }, [prepared]);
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
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const token = acquire(); if (!token) return;
    setError(''); setMessage(''); setPrepared(undefined);
    try { const image = await prepareImage(file); if (mounted.current) setPrepared(image); }
    catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : 'The image could not be processed.'); }
    finally { release(token); }
  };
  const save = async (remove = false) => {
    if (owner.current || needsRefresh) return;
    if (!item || !supabase || !item.updatedAt) { setError('Save or refresh the attraction before editing its photo.'); return; }
    setError(''); setMessage('');
    let key = item.image?.key;
    try {
      // Validate before uploading, so invalid text never creates an orphan.
      if (!remove) validateImageMetadata({ key: key ?? `attractions/${'0'.repeat(64)}/00000000-0000-0000-0000-000000000000.jpg`, alt, credit });
    } catch (e) { setError((e as Error).message); return; }
    const token = acquire(); if (!token) return;
    let scope: ReturnType<typeof createPhotoOperation> | undefined;
    try {
      scope = createPhotoOperation(userId); operation.current = scope;
      const scoped = await scope.client();
      if (!remove && prepared) {
        key = await imageKey(item.id, prepared.extension);
        scope.assertActive();
        const { error: uploadError } = await scoped.storage.from(ATTRACTION_IMAGE_BUCKET).upload(key, prepared.blob, { contentType: prepared.blob.type, upsert: false });
        scope.assertActive();
        if (uploadError) {
          // A received 4xx (other than timeout) is a definite rejection.
          const status = Number(uploadError.statusCode);
          if (status >= 400 && status < 500 && status !== 408) {
            setError('Photo upload was rejected. Check the attraction-images bucket and administrator storage permissions, then try again.');
            return;
          }
          throw new Error('The photo upload result is uncertain.');
        }
      }
      if (!remove && !key) throw new Error('Choose a photo first.');
      scope.assertActive();
      const updated = await saveAttractionImage(item, remove ? undefined : { key: key!, alt, credit }, scoped);
      scope.assertActive();
      onChanged(updated);
      setPrepared(undefined); setAlt(updated.image?.alt ?? ''); setCredit(updated.image?.credit ?? '');
      setMessage(remove ? 'Photo removed from this attraction.' : 'Photo saved.');
    } catch (e) {
      if (!mounted.current) return;
      // A timeout can follow a successful upload or database commit. Never delete
      // objects here: even a read cannot rule out a concurrent reference.
      setNeedsRefresh(true);
      onRefreshRequired(true);
      setError(`${e instanceof Error ? e.message : 'Photo update failed.'} Refresh this attraction before trying again; the result may be uncertain.`);
    } finally { scope?.close(); if (operation.current === scope) operation.current = undefined; release(token); }
  };
  const refresh = async () => {
    if (!item) return;
    const token = acquire(); if (!token) return;
    setError('');
    let scope: ReturnType<typeof createPhotoOperation> | undefined;
    try {
      scope = createPhotoOperation(userId); operation.current = scope;
      const scoped = await scope.client();
      const updated = await reloadManagedAttraction(item.id, scoped);
      scope.assertActive();
      onChanged(updated, true);
      setPrepared(undefined); setAlt(updated.image?.alt ?? ''); setCredit(updated.image?.credit ?? '');
      setNeedsRefresh(false); onRefreshRequired(false);
      setMessage('Attraction refreshed. Unsaved attraction fields were kept; review them and the latest photo before saving. Pending photo edits were discarded.');
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : 'Refresh failed. Try again.'); }
    finally { scope?.close(); if (operation.current === scope) operation.current = undefined; release(token); }
  };
  if (!item) return <section><h3 className="adm-lab">Attraction photo</h3><p className="adm-hint">Save this attraction first, then reopen it to add a photo.</p></section>;
  const storedUrl = item.image && supabase ? supabase.storage.from(ATTRACTION_IMAGE_BUCKET).getPublicUrl(item.image.key).data.publicUrl : '';
  return <section className="adm-image" aria-labelledby="photo-heading">
    <h3 className="adm-lab" id="photo-heading">Attraction photo</h3>
    <p className="adm-hint">JPEG, PNG or WebP, up to 5 MiB. Images are resized to 1,600 pixels and metadata is removed. Photo changes save separately from the rest of this form.</p>
    {(preview || storedUrl) && <img className="adm-image-preview" src={preview || storedUrl} alt={alt.trim() || 'Photo preview'} />}
    <label className="adm-lab" htmlFor="photo-file">{item.image ? 'Replace photo' : 'Choose photo'}</label>
    <input id="photo-file" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy || needsRefresh} onChange={choose} />
    <label className="adm-lab" htmlFor="photo-alt">Alternative text (required)</label>
    <input id="photo-alt" className="adm-in" maxLength={250} value={alt} disabled={busy || needsRefresh} onChange={e => setAlt(e.target.value)} />
    <label className="adm-lab" htmlFor="photo-credit">Photo credit (optional)</label>
    <input id="photo-credit" className="adm-in" maxLength={500} value={credit} disabled={busy || needsRefresh} onChange={e => setCredit(e.target.value)} />
    <div className="adm-acts"><button type="button" className="adm-btn" disabled={busy || needsRefresh || (!prepared && (!item.image || !dirty))} onClick={() => void save()}>Save photo</button>
      {dirty && <button type="button" className="adm-btn" disabled={busy} onClick={() => { setPrepared(undefined); setAlt(item.image?.alt ?? ''); setCredit(item.image?.credit ?? ''); if (!needsRefresh) setError(''); }}>Discard photo changes</button>}
      {item.image && <button type="button" className="adm-btn" disabled={busy || needsRefresh} onClick={() => void save(true)}>Remove photo</button>}</div>
    {error && <p className="adm-err" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {needsRefresh && <button type="button" className="adm-btn" disabled={busy} onClick={() => void refresh()}>Refresh attraction without losing edits</button>}
    <p className="adm-hint">Replaced, removed or failed-upload objects are not deleted automatically. An administrator should periodically identify and safely clean up unreferenced bucket objects.</p>
  </section>;
}
