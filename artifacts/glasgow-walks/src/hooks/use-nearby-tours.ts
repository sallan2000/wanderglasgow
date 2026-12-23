import { useEffect, useMemo, useReducer, useRef } from 'react';
import { closestTours } from '../nearby';
import type { Tour } from '../tours';
import { getPositionWithAccuracy, type PositionWithAccuracy } from '../browser-helpers';
type NearbyState =
  | { status: 'idle' | 'loading' }
  | { status: 'success'; position: PositionWithAccuracy }
  | { status: 'denied' | 'unavailable' | 'error'; message: string };

function nearbyReducer(state: NearbyState, action: NearbyState): NearbyState {
  if (action.status === 'idle' || action.status === 'loading') return action;
  return state.status === 'loading' ? action : state;
}

function locationMessage(status: NearbyState['status'], message: string) {
  if (status === 'denied')
    return 'Location permission was declined. No coordinates were saved. Choose any walk below to browse its stops and map.';
  if (status === 'unavailable')
    return 'Your position could not be found. Check your device location settings, or browse walks by their listed starting point.';
  if (status === 'error')
    return message || 'Location could not be checked. You can still explore all walks without it.';
  return message;
}

export function useNearbyTours(tours: Tour[]) {
  const [location, dispatchLocation] = useReducer(nearbyReducer, { status: 'idle' });
  const geoStatus = location.status;
  const nearbyAccuracy = location.status === 'success' ? location.position : null;
  const nearby = useMemo(
    () => (nearbyAccuracy ? closestTours(tours, nearbyAccuracy) : []),
    [tours, nearbyAccuracy],
  );
  const geoMessage =
    location.status === 'success'
      ? nearby.length
        ? 'Closest starting points, shown by straight-line distance rather than walking distance. Your coordinates stay on this device.'
        : 'There are no curated walks available at the moment.'
      : 'message' in location
        ? location.message
        : '';
  const nearbyRun = useRef(0);
  useEffect(
    () => () => {
      nearbyRun.current++;
    },
    [],
  );
  const nearbyRef = useRef<HTMLDivElement>(null);
  const requestNearby = async () => {
    const run = ++nearbyRun.current;
    dispatchLocation({ status: 'loading' });
    try {
      const position = await getPositionWithAccuracy();
      if (run !== nearbyRun.current) return;
      dispatchLocation({ status: 'success', position });
      window.setTimeout(
        () => nearbyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }),
        50,
      );
    } catch (error) {
      if (run !== nearbyRun.current) return;
      const geoError = error as GeolocationPositionError & { code?: number };
      const status: NearbyState['status'] =
        geoError.code === 1 ? 'denied' : geoError.code === 2 || geoError.code === 3 ? 'unavailable' : 'error';
      dispatchLocation({ status, message: locationMessage(status, geoError.message) });
    }
  };

  function clearNearby() {
    nearbyRun.current++;
    dispatchLocation({ status: 'idle' });
  }
  return { geoStatus, nearbyAccuracy, nearby, geoMessage, nearbyRef, requestNearby, clearNearby };
}
