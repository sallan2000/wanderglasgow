import { createRoot } from 'react-dom/client';
import { act } from 'react';
import WalkPlanner from '../../src/WalkPlanner';
import { TourDetail } from '../../src/App';
import { fixtureAttractions } from '../walk-browser/map-fixture-state';
import { state } from './catalogue';
import { loadPublicCatalogue as loadRealPublicCatalogue } from '../../src/attraction-store';
import '../../src/index.css';
const key = (c: string) => `attractions/${c.repeat(64)}/12345678-1234-1234-1234-123456789abc.jpg`;
Object.assign(fixtureAttractions[0], { image: { key: key('a'), alt: 'First photo', credit: 'Photo by A' } });
Object.assign(fixtureAttractions[1], { image: { key: key('b'), alt: 'Second photo', credit: 'Photo by B' } });
const stops = [{ name:'Linked stop', place:'Place', lat:55.86, lon:-4.25, story:'Story', attractionId:fixtureAttractions[0].id }, { name:'Unlinked stop', place:'Place', lat:55.86, lon:-4.25, story:'Story' }, {name:'Missing stop', place:'Place', lat:55.86, lon:-4.25, story:'Story', attractionId:'missing'}];
const tour = { id:'photo-walk', title:'Photo walk', subtitle:'Example', theme:'History', start:'Place', distanceKm:1, minutes:10, stops };
const root = createRoot(document.getElementById('root')!);
// Await the catalogue promise and React's resulting commit before absence assertions.
const refresh = async () => { await act(async () => { window.dispatchEvent(new Event('focus')); }); };
Object.assign(window, { photoFixture: { state, key, fixtureAttractions, loadRealPublicCatalogue, refresh, unmount: () => root.unmount() } });
root.render(location.search.includes('planner') ? <WalkPlanner categories={['History']} categoriesLoading={false} categoriesError="" onRetryCategories={() => {}} /> : <TourDetail tour={tour} onClose={() => {}} notify={() => {}} />);
