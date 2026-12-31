import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { MapPin, Pencil, Plus, RefreshCw, Tags, Trash2 } from 'lucide-react';
import { listManagedAttractions, deleteAttraction, listAttractionCategories, sortCategoryNames, CategorySetupError, CatalogueError, type ManagedAttraction } from './attraction-store';
import AdminEditor from './AdminEditor';
import AdminCategories from './AdminCategories';
import AdminStartingAreas from './AdminStartingAreas';
import { useTrap } from './AdminWalkEditor';
import { DEFAULT_CATEGORIES } from './tours';
import { attractionCategories } from './attractions';

// Mounted with each dialog so the trap's effect runs on open and restores focus
// to the opener on close. Only the top-most data-walk-trap reacts to keys.
function DialogTrap({ target, onEscape }: { target: RefObject<HTMLElement | null>; onEscape: () => void }) {
  useTrap(target, onEscape);
  return null;
}

type Editing = { item?: ManagedAttraction; key: number } | null;
type Props = { onSignOut: () => void; onStartingAreaState: (dirty: boolean, locked: boolean) => void; userId?: string; onAttractionState?: (dirty: boolean, locked: boolean) => void; onCategoryPhotoState?: (dirty: boolean, locked: boolean) => void };

export default function AdminManager({ onSignOut, onStartingAreaState, userId, onAttractionState, onCategoryPhotoState }: Props) {
  void onSignOut;
  const [items, setItems] = useState<ManagedAttraction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [theme, setTheme] = useState('All');
  const [status, setStatus] = useState('All');
  const [access, setAccess] = useState('All');
  const [editing, setEditing] = useState<Editing>(null);

  const [editorBusy, setEditorBusy] = useState(false);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [del, setDel] = useState<ManagedAttraction | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const dirtyRef = useRef(false);
  const editorPanel = useRef<HTMLElement>(null);
  const discardPanel = useRef<HTMLDivElement>(null);
  const deletePanel = useRef<HTMLDivElement>(null);
  const editorBusyRef = useRef(false);
  const delBusyRef = useRef(false);
  const [delErr, setDelErr] = useState('');
  const [note, setNote] = useState('');
  const [fresh, setFresh] = useState('');
  const [categories, setCategories] = useState<string[]>(DEFAULT_CATEGORIES);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoryError, setCategoryError] = useState('');
  const [categoryNeedsSetup, setCategoryNeedsSetup] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const startDirtyRef = useRef(false);
  const startBusyRef = useRef(false);
  const photoStateRef = useRef({ dirty: false, locked: false });
  const onPhotoState = useCallback((dirty: boolean, locked: boolean) => {
    photoStateRef.current = { dirty, locked }; onCategoryPhotoState?.(dirty, locked);
  }, [onCategoryPhotoState]);
  const onStartDirty = useCallback((value: boolean) => { startDirtyRef.current = value; }, []);
  const onStartNavigationState = useCallback((isDirty: boolean, locked: boolean) => {
    startDirtyRef.current = isDirty; startBusyRef.current = locked;
    onStartingAreaState(isDirty, locked);
  }, [onStartingAreaState]);
  const categorySeq = useRef(0);
  const alive = useRef(true);
  const seq = useRef(0);
  const keyN = useRef(0);
  const currentEditing = useRef(editing);
  currentEditing.current = editing;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => () => onAttractionState?.(false, false), [onAttractionState]);
  const publishEditorState = useCallback(() => onAttractionState?.(dirtyRef.current, editorBusyRef.current || delBusyRef.current), [onAttractionState]);
  const onEditorBusy = useCallback((value: boolean) => { editorBusyRef.current = value; setEditorBusy(value); publishEditorState(); }, [publishEditorState]);
  const onDirty = useCallback((value: boolean) => { dirtyRef.current = value; publishEditorState(); }, [publishEditorState]);

  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true); setError('');
    try {
      const rows = await listManagedAttractions();
      if (alive.current && n === seq.current) setItems(rows);
    } catch (e) {
      if (alive.current && n === seq.current) setError(e instanceof CatalogueError ? e.message : 'The attraction list could not be loaded.');
    } finally { if (alive.current && n === seq.current) setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const loadCategories = useCallback(async () => {
    const n = ++categorySeq.current;
    setCategoriesLoading(true);
    try {
      const names = await listAttractionCategories();
      if (alive.current && n === categorySeq.current) {
        setCategories(names); setCategoryError(''); setCategoryNeedsSetup(false);
      }
    } catch (e) {
      if (alive.current && n === categorySeq.current) {
        setCategoryError(e instanceof CatalogueError ? e.message : 'Categories could not be loaded. Try again.');
        setCategoryNeedsSetup(e instanceof CategorySetupError);
      }
    } finally { if (alive.current && n === categorySeq.current) setCategoriesLoading(false); }
  }, []);
  useEffect(() => { void loadCategories(); }, [loadCategories]);

  const categoryAdded = (name: string) => {
    if (!alive.current) return;
    categorySeq.current++;
    setCategoriesLoading(false);
    setCategoryError(''); setCategoryNeedsSetup(false);
    setCategories(current => sortCategoryNames([...current, name]));
  };
  const categoryRemoved = (name: string, replacement: string) => {
    if (!alive.current) return;
    categorySeq.current++;
    setCategoriesLoading(false);
    setCategoryError('');
    setCategoryNeedsSetup(false);
    setCategories(current => current.filter(category => category !== name));
    setItems(current => current.map(item => {
      const assigned = attractionCategories(item);
      if (!assigned.includes(name)) return item;
      const next = assigned.includes(replacement) ? assigned.filter(category => category !== name) :
        assigned.map(category => category === name ? replacement : category);
      return { ...item, theme: next[0], categories: next };
    }));
    // Reassignment advances the server-owned concurrency tokens.
    void load();
    setTheme(current => current === name ? 'All' : current);
  };
  const categoryOptions = useMemo(() => sortCategoryNames([...categories, ...items.flatMap(attractionCategories)]), [categories, items]);

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current || editorBusyRef.current || delBusyRef.current || startDirtyRef.current || startBusyRef.current || photoStateRef.current.dirty || photoStateRef.current.locked) {
        e.preventDefault(); e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, []);
  useEffect(() => {
    if (!editing) return;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, [editing]);

  const guard = (action: () => void) => { if (editorBusyRef.current || delBusyRef.current) return; if (dirtyRef.current) setPending(() => action); else action(); };
  const open = (item?: ManagedAttraction) => guard(() => { onDirty(false); setEditing({ item, key: ++keyN.current }); });
  const close = () => guard(() => { onDirty(false); setEditing(null); });

  const itemChanged = (updated: ManagedAttraction, editorKey: number) => {
    if (!alive.current) return;
    // Ignore list reads started before this exact record was saved/refreshed.
    seq.current++; setLoading(false);
    setItems(list => [...list.filter(i => i.id !== updated.id), updated].sort((a, b) => a.name.localeCompare(b.name)));
    setEditing(current => current?.key === editorKey ? { ...current, item: updated } : current);
  };

  const onSaved = (saved: ManagedAttraction, wasNew: boolean) => {
    if (!alive.current) return;
    // An older refresh must not overwrite a successful mutation.
    seq.current++; setLoading(false);
    setItems((list) => [...list.filter(i => i.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
    // A late save can update the list, but must never dismiss a different editor.
    if (editing?.key === currentEditing.current?.key) {
      onDirty(false); setEditing(null);
      setQ(''); setTheme('All'); setStatus('All'); setAccess('All');
    }
    setFresh(saved.id);
    setNote(`${saved.name} was ${wasNew ? 'added' : 'updated'} and is ${saved.published ? 'live for visitors' : 'saved as a draft'}.`);
    window.setTimeout(() => alive.current && setFresh(''), 2500);
  };

  const confirmDelete = async () => {
    if (!del || delBusyRef.current || editorBusyRef.current) return;
    delBusyRef.current = true; publishEditorState(); setDelBusy(true); setDelErr('');
    try {
      await deleteAttraction(del);
      if (!alive.current) return;
      setItems((l) => l.filter((i) => i.id !== del.id));
      setNote(`${del.name} was deleted.`);
      if (editing?.item?.id === del.id) { onDirty(false); setEditing(null); }
      setDel(null);
    } catch (e) {
      if (alive.current) setDelErr(e instanceof CatalogueError ? e.message : 'The attraction could not be deleted.');
    } finally { delBusyRef.current = false; if (alive.current) { publishEditorState(); setDelBusy(false); } }
  };

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((i) => (theme === 'All' || attractionCategories(i).includes(theme)) && (status === 'All' || (status === 'Published') === i.published)
      && (access === 'All' || i.access?.stepFree === access) && (!s || i.name.toLowerCase().includes(s) || i.place.toLowerCase().includes(s)));
  }, [items, q, theme, status, access]);

  return (
    <main className="adm-main">
      <div className="adm-head">
        <div><div className="eyebrow">Attraction catalogue</div><h1>Places on the map</h1></div>
        <div className="adm-acts">
          <button className="adm-btn" onClick={() => { void load(); void loadCategories(); }} disabled={loading} data-testid="button-refresh"><RefreshCw size={15} /> Refresh</button>
          <button className="adm-btn" aria-expanded={categoriesOpen} aria-controls="admin-categories" onClick={() => {
            if (categoriesOpen && photoStateRef.current.locked) return;
            if (categoriesOpen && photoStateRef.current.dirty && !window.confirm('Discard this photo draft and close category management?')) return;
            setCategoriesOpen(!categoriesOpen);
            if (!categoriesOpen) void loadCategories();
          }} data-testid="button-manage-categories"><Tags size={15} /> Manage categories</button>
          <button className="adm-btn" aria-expanded={startOpen} aria-controls="admin-starting-areas" disabled={startOpen} onClick={() => setStartOpen(true)} data-testid="button-manage-starting-areas"><MapPin size={15} /> Manage starting areas</button>
          <button className="adm-btn pri" onClick={() => open()} data-testid="button-add-attraction"><Plus size={15} /> Add attraction</button>
        </div>
      </div>
      {categoriesOpen && <AdminCategories categories={categories} userId={userId} loading={categoriesLoading} error={categoryError}
        needsSetup={categoryNeedsSetup} onAdded={categoryAdded} onRemoved={categoryRemoved}
        onRefresh={() => void loadCategories()} onClose={() => setCategoriesOpen(false)} onPhotoState={onPhotoState} />}
      {startOpen && <AdminStartingAreas onClose={() => setStartOpen(false)} onDirty={onStartDirty} onNavigationState={onStartNavigationState} />}
      <div className="adm-tools adm-attraction-filters">
        <input className="adm-in" type="search" placeholder="Search by name or address" aria-label="Search attractions" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search" />
        <div>
          <label className="adm-lab" htmlFor="attraction-filter-category">Category</label>
          <select id="attraction-filter-category" className="adm-in" value={theme} onChange={(e) => setTheme(e.target.value)} data-testid="select-theme-filter">
            {['All', ...categoryOptions].map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div>
          <label className="adm-lab" htmlFor="attraction-filter-status">Publication status</label>
          <select id="attraction-filter-status" className="adm-in" value={status} onChange={(e) => setStatus(e.target.value)} data-testid="select-status-filter">
            {['All', 'Published', 'Draft'].map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div>
          <label className="adm-lab" htmlFor="attraction-filter-access">Step-free access</label>
          <select id="attraction-filter-access" className="adm-in" value={access} onChange={(e) => setAccess(e.target.value)} data-testid="select-access-filter">
            {['All', 'Yes', 'No', 'Unknown'].map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
      </div>
      <div aria-live="polite">{note && <div className="adm-msg ok" data-testid="status-admin-note">{note}</div>}</div>
      {error && <div className="adm-msg err" role="alert" data-testid="status-list-error">{error} <button className="adm-btn link" onClick={() => void load()} data-testid="button-retry-list">Try again</button></div>}
      <p className="adm-count" data-testid="text-attraction-count"><span>{shown.length} of {items.length} attractions</span><span>Drafts are hidden from visitors</span></p>
      {loading && items.length === 0 ? <div data-testid="status-list-loading">{[0, 1, 2, 3].map((n) => <div className="adm-skel" key={n} />)}</div>
        : shown.length === 0 && !error ? (
          <div className="adm-empty" data-testid="status-empty">
            <h3>{items.length ? 'Nothing matches those filters' : 'No attractions yet'}</h3>
            <p>{items.length ? 'Try a different search or clear the filters.' : 'Add the first place visitors can discover on a walk.'}</p>
            {items.length ? <button className="adm-btn" onClick={() => { setQ(''); setTheme('All'); setStatus('All'); setAccess('All'); }} data-testid="button-clear-filters">Clear filters</button>
              : <button className="adm-btn pri" onClick={() => open()} data-testid="button-add-first">Add attraction</button>}
          </div>
        ) : (
          <div className="adm-list" data-testid="list-attractions" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .2s' }}>
            {shown.map((i) => (
              <article key={i.id} className={`adm-row${fresh === i.id ? ' fresh' : ''}`} data-testid={`row-attraction-${i.id}`}>
                <div>
                  <div className="adm-kick"><span>{attractionCategories(i).join(' · ')}</span><span className={`adm-badge${i.published ? '' : ' draft'}`}>{i.published ? 'Published' : 'Draft'}</span></div>
                  <h3>{i.name}</h3><p>{i.place || 'No address given'}</p>
                  {i.access?.stepFree === 'yes' && <span className="adm-hint" data-testid={`access-stepfree-${i.id}`}>Step-free entrance</span>}
                </div>
                <div className="adm-acts">
                  <button className="adm-ibtn" onClick={() => open(i)} aria-label={`Edit ${i.name}`} data-testid={`button-edit-${i.id}`}><Pencil size={16} /></button>
                  <button className="adm-ibtn" onClick={() => { setDelErr(''); setDel(i); }} aria-label={`Delete ${i.name}`} data-testid={`button-delete-${i.id}`}><Trash2 size={16} /></button>
                </div>
              </article>
            ))}
          </div>
        )}

      {editing && (
        <div className="adm-ov" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} data-testid="overlay-editor">
          <section ref={editorPanel} data-walk-trap tabIndex={-1} className="adm-drawer" role="dialog" aria-modal="true" aria-label="Attraction editor">
            <DialogTrap target={editorPanel} onEscape={close} />
            <AdminEditor key={editing.key} item={editing.item} userId={userId} categories={categoryOptions} onSaved={onSaved} onRequestClose={close} onDirty={onDirty} onBusy={onEditorBusy} onItemChanged={updated => itemChanged(updated, editing.key)} />
          </section>
        </div>
      )}
      {pending && (
        <div className="adm-ov center" role="alertdialog" aria-modal="true" aria-labelledby="dd-t" data-testid="dialog-discard">
          <div ref={discardPanel} data-walk-trap tabIndex={-1} className="adm-dlg">
            <DialogTrap target={discardPanel} onEscape={() => setPending(null)} />
            <h2 id="dd-t">Discard unsaved changes?</h2><p>Your edits to this attraction have not been saved and will be lost.</p>
            <div className="adm-dlg-acts">
              <button className="adm-btn" data-autofocus onClick={() => setPending(null)} data-testid="button-keep-editing">Keep editing</button>
              <button className="adm-btn warn" disabled={editorBusy || delBusy} onClick={() => { if (editorBusyRef.current || delBusyRef.current) return; const a = pending; setPending(null); onDirty(false); a(); }} data-testid="button-confirm-discard">Discard changes</button></div></div>
        </div>
      )}
      {del && (
        <div className="adm-ov center" role="alertdialog" aria-modal="true" aria-labelledby="dl-t" data-testid="dialog-delete">
          <div ref={deletePanel} data-walk-trap tabIndex={-1} className="adm-dlg">
            <DialogTrap target={deletePanel} onEscape={() => { if (!delBusyRef.current) setDel(null); }} />
            <h2 id="dl-t">Delete {del.name}?</h2>
            <p>This removes the attraction permanently. It will be excluded from every planned walk and can no longer be recommended to visitors. If you only want it hidden for now, set it to draft instead.</p>
            {delErr && <div className="adm-msg err" role="alert" data-testid="status-delete-error">{delErr}</div>}
            <div className="adm-dlg-acts">
              <button className="adm-btn" data-autofocus onClick={() => setDel(null)} disabled={delBusy} data-testid="button-cancel-delete">Cancel</button>
              <button className="adm-btn warn" onClick={() => void confirmDelete()} disabled={delBusy} data-testid="button-confirm-delete">{delBusy ? 'Deleting…' : 'Delete permanently'}</button></div></div>
        </div>
      )}
    </main>
  );
}
