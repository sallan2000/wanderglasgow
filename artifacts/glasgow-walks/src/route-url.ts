// Builds a cross-platform Google Maps directions URL from ordered places.
// Use saved coordinates rather than geocoding potentially ambiguous names.

export interface Coordinate {
  lat: number;
  lon: number;
}

export interface NavigationPoint extends Coordinate {
  name?: string;
}

export const GOOGLE_MAPS_MOBILE_MAX_WAYPOINTS = 3;
export const GOOGLE_MAPS_MOBILE_MAX_ROUTE_POINTS = GOOGLE_MAPS_MOBILE_MAX_WAYPOINTS + 2;
export const GOOGLE_MAPS_DESKTOP_MAX_WAYPOINTS = 9;
export const GOOGLE_MAPS_DESKTOP_MAX_ROUTE_POINTS = GOOGLE_MAPS_DESKTOP_MAX_WAYPOINTS + 2;

export interface GoogleMapsRouteSegment {
  points: NavigationPoint[];
  startIndex: number;
  endIndex: number;
  url: string;
}

function formatCoordinate(point: Coordinate): string {
  return `${point.lat.toFixed(6)},${point.lon.toFixed(6)}`;
}

export function buildGoogleMapsUrl(points: NavigationPoint[]): string {
  if (!Array.isArray(points) || points.length < 2) {
    return '';
  }

  const origin = formatCoordinate(points[0]);
  const destination = formatCoordinate(points[points.length - 1]);
  const waypoints = points.slice(1, -1).map(formatCoordinate);

  const googleParams = new URLSearchParams({
    api: '1',
    origin,
    destination,
    travelmode: 'walking',
  });
  if (waypoints.length > 0) {
    googleParams.set('waypoints', waypoints.join('|'));
  }
  return `https://www.google.com/maps/dir/?${googleParams.toString()}`;
}

export function buildGoogleMapsRouteSegments(
  points: NavigationPoint[],
  maxWaypoints = GOOGLE_MAPS_MOBILE_MAX_WAYPOINTS,
): GoogleMapsRouteSegment[] {
  if (!Number.isSafeInteger(maxWaypoints) || maxWaypoints < 0) throw new RangeError('Invalid waypoint limit');
  const maxRoutePoints = maxWaypoints + 2;
  if (!Array.isArray(points) || points.length <= maxRoutePoints) {
    return [];
  }

  const segments: GoogleMapsRouteSegment[] = [];
  let startIndex = 0;
  while (startIndex < points.length - 1) {
    const endIndex = Math.min(startIndex + maxRoutePoints - 1, points.length - 1);
    const segmentPoints = points.slice(startIndex, endIndex + 1);
    segments.push({
      points: segmentPoints,
      startIndex,
      endIndex,
      url: buildGoogleMapsUrl(segmentPoints),
    });
    // Reuse the previous segment's destination as the next segment's origin.
    startIndex = endIndex;
  }
  return segments;
}
