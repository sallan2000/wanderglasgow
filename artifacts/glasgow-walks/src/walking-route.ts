export type WalkingRoute = {
  distance: number;
  duration: number;
  geometry: { type: 'LineString'; coordinates: [number, number][] };
};

function validPoint(point: unknown): point is [number, number] {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    Number.isFinite(point[0]) &&
    Math.abs(point[0]) <= 180 &&
    Number.isFinite(point[1]) &&
    Math.abs(point[1]) <= 90
  );
}

export function readWalkingRoute(response: unknown): WalkingRoute | null {
  if (
    !response ||
    typeof response !== 'object' ||
    !('code' in response) ||
    response.code !== 'Ok' ||
    !('routes' in response) ||
    !Array.isArray(response.routes)
  )
    return null;
  const route = response.routes[0];
  const coordinates = route?.geometry?.coordinates;
  if (
    route?.geometry?.type !== 'LineString' ||
    !Array.isArray(coordinates) ||
    coordinates.length < 2 ||
    !coordinates.every(validPoint) ||
    !Number.isFinite(route.distance) ||
    route.distance < 0 ||
    !Number.isFinite(route.duration) ||
    route.duration < 0
  )
    return null;
  return route;
}
