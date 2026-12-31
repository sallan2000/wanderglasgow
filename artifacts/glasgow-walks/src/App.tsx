import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { ArrowDown, ArrowRight, Clock3, LocateFixed, MapPin, Navigation, Route as RouteIcon, X } from 'lucide-react';
import equal from 'fast-deep-equal';
import { useNearbyTours } from './hooks/use-nearby-tours';
import { useTourRoute } from './hooks/use-tour-route';
import { GpsAccuracyWarning } from './GpsAccuracyWarning';
import { MapTileNotice } from './map-tiles';
import GlasgowHeroMap from './GlasgowHeroMap';
import WalkPlanner from './WalkPlanner';
import { type Tour, type Theme } from './tours';
import { useAttractionCategories } from './hooks/use-attraction-categories';
import { DarkModeToggle } from '@/components/DarkModeToggle';
import { useCuratedWalks } from './hooks/use-curated-walks';
import EmailWalk from './EmailWalk';
import { curatedEmailWalk } from './walk-email';

import { isTheme, readThemePersistence, setThemePersistence } from './lib/theme';
import type { NavigationPoint } from './route-url';

import GoogleMapsNavigationLink from './GoogleMapsNavigationLink';
import AttractionImage, { useCatalogueImages } from './AttractionImage';
import CategoryImages, { useCategoryImages } from './CategoryImages';
import NotFound from './pages/not-found';

// The admin portal is a separate route; visitors never need its editor code.
const AdminPortal = lazy(() => import('./AdminPortal'));

