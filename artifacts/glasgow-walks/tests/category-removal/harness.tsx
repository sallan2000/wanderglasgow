import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import AdminCategories from '../../src/AdminCategories';
import AdminManager from '../../src/AdminManager';
import AdminPortal from '../../src/AdminPortal';
import { supabase } from '../../src/attraction-store';
import '../../src/CategoryImages.css';
import '../../src/index.css';
import '../../src/admin.css';

const fixture = {
  categories: ['Art', 'History', 'Sport'],
  usage: [
    { category_name: 'Art', attraction_count: 1, curated_walk_count: 0 },
    { category_name: 'History', attraction_count: 3, curated_walk_count: 2 },
    { category_name: 'Sport', attraction_count: 2, curated_walk_count: 1 },
  ],
};

function Harness() {
  const [categories, setCategories] = useState(fixture.categories);
  const [notice, setNotice] = useState('');
  return <>
    <AdminCategories categories={categories} userId="fixture-admin-a" loading={false} error="" needsSetup={false}
      onAdded={name => setCategories(current => [...current, name])}
      onRemoved={(name, replacement) => setCategories(current => current.filter(category => category !== name))}
      onRefresh={() => {}} onClose={() => {}} />
    <p role="status" data-testid="fixture-category-notice">{notice}</p>
    <button type="button" data-testid="fixture-restore-notice" onClick={() => setNotice('ready')}>Fixture</button>
  </>;
}

const params = new URLSearchParams(location.search);
(window as unknown as { fixtureAuth: NonNullable<typeof supabase>['auth'] }).fixtureAuth = supabase!.auth;
createRoot(document.getElementById('root')!).render(params.has('portal') ? <AdminPortal /> : params.has('attractions')
  ? <AdminManager userId="fixture-admin-a" onSignOut={() => {}} onStartingAreaState={() => {}} /> : <Harness />);
