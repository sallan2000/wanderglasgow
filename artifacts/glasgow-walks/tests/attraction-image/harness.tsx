import { createRoot } from 'react-dom/client';
import AdminManager from '../../src/AdminManager';
import AdminPortal from '../../src/AdminPortal';
import { supabase } from '../../src/attraction-store';
import '../../src/index.css';
import '../../src/admin.css';
const root = createRoot(document.getElementById('root')!);
Object.assign(window, { fixtureAuth: supabase?.auth, fixtureUnmount: () => root.unmount() });
root.render(new URLSearchParams(location.search).has('portal')
  ? <AdminPortal /> : <div className="adm"><AdminManager userId="fixture-admin-a" onSignOut={() => {}} onStartingAreaState={() => {}} /></div>);