function PublicApp() {
  const { theme: preferredTheme } = useTheme();
  const [rememberTheme, setRememberTheme] = useState(readThemePersistence);
  const categoryList = useAttractionCategories();
  const categoryImages = useCategoryImages(categoryList.categories);
  const curated = useCuratedWalks();
  const tours = curated.walks;
  const [activeTheme, setActiveTheme] = useState<Theme | 'All'>('All');
  const [plannerEntry, setPlannerEntry] = useState<{ mode: 'theme' | 'nearby'; theme?: Theme } | null>(null);
  const [selected, setSelected] = useState<Tour | null>(null);
  const { geoStatus, nearbyAccuracy, nearby, geoMessage, nearbyRef, requestNearby, clearNearby } = useNearbyTours(tours);
  const tourList = useMemo(() => tours.filter((tour) => activeTheme === 'All' || tour.theme === activeTheme), [activeTheme, tours]);
  // One pass instead of filtering the whole list once per category per render.
  const themeCounts = useMemo(() => {
    const counts = new Map<Theme, number>();
    for (const tour of tours) counts.set(tour.theme, (counts.get(tour.theme) ?? 0) + 1);
    return counts;
  }, [tours]);
  const themeCount = (theme: Theme) => {
    const count = themeCounts.get(theme) ?? 0;
    return count ? `${String(count).padStart(2, '0')} CURATED WALKS` : 'NO CURATED WALKS';
  };


  const handleRememberThemeChange = (remember: boolean) => {
    setRememberTheme(remember);
    setThemePersistence(remember, isTheme(preferredTheme) ? preferredTheme : 'system');
  };

  useEffect(() => {
    setSelected(current => {
      if (!current) return null;
      const next = tours.find(tour => tour.id === current.id);
      return next && equal(next, current) ? current : next ?? null;
    });
  }, [tours]);

  useEffect(() => {
    if (!selected) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [selected]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <a href="#top" className="brand" data-testid="link-home" aria-label="Wander Glasgow home">
          <span className="brand-mark"><span>W</span></span>
          <span className="brand-name">Wander Glasgow</span>
        </a>
        <nav className="nav-links" aria-label="Main navigation">
          <button onClick={() => document.getElementById('walks')?.scrollIntoView({ behavior: 'smooth' })} data-testid="nav-browse">Curated tours</button>
          <button onClick={() => { setPlannerEntry({ mode: 'theme' }); document.getElementById('planner')?.scrollIntoView({ behavior: 'smooth' }); }} data-testid="nav-themes">Explore by category</button>
          <button className="nav-pill" onClick={() => document.getElementById('planner')?.scrollIntoView({ behavior: 'smooth' })} data-testid="nav-planner">Plan my walk</button>
        </nav>
        <DarkModeToggle rememberTheme={rememberTheme} onRememberThemeChange={handleRememberThemeChange} />
      </header>

      <section className="hero" id="top">
        <div className="hero-copy">
          <div className="eyebrow">Your city guide, on foot</div>
          <h1>Glasgow is<br />better on foot.</h1>
          <p>Explore Glasgow’s places and stories on a curated walk, or plan a route around the things you want to see.</p>
          <div className="hero-actions">
            <button className="button-primary" onClick={() => document.getElementById('planner')?.scrollIntoView({ behavior: 'smooth' })} data-testid="button-plan-walk">
              <span className="hero-cta-wide">Plan a walk from where I am</span>
              <span className="hero-cta-compact">Plan my walk</span>
              <ArrowRight size={17} />
            </button>
            <button className="button-secondary" onClick={() => document.getElementById('walks')?.scrollIntoView({ behavior: 'smooth' })} data-testid="button-explore-walks">Browse curated walks <ArrowDown size={15} /></button>
          </div>
          <div className="hero-footnote">MADE FOR WANDERING · NO APP REQUIRED</div>
        </div>
        <GlasgowHeroMap />
      </section>

      <WalkPlanner entry={plannerEntry} categories={categoryList.categories} categoriesLoading={categoryList.loading}
        categoriesError={categoryList.error} onRetryCategories={() => void categoryList.reload()} />

      <div className="intro-strip">
        <span>01 / Pick categories</span>
        <strong>Follow your interests and discover another side of Glasgow.</strong>
        <span>02 / Take a turn</span>
      </div>

      <section className="section" id="themes">
        <div className="section-head">
          <div><div className="eyebrow">Explore by interest</div><h2>Choose a category.</h2></div>
          <p className="section-sub">Choose an interest to explore matching curated tours, or build your own walk.</p>
        </div>
        {categoryList.loading && <p className="section-sub" role="status">Loading categories…</p>}
        {categoryList.notice && <p className="section-sub" role="status">{categoryList.notice}</p>}
        {categoryList.error && <div className="planner-msg" role="alert">{categoryList.error} <button className="chip" onClick={() => void categoryList.reload()}>Try again</button></div>}
        <CategoryImages photos={categoryImages} selected={activeTheme} slideshow />
        <div className="theme-list">
          {categoryList.categories.map((theme, index) => (
            <button key={theme} className={`theme-button${activeTheme === theme ? ' active' : ''}`} onClick={() => { setActiveTheme(theme); document.getElementById('walks')?.scrollIntoView({ behavior: 'smooth' }); }} data-testid={`filter-theme-${theme.toLowerCase()}`} aria-pressed={activeTheme === theme}>
              <span><span className="theme-count">{String(index + 1).padStart(2, '0')} / {themeCount(theme)}</span><br /><span className="theme-name">{theme}</span></span><ArrowRight size={17} />
            </button>
          ))}
        </div>
      </section>

      <section className="section tour-area" id="walks">
        <div className="section-head">
          <div><div className="eyebrow">Curated routes around Glasgow</div><h2>{activeTheme === 'All' ? 'Explore the walks.' : `${activeTheme} walks.`}</h2></div>
          <p className="section-sub">Distances and walking times follow the walking network and exclude time at stops. Open a walk for its sights and route.</p>
        </div>
        <div className="tour-toolbar">
          <p data-testid="text-tour-count">{String(tourList.length).padStart(2, '0')} CURATED WALKS</p>
          {activeTheme !== 'All' && <button className="button-secondary" onClick={() => setActiveTheme('All')} data-testid="button-clear-filter">Show all walks <X size={14} /></button>}
          {activeTheme !== 'All' && <button className="button-secondary" onClick={() => { setPlannerEntry({ mode: 'theme', theme: activeTheme }); document.getElementById('planner')?.scrollIntoView({ behavior: 'smooth' }); }} data-testid="button-plan-selected-theme">Build a {activeTheme} walk <ArrowRight size={14} /></button>}
        </div>
        {activeTheme !== 'All' && <CategoryImages photos={categoryImages} selected={activeTheme} />}
        {curated.loading && tours.length === 0 && <p className="section-sub" role="status">Loading curated walks…</p>}
        {curated.notice && <p className="section-sub" role="status">{curated.notice}</p>}
        {curated.error && <div className="planner-msg" role="alert">{curated.error} <button className="chip" onClick={() => void curated.reload()}>Try again</button></div>}
        <div className="tour-list">
          {!curated.loading && !curated.error && tourList.length === 0 && <p className="section-sub">There are no curated tours for this category yet. Build a walk from its published attractions instead.</p>}
          {tourList.map((tour, index) => (
            <button type="button" className="tour-card" key={tour.id} aria-label={`Open ${tour.title}`} onClick={(event) => { event.currentTarget.focus(); setSelected(tour); }} data-testid={`card-tour-${tour.id}`}>
              <div><div className="tour-kicker">{tour.theme} · STARTS AT {tour.start}</div><h3>{tour.title}</h3><p>{tour.subtitle}</p><div className="tour-meta"><span><RouteIcon size={13} /> {tour.distanceKm.toFixed(1)} km</span><span><Clock3 size={13} /> {tour.minutes} min</span><span>{tour.stops.length} stops</span></div></div>
              <span className="tour-arrow"><ArrowRight size={16} /></span><span className="tour-number">{String(index + 1).padStart(2, '0')}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="nearby-panel" id="nearby">
        <div>
          <div className="eyebrow">Out and about?</div>
          <h2>Let Glasgow meet you where you are.</h2>
          <p>Share your location just this once to see the closest walk starts. Your position is used on this device only, unless you choose to start a routed walk.</p>
        </div>
        <button className="location-button" disabled={geoStatus === 'loading' || curated.loading || tours.length === 0 || !!curated.error} onClick={requestNearby} data-testid="button-find-nearby">
          <LocateFixed size={17} /> {geoStatus === 'loading' ? 'Finding your position…' : 'Find walks near me'}
        </button>
        {(geoStatus !== 'idle' && geoStatus !== 'loading') && (
          <div className="nearby-results" ref={nearbyRef} aria-live="polite">
            <div className={geoStatus === 'success' ? '' : 'geo-message'} data-testid="status-location">{geoMessage}</div>
            {nearbyAccuracy && <GpsAccuracyWarning accuracy={nearbyAccuracy.accuracy} onRetry={requestNearby} onChooseFixedStart={() => {
              clearNearby();
              document.getElementById('walks')?.scrollIntoView({ behavior: 'smooth' });
            }} fixedStartLabel="Browse walks by starting point" />}
            {nearby.map(({ tour, distance }) => (
              <button className="nearby-result" key={tour.id} onClick={(event) => { event.currentTarget.focus(); setSelected(tour); }} data-testid={`nearby-tour-${tour.id}`}>
                <span>{tour.title}<small style={{ display: 'block', marginTop: 4, fontWeight: 400 }}>Starts at {tour.start}</small></span>
                <span>{distance < 1 ? `${Math.round(distance * 1000)} m` : `${distance.toFixed(1)} km`} <ArrowRight size={14} /></span>
              </button>
            ))}
          </div>
        )}
      </section>

      <footer className="footer">
        <a href="#top" className="brand" data-testid="footer-brand"><span className="brand-mark"><span>W</span></span><span className="brand-name">Wander Glasgow</span></a>
        <span>Made for the city. Best enjoyed at your own pace.</span>
        <a href={`${import.meta.env.BASE_URL}admin`} data-testid="link-admin">Admin sign in</a>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" data-testid="link-osm-credit">Map data © OpenStreetMap contributors</a>
        <div className="privacy-cookie-notice" data-testid="text-privacy-cookie-notice">
          <p>
            Your theme choice is saved in this browser only while “Remember theme on this device” is on. Turn it off to remove the saved choice and stop future saves.
          </p>
          <details>
            <summary data-testid="toggle-privacy-details">View privacy details</summary>
            <div className="privacy-cookie-details">
              <p>This site does not use advertising or analytics trackers. If you choose to remember your theme, that choice is stored in this browser.</p>
              <p>We use Google Fonts for type, Supabase for walk information, and OpenStreetMap-powered services for maps and routes. Printing or downloading a walk sends only the approximate map area to the selected map-data service—not your itinerary or its stories. A route request sends your chosen starting point to the routing service; GPS coordinates are included only if you choose GPS. Optional itinerary emails are checked by Cloudflare and sent by Resend. These providers may receive technical information such as your IP address.</p>
            </div>
          </details>
        </div>
      </footer>

      {selected && <TourDetail tour={selected} onClose={() => setSelected(null)} />}
    </main>
  );
}

export function TourDetail({ tour, onClose }: { tour: Tour; onClose: () => void }) {
  const drawerRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (event.target instanceof Element && event.target.closest('[data-testid="form-email-walk"]')) return;
        event.preventDefault(); onCloseRef.current();
      } else if (event.key === 'Tab') {
        const items = Array.from(drawerRef.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), iframe, [tabindex]:not([tabindex="-1"])') ?? [])
          .filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden');
        const first = items[0], last = items[items.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || !drawerRef.current?.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !drawerRef.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', handleKey);
    closeRef.current?.focus();
    return () => { document.removeEventListener('keydown', handleKey); if (opener?.isConnected) opener.focus(); };
  }, []);
  const images = useCatalogueImages(true);
  const {
    mapRef, routeActionsRef, mapLoaded, mapFailure, setMapAttempt, tiles,
    routeState, routeError, routeInfo, routeSnapWarning, routeAccuracy, beginRoute,
  } = useTourRoute(tour, drawerRef);
  const googleMapsPoints: NavigationPoint[] = [
    ...tour.stops.map(stop => ({ lat: stop.lat, lon: stop.lon, name: stop.name })),
  ];

  return (
    <div className="detail-overlay" data-testid="overlay-tour-detail">
      <section ref={drawerRef} className="detail-drawer" role="dialog" aria-modal="true" aria-labelledby="detail-title" data-testid={`dialog-tour-${tour.id}`}>
        <div className="drawer-top"><button ref={closeRef} className="icon-button" onClick={onClose} aria-label="Close tour details" data-testid="button-dismiss-detail"><X size={18} /></button></div>
        <div className="eyebrow">{tour.theme} walk · starts at {tour.start}</div>
        <h2 id="detail-title">{tour.title}</h2>
        <div className="drawer-summary">{tour.subtitle}</div>
        <div className="drawer-stats"><span><RouteIcon size={14} /> {tour.distanceKm.toFixed(1)} km approx.</span><span><Clock3 size={14} /> {tour.minutes} min walking</span><span><MapPin size={14} /> {tour.stops.length} stops</span></div>
        <div ref={routeActionsRef}>
          <h3 className="stops-heading">Walking route</h3>
          <div role="status" aria-live="polite" aria-atomic="true">
            {(routeState === 'locating' || routeState === 'routing') && <p className="planner-note" data-testid="status-route-loading">{routeState === 'locating' ? 'Waiting for your location permission…' : 'Finding a route on the walking network…'}</p>}
            {routeState === 'ready' && routeInfo && <p className="planner-note" data-testid="status-route-ready">{routeInfo}</p>}
          </div>
          {routeError && routeState === 'error' && <div className="planner-msg" role="alert" data-testid="status-route-error">{routeError}</div>}
          {mapFailure && <div className="planner-msg" role="alert" data-testid="status-tour-map-error">
            {mapFailure === 'library' ? 'The map library or styles could not load. Check your connection.' : 'The interactive map could not be initialized. This is not a background-tile failure.'} The ordered stop list remains available below.
            <div style={{ marginTop: 10 }}><button type="button" className="chip" onClick={() => setMapAttempt(n => n + 1)} data-testid="button-tour-map-retry">Retry map</button></div>
          </div>}
          {routeSnapWarning && <div className="planner-msg" role="alert" data-testid="warning-route-snap">{routeSnapWarning}</div>}
          {routeAccuracy && <GpsAccuracyWarning accuracy={routeAccuracy.accuracy} onRetry={() => void beginRoute(true)} onChooseFixedStart={() => void beginRoute(false)} fixedStartLabel="Show walking route" />}
          <p className="map-credit">Stops are sent to the walking route service. Your location is shared only if you choose it. Google Maps may choose a different route.</p>
          <div className="route-actions">
            <button className="button-primary" onClick={() => beginRoute(false)} disabled={!mapLoaded || routeState === 'locating' || routeState === 'routing'} data-testid="button-route-tour-start">
              <Navigation size={16} /> {routeState === 'routing' ? 'Finding walking route…' : 'Show walking route'}
            </button>
            <GoogleMapsNavigationLink points={googleMapsPoints} testId="button-open-tour-navigation" label="Open in Google Maps" compact />
            <button className="button-secondary" onClick={() => beginRoute(true)} disabled={!mapLoaded || routeState === 'locating' || routeState === 'routing'} data-testid="button-start-walking-route">{routeState === 'locating' ? 'Requesting location…' : 'Start from my location'} <ArrowRight size={14} /></button>
          </div>
          <p className="map-credit">The route starts at the first stop unless you choose your location. Check opening hours and access locally.</p>
        </div>

        <div className="map-wrap">
          {!mapLoaded && !mapFailure && <div className="map-loading" role="status" data-testid="status-map-loading">Loading the interactive map…</div>}
          <div className="map-canvas" ref={mapRef} data-testid="map-tour" />
        </div>
        {routeState === 'ready' && <p className="planner-note">Gaps from requested locations to the network are not included in the distance or checked for walkability. Check access locally.</p>}
        {mapLoaded && <MapTileNotice tiles={tiles} preserved="Your stop markers and any calculated walking route remain on the map. Routing and the stop list are still available." testId="tour-map" />}
        <div className="map-credit">Map tiles © OpenStreetMap contributors · The dashed overview line is a stop-order guide, not pedestrian routing.</div>
        <h3 className="stops-heading">Your stops, in order</h3>
        {tour.stops.map((stop, index) => (
          <article className="stop-row" key={stop.name} data-testid={`stop-${tour.id}-${index + 1}`}>
            <div className="stop-num">{String(index + 1).padStart(2, '0')}</div>
            <div><h4>{stop.name}</h4><p>{stop.place} · {stop.story}</p><AttractionImage images={stop.attractionId ? images?.get(stop.attractionId) : undefined} retryToken={images} /></div>
          </article>
        ))}
        <EmailWalk walk={curatedEmailWalk(tour)} title={tour.title} />
        <button
          type="button"
          className="button-secondary detail-close-bottom"
          onClick={onClose}
          data-testid="button-close-detail-bottom"
        >
          Close walk details
        </button>
      </section>
    </div>
  );
}

// The public app has exactly two routes: the home page and /admin (relative to
// BASE_URL). Browser test fixtures mount <App /> directly from their own .html
// documents, so those paths do not go through this route check.
function routeFor(pathname: string): 'home' | 'admin' | 'not-found' {
  const base = import.meta.env.BASE_URL;
  const path = (pathname.startsWith(base) ? pathname.slice(base.length) : pathname)
    .replace(/^\/+/, '').replace(/\/+$/, '');
  if (path === '' || path === 'index.html' || path.startsWith('tests/')) return 'home';
  if (path === 'admin') return 'admin';
  return 'not-found';
}

function App() {
  const route = routeFor(window.location.pathname);
  useEffect(() => {
    if (route !== 'admin') return;
    document.title = 'Attraction administration · Wander Glasgow';
    const robots = document.createElement('meta');
    robots.name = 'robots'; robots.content = 'noindex, nofollow';
    document.head.appendChild(robots);
    return () => robots.remove();
  }, [route]);
  if (route === 'admin') {
    return <Suspense fallback={<div className="adm" role="status">Loading administration…</div>}><AdminPortal /></Suspense>;
  }
  if (route === 'not-found') return <NotFound />;
  return <PublicApp />;
}

export default App;