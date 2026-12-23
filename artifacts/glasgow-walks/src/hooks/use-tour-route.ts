import { useEffect, useRef, useState, type RefObject } from 'react';
import { loadLeaflet, getPositionWithAccuracy } from '../browser-helpers';
import { useMapTiles } from '../map-tiles';
import { assessRouteSnap, snapWarning } from '../route-snap';
import { readWalkingRoute } from '../walking-route';
import { distanceKm } from '../attractions';
import type { Tour } from '../tours';

export function useTourRoute(tour: Tour, drawerRef: RefObject<HTMLElement | null>) {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstance = useRef<any>(null);
  const routeLayer = useRef<any>(null);
  const routeActionsRef = useRef<HTMLDivElement>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapFailure, setMapFailure] = useState<'library' | 'construction' | null>(null);
  const [mapAttempt, setMapAttempt] = useState(0);
  const tiles = useMapTiles();
  const [routeState, setRouteState] = useState<'idle' | 'locating' | 'routing' | 'ready' | 'error'>('idle');
  const [routeError, setRouteError] = useState('');
  const [routeInfo, setRouteInfo] = useState('');
  const [routeSnapWarning, setRouteSnapWarning] = useState<string | null>(null);
  const [routeAccuracy, setRouteAccuracy] = useState<{ accuracy: number | null } | null>(null);
  const routeRun = useRef(0);
  const routeAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    let active = true;
    let constructed = false;
    let detachTiles: (() => void) | undefined;
    let resize: ReturnType<typeof setTimeout> | undefined;
    routeRun.current++;
    routeAbort.current?.abort();
    setMapLoaded(false);
    setMapFailure(null);
    setRouteState('idle');
    setRouteError('');
    setRouteInfo('');
    setRouteSnapWarning(null);
    setRouteAccuracy(null);
    routeLayer.current = null;
    loadLeaflet()
      .then((L) => {
        if (!active || !mapRef.current || mapInstance.current) return;
        constructed = true;
        const map = L.map(mapRef.current, {
          scrollWheelZoom: false,
          zoomControl: true,
          attributionControl: true,
        });
        mapInstance.current = map;
        map.setView([tour.stops[0].lat, tour.stops[0].lon], 14);
        detachTiles = tiles.attach(L, map);
        const bounds: [number, number][] = [];
        tour.stops.forEach((stop, index) => {
          const point: [number, number] = [stop.lat, stop.lon];
          bounds.push(point);
          const label = document.createElement('span');
          label.textContent = `${index + 1}. ${stop.name}`;
          L.circleMarker(point, {
            radius: 8,
            color: '#f5f2e9',
            weight: 3,
            fillColor: '#d86543',
            fillOpacity: 1,
          })
            .addTo(map)
            .bindTooltip(label, { direction: 'top', offset: [0, -8] });
        });
        L.polyline(bounds, { color: '#d86543', opacity: 0.5, weight: 3, dashArray: '5 8' }).addTo(map);
        map.fitBounds(bounds, { padding: [34, 34] });
        mapInstance.current = map;
        setMapLoaded(true);
        resize = setTimeout(() => {
          if (active) map.invalidateSize();
        }, 100);
      })
      .catch(() => {
        if (!active) return;
        detachTiles?.();
        mapInstance.current?.remove();
        mapInstance.current = null;
        setMapFailure(constructed ? 'construction' : 'library');
      });
    return () => {
      active = false;
      clearTimeout(resize);
      detachTiles?.();
      routeRun.current++;
      routeAbort.current?.abort();
      if (mapInstance.current) {
        mapInstance.current.remove();
        mapInstance.current = null;
      }
    };
  }, [tour, mapAttempt, tiles.attach]);

  const beginRoute = async (useGps: boolean) => {
    // Leave space for the status inserted above the buttons and browser scroll anchoring.
    if (drawerRef.current && routeActionsRef.current) {
      drawerRef.current.scrollTo({
        top:
          drawerRef.current.scrollTop +
          routeActionsRef.current.getBoundingClientRect().top -
          drawerRef.current.getBoundingClientRect().top -
          100,
        behavior: 'instant',
      });
    }
    const run = ++routeRun.current;
    routeAbort.current?.abort();
    const controller = new AbortController();
    routeAbort.current = controller;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    setRouteState(useGps ? 'locating' : 'routing');
    setRouteError('');
    setRouteInfo('');
    setRouteSnapWarning(null);
    setRouteAccuracy(null);
    if (routeLayer.current) {
      routeLayer.current.remove();
      routeLayer.current = null;
    }
    try {
      if (!mapInstance.current || !window.L) throw new Error('Map is not ready.');
      const firstStop = { lat: tour.stops[0].lat, lon: tour.stops[0].lon };
      const gpsPosition = useGps ? await getPositionWithAccuracy() : null;
      const position = gpsPosition ?? firstStop;
      if (run !== routeRun.current) return;
      if (gpsPosition) setRouteAccuracy({ accuracy: gpsPosition.accuracy });
      if (useGps && distanceKm(position, firstStop) > 25) {
        throw Object.assign(
          new Error(
            'You appear to be outside Glasgow. Choose “Show walking route” to plan the walk without your location.',
          ),
          { code: 0 },
        );
      }
      setRouteState('routing');
      const stops = tour.stops.map((stop) => ({ lat: stop.lat, lon: stop.lon }));
      const points = useGps ? [position, ...stops] : stops;
      const coordinates = points.map((point) => `${point.lon},${point.lat}`).join(';');
      const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${coordinates}?overview=full&geometries=geojson`;
      timeout = setTimeout(() => controller.abort(), 30000);
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Walking service returned ${response.status}.`);
      const result = await response.json();
      const pedestrianRoute = readWalkingRoute(result);
      if (!pedestrianRoute) throw new Error('The walking service returned no route.');
      if (run !== routeRun.current || !mapInstance.current) return;
      const L = window.L;
      const route = L.geoJSON(pedestrianRoute.geometry, {
        style: { color: '#183a36', weight: 5, opacity: 0.9 },
      });
      routeLayer.current = route.addTo(mapInstance.current);
      const startMarker = L.circleMarker([position.lat, position.lon], {
        radius: 7,
        color: '#fff9e8',
        weight: 3,
        fillColor: '#183a36',
        fillOpacity: 1,
      }).bindTooltip(useGps ? 'You are here' : 'Tour start');
      routeLayer.current.addLayer(startMarker);
      mapInstance.current.fitBounds(route.getBounds(), { padding: [35, 35] });
      setRouteInfo(
        `Walking route from ${useGps ? 'your location' : 'the tour start'} · ${(pedestrianRoute.distance / 1000).toFixed(1)} km · about ${Math.ceil(pedestrianRoute.duration / 60)} min, excluding stops`,
      );
      setRouteSnapWarning(snapWarning(assessRouteSnap(points, result.waypoints)));
      setRouteState('ready');
    } catch (error) {
      if (run !== routeRun.current) return;
      const geoError = error as GeolocationPositionError & { code?: number };
      if (geoError.code === 1) {
        setRouteState('error');
        setRouteError(
          'Location permission was declined. No coordinates were saved. Choose “Show walking route” to get a route without GPS.',
        );
      } else if (geoError.code === 2 || geoError.code === 3) {
        setRouteState('error');
        setRouteError(
          'Current location is unavailable. Try “Start from my location” again or choose “Show walking route” without GPS.',
        );
      } else if (geoError.code === 0) {
        setRouteState('error');
        setRouteError(geoError.message);
      } else {
        setRouteState('error');
        setRouteError(
          'The walking service could not provide a route just now. No pedestrian route has been drawn; please try again.',
        );
      }
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  };

  return {
    mapRef,
    routeActionsRef,
    mapLoaded,
    mapFailure,
    setMapAttempt,
    tiles,
    routeState,
    routeError,
    routeInfo,
    routeSnapWarning,
    routeAccuracy,
    beginRoute,
  };
}
