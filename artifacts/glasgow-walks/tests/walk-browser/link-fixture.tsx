import { createRoot } from 'react-dom/client';
import AdminWalkEditor from '../../src/AdminWalkEditor';
import { validateWalk } from '../../src/walk-validation';
import { state, configureSaveFixture } from './transport';
import '../../src/index.css';
import '../../src/admin.css';

configureSaveFixture(true);
const access = { stepFree: 'yes' as const, accessibleToilet: 'no' as const, seating: 'unknown' as const, notes: 'Keep access' };
const stops = [
  { name: '  Cathedral ', place: 'Original address', lat: 55.862, lon: -4.234, story: 'Original cathedral story', access },
  { name: 'Square', place: 'Square', lat: 55.86, lon: -4.25, story: 'Original square story', attractionId: 'missing-id' },
  { name: 'Duplicate', place: 'Elsewhere', lat: 55.85, lon: -4.2, story: 'Original duplicate story', attractionId: undefined },
];
const walk = { id: 'walk-id', title: 'Fixture Glasgow walk', subtitle: 'Fixture walk subtitle', theme: 'History', stops, distanceKm: 2.4, minutes: 32, start: stops[0].name, published: true, updatedAt: 'version-1' };
const base = { description: 'Catalogue item description', theme: 'History', published: true };
const attractions = [
  { ...base, id: 'cat-id', name: 'cathedral', place: 'Different address', lat: 55.862, lon: -4.234 },
  { ...base, id: 'other-id', name: 'Different place', place: 'Other address', lat: 55.8, lon: -4.1 },
  { ...base, id: 'draft-other', name: 'Draft other', place: 'Other address', lat: 55.81, lon: -4.11, published: false },
  { ...base, id: 'dup-1', name: 'Duplicate', place: 'Elsewhere', lat: 55.85, lon: -4.2 },
  { ...base, id: 'dup-2', name: 'duplicate', place: 'Elsewhere', lat: 55.85, lon: -4.2 },
];
Object.assign(window, { linkFixture: { state, walk, validateWalk } });
const params = new URLSearchParams(location.search);
const outage = params.has('outage');
if (params.has('linked')) stops[0].attractionId = 'other-id';
createRoot(document.getElementById('root')!).render(<AdminWalkEditor walk={walk} categories={['History']} attractions={attractions} attractionsLoading={params.has('loading')} attractionsError={outage ? 'Catalogue unavailable' : ''} onReloadSources={() => {}} onSaved={() => {}} onClose={() => {}} />);
