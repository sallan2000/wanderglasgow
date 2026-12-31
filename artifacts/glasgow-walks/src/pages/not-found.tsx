import { useEffect } from 'react';

export default function NotFound() {
  useEffect(() => {
    document.title = 'Page not found · Wander Glasgow';
  }, []);
  return (
    <main className="app-shell standalone-view" data-testid="page-not-found">
      <header className="topbar standalone-topbar">
        <a href={import.meta.env.BASE_URL} className="brand" aria-label="Wander Glasgow home">
          <span className="brand-mark"><span>W</span></span>
          <span className="brand-name">Wander Glasgow</span>
        </a>
      </header>
      <section className="standalone-card">
        <div className="eyebrow">Wander Glasgow · 404</div>
        <h1>Page not found</h1>
        <p>We could not find that page. Curated walks, categories and the walk planner all live on the home page.</p>
        <a className="button-primary" href={import.meta.env.BASE_URL} data-testid="link-back-home">Back to Wander Glasgow</a>
      </section>
    </main>
  );
}
