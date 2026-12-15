import { createRoot } from 'react-dom/client';
import { TourDetail } from '../../src/App';
import type { Tour } from '../../src/tours';
import '../../src/index.css';

const count = new URLSearchParams(window.location.search).has('direct') ? 5 : 7;
const tour: Tour = {
  id: 'navigation-fixture', theme: 'History', title: 'Navigation fixture', subtitle: 'A curated walk',
  distanceKm: 2, minutes: 30, start: 'Glasgow',
  stops: Array.from({ length: count }, (_, i) => ({
    name: [0, 4, 6].includes(i) ? '' : `Sight ${i}`,
    place: 'Glasgow', story: 'Fixture story', lat: 55.86 + i * 0.001, lon: -4.25 - i * 0.001,
  })),
};
createRoot(document.getElementById('root')!).render(<TourDetail tour={tour} onClose={() => {}} notify={() => {}} />);
