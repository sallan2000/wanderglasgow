// 50 m allows ordinary mapping/GPS imprecision while flagging a meaningful
// gap; it is a review threshold, not proof that any connector is walkable.
export const SNAP_REVIEW_METERS = 50;
type Point = { lat: number; lon: number };
export type SnapAssessment = { maxDistanceMeters: number | null; distantIndices: number[]; unverifiedIndices: number[] };

export function assessRouteSnap(points: Point[], waypoints: unknown): SnapAssessment {
  const distantIndices: number[] = [], unverifiedIndices: number[] = [];
  let maxDistanceMeters: number | null = null;
  const entries = Array.isArray(waypoints) && waypoints.length === points.length ? waypoints : [];
  points.forEach((point, index) => {
    const location: unknown = entries[index]?.location;
    if (!Array.isArray(location) || location.length !== 2 ||
        typeof location[0] !== 'number' || !Number.isFinite(location[0]) || Math.abs(location[0]) > 180 ||
        typeof location[1] !== 'number' || !Number.isFinite(location[1]) || Math.abs(location[1]) > 90) {
      unverifiedIndices.push(index);
      return;
    }
    const radians = Math.PI / 180;
    const dLat = (location[1] - point.lat) * radians, dLon = (location[0] - point.lon) * radians;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(point.lat * radians) * Math.cos(location[1] * radians) * Math.sin(dLon / 2) ** 2;
    const distance = 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, a)));
    maxDistanceMeters = Math.max(maxDistanceMeters ?? 0, distance);
    if (distance > SNAP_REVIEW_METERS) distantIndices.push(index);
  });
  return { maxDistanceMeters, distantIndices, unverifiedIndices };
}

export function snapWarning(assessment: SnapAssessment): string | null {
  const messages: string[] = [];
  if (assessment.distantIndices.length) messages.push(`The walking service placed ${assessment.distantIndices.length === 1 ? 'a point' : 'points'} more than ${SNAP_REVIEW_METERS} m from the requested location (up to ${Math.ceil(assessment.maxDistanceMeters ?? 0)} m). Review the start and stops on the map.`);
  if (assessment.unverifiedIndices.length) messages.push('Unable to verify how closely the walking service matched every requested location.');
  if (!messages.length) return null;
  messages.push('The route covers the walking network only; gaps to the requested locations are not checked for walkability or included in the distance and time. Check access locally.');
  return messages.join(' ');
}
