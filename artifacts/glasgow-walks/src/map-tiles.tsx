import { useCallback, useRef, useState } from 'react';

// Retry only the background layer, never the map or its route/pin overlays.
export function useMapTiles() {
  const binding = useRef<{ retry: () => void } | null>(null);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const attach = useCallback((L: any, map: any) => {
    setFailed(false);
    setRetrying(false);
    let disconnect: (() => void) | undefined;
    const remove = () => {
      const cleanup = disconnect;
      disconnect = undefined;
      cleanup?.();
    };
    const connect = () => {
      let batchFailed = false;
      let loaded = 0;
      const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        // One buffered ring and no mid-zoom fetches cut tile requests during
        // pan/zoom without changing when the visible tiles are loaded.
        keepBuffer: 1,
        updateWhenZooming: false,
        referrerPolicy: 'strict-origin-when-cross-origin',
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      });
      const handlers = {
        loading: () => { batchFailed = false; loaded = 0; },
        tileerror: () => { batchFailed = true; setFailed(true); },
        tileload: () => { loaded++; },
        load: () => {
          // One successful tile must not hide a partial provider failure.
          if (!batchFailed && loaded > 0) setFailed(false);
          setRetrying(false);
        },
      };
      disconnect = () => {
        tiles.off(handlers);
        tiles.remove();
      };
      tiles.on(handlers);
      tiles.addTo(map);
    };
    const session = { retry: () => {
      setRetrying(true);
      try {
        // Redraw can reuse an in-flight Leaflet batch. A new layer isolates its events.
        remove();
        connect();
      } catch {
        remove();
        setFailed(true);
        setRetrying(false);
      }
    } };
    try {
      connect();
    } catch (error) {
      remove();
      throw error;
    }
    binding.current = session;
    return () => {
      if (binding.current === session) binding.current = null;
      remove();
    };
  }, []);
  const retry = useCallback(() => {
    binding.current?.retry();
  }, []);
  return { attach, failed, retrying, retry };
}

export function MapTileNotice({
  tiles,
  preserved,
  testId,
  noticeTestId = `status-${testId}-tiles-error`,
  className = 'planner-msg',
  retryClassName = 'chip',
  retryLabel,
}: {
  tiles: ReturnType<typeof useMapTiles>;
  preserved: string;
  testId: string;
  noticeTestId?: string;
  className?: string;
  retryClassName?: string;
  retryLabel?: string;
}) {
  if (!tiles.failed) return null;
  return (
    <div className={className} role="alert" data-testid={noticeTestId}>
      OpenStreetMap background tiles could not load. Check your connection or try again later. {preserved}
      <div style={{ marginTop: 10 }}>
        <button type="button" className={retryClassName} onClick={tiles.retry} disabled={tiles.retrying} data-testid={`button-${testId}-tiles-retry`}>
          {retryLabel ?? (tiles.retrying ? 'Retrying background…' : 'Retry map background')}
        </button>
      </div>
    </div>
  );
}