import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { ATTRACTION_IMAGE_BUCKET, prepareImage } from './attraction-image';
import { categoryImageKey, categoryPhotoOperation, categoryPhotoUrl, loadCategoryPhoto, saveCategoryPhoto, type CategoryPhoto } from './category-image-store';
import type { createPhotoOperation } from './attraction-store';
import './category-photo.css';

type Props = { category: string; userId?: string; onClose: () => void; onNavigationState?: (dirty: boolean, locked: boolean) => void };
export default function CategoryPhotoEditor({ category, userId, onClose, onNavigationState }: Props) {
  const [current, setCurrent] = useState<CategoryPhoto>();
  const [latest, setLatest] = useState<CategoryPhoto>();
  const [alt, setAlt] = useState(''); const [credit, setCredit] = useState('');
  const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof prepareImage>>>();
  const [preview, setPreview] = useState(''); const [busy, setBusy] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const active = useRef(true); const lock = useRef(false); const operation = useRef<ReturnType<typeof createPhotoOperation>>();
  const dirtyRef = useRef(false);
  const stateCallback = useRef(onNavigationState); stateCallback.current = onNavigationState;
  useEffect(() => { active.current = true; return () => { active.current = false; operation.current?.close(); }; }, []);
  useEffect(() => { if (!prepared) { setPreview(''); return; } const url = URL.createObjectURL(prepared.blob); setPreview(url); return () => URL.revokeObjectURL(url); }, [prepared]);
  const acquire = () => { if (lock.current) return false; lock.current = true; stateCallback.current?.(dirtyRef.current, true); setBusy(true); return true; };
  const release = () => { lock.current = false; if (active.current) { stateCallback.current?.(dirtyRef.current, false); setBusy(false); } };
  const scoped = async () => {
    const scope = categoryPhotoOperation(userId);
    if (!active.current) { scope.close(); throw new Error('Editor closed.'); }
    operation.current = scope;
    const client = await scope.client(); return { scope, client };
  };
  const finish = () => { operation.current?.close(); operation.current = undefined; release(); };
  const refresh = async (initial = false) => {
    if (!acquire()) return; setError(''); setLatest(undefined);
    try {
      const { scope, client } = await scoped(); const row = await loadCategoryPhoto(category, client); scope.assertActive();
      if (initial || !current) { setCurrent(row); setAlt(row.image_alt ?? ''); setCredit(row.image_credit ?? ''); setNeedsRefresh(false); }
      else { setLatest(row); setMessage('Review the latest saved photo below. Your draft is unchanged. Choose how to resolve it before saving.'); }
    } catch (e) { if (active.current) setError(e instanceof Error ? e.message : 'Photo could not be loaded.'); }
    finally { finish(); }
  };
  useEffect(() => { void refresh(true); }, [category]);
  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file || !acquire()) return;
    setError(''); setMessage('');
    try { const image = await prepareImage(file); if (active.current) setPrepared(image); }
    catch (e) { if (active.current) setError(e instanceof Error ? e.message : 'Photo processing failed.'); }
    finally { release(); }
  };
  const save = async (remove = false) => {
    if (!current || needsRefresh || lock.current) return;
    const cleanAlt = alt.trim(), cleanCredit = credit.trim();
    if (!remove && (!cleanAlt || cleanAlt.length > 250 || cleanCredit.length > 500)) { setError('Alternative text is required (up to 250 characters); credit is optional (up to 500 characters).'); return; }
    if (!remove && !prepared && !current.image_key) { setError('Choose a photo first.'); return; }
    if (!acquire()) return; setError(''); setMessage('');
    try {
      const { scope, client } = await scoped(); let key = current.image_key;
      if (!remove && prepared) {
        key = await categoryImageKey(category, prepared.extension); scope.assertActive();
        const result = await client.storage.from(ATTRACTION_IMAGE_BUCKET).upload(key, prepared.blob, { contentType: prepared.blob.type, upsert: false });
        scope.assertActive(); if (result.error) throw new Error('Photo upload failed or its result is uncertain.');
      }
      scope.assertActive(); const row = await saveCategoryPhoto(current, remove ? null : { key: key!, alt: cleanAlt, credit: cleanCredit }, client); scope.assertActive();
      setCurrent(row); setPrepared(undefined); setAlt(row.image_alt ?? ''); setCredit(row.image_credit ?? ''); setMessage(remove ? 'Photo removed.' : 'Photo saved.');
    } catch (e) { if (active.current) { setNeedsRefresh(true); setLatest(undefined); setError(`${e instanceof Error ? e.message : 'Photo update failed.'} Refresh and review before retrying; your draft has been kept and the result may be uncertain.`); } }
    finally { finish(); }
  };
  const dirty = !!prepared || alt !== (current?.image_alt ?? '') || credit !== (current?.image_credit ?? '');
  useLayoutEffect(() => { dirtyRef.current = dirty || needsRefresh; stateCallback.current?.(dirtyRef.current, lock.current); }, [dirty, needsRefresh]);
  useEffect(() => () => stateCallback.current?.(false, false), []);
  const close = () => { if (lock.current) return; if ((dirty || needsRefresh) && !window.confirm('Discard this photo draft and close?')) return; onClose(); };
  return <section className="category-photo-editor" aria-label={`Photo for ${category}`}>
    <h3>Photo for {category}</h3>
    <p>JPEG, PNG or WebP up to 5 MiB. Images are resized and metadata removed. Uploaded photos are public.</p>
    {(preview || (current?.image_key && categoryPhotoUrl(current.image_key))) && <img className="category-photo-preview" src={preview || categoryPhotoUrl(current!.image_key!)} alt={alt.trim() || 'Photo preview'} />}
    {current && <>
      <label htmlFor="category-photo-file">{current.image_key ? 'Replace photo' : 'Choose photo'}</label>
      <input id="category-photo-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={choose} disabled={busy} />
      <label htmlFor="category-photo-alt">Alternative text (required)</label><input id="category-photo-alt" className="adm-in" value={alt} maxLength={250} onChange={e => setAlt(e.target.value)} disabled={busy} />
      <label htmlFor="category-photo-credit">Photo credit (optional)</label><input id="category-photo-credit" className="adm-in" value={credit} maxLength={500} onChange={e => setCredit(e.target.value)} disabled={busy} />
      <div className="category-photo-actions"><button type="button" className="adm-btn pri" disabled={busy || needsRefresh || (!prepared && !dirty)} onClick={() => void save()}>Save photo</button>
        {current.image_key && <button type="button" className="adm-btn" disabled={busy || needsRefresh} onClick={() => { if (window.confirm('Remove this category photo?')) void save(true); }}>Remove photo</button>}</div>
    </>}
    {error && <p className="adm-msg err" role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    {(!current || needsRefresh) && <button type="button" className="adm-btn" disabled={busy} onClick={() => void refresh(!current)}>{busy ? 'Loading…' : 'Refresh photo and retry'}</button>}
    {latest && <div className="category-photo-latest"><h4>Latest saved photo</h4>
      {latest.image_key ? <><img className="category-photo-preview" src={categoryPhotoUrl(latest.image_key)} alt={latest.image_alt || 'Latest saved photo'} /><p>Alternative text: {latest.image_alt}</p><p>Credit: {latest.image_credit || 'None'}</p></> : <p>No saved photo.</p>}
      <div className="category-photo-actions"><button type="button" className="adm-btn" disabled={busy} onClick={() => { setCurrent(latest); setLatest(undefined); setNeedsRefresh(false); setMessage('Latest version selected. Review your draft before saving.'); }}>Keep my draft against latest version</button>
      <button type="button" className="adm-btn" disabled={busy} onClick={() => { setCurrent(latest); setAlt(latest.image_alt ?? ''); setCredit(latest.image_credit ?? ''); setPrepared(undefined); setLatest(undefined); setNeedsRefresh(false); setMessage('Latest saved photo loaded; draft discarded.'); }}>Discard draft and use latest</button></div>
    </div>}
    <p>Replaced, removed and failed-upload objects are not deleted automatically.</p>
    <button type="button" className="adm-btn" onClick={close} disabled={busy}>Close photo editor</button>
  </section>;
}
