import { distanceKm, type Position } from './attractions';
import type { Tour } from './tours';

export function closestTours(tours: Tour[], origin: Position) {
  return tours
    .map((tour) => ({ tour, distance: distanceKm(origin, tour.stops[0]) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 3);
}
