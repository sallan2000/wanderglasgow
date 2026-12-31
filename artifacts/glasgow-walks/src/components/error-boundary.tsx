import {
  Component,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';

export interface ErrorFallbackProps {
  error: Error;
  resetError: () => void;
}

interface ErrorBoundaryProps {
  children: ReactNode;
  FallbackComponent?: ComponentType<ErrorFallbackProps>;
  /** Changing this clears a caught error. Pass the route to recover on navigation. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  error: Error | null;
}

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }
  if (typeof value === 'string') {
    return new Error(value);
  }
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
}

function DefaultFallback({ error, resetError }: ErrorFallbackProps) {
  return (
    <main className="app-shell standalone-view" data-testid="page-error">
      <header className="topbar standalone-topbar">
        <a href={import.meta.env.BASE_URL} className="brand" aria-label="Wander Glasgow home">
          <span className="brand-mark"><span>W</span></span>
          <span className="brand-name">Wander Glasgow</span>
        </a>
      </header>
      <section className="standalone-card" role="alert">
        <div className="eyebrow">Wander Glasgow · Could not load</div>
        <h1>Something went wrong</h1>
        <p>This error stopped the whole Wander Glasgow app, so the walks and planner are not available until it is retried. Try again, reload the page, or return to the home page.</p>
        {/* Dev only: messages can carry API responses and other internals. */}
        {import.meta.env.DEV ? (
          <pre className="standalone-error-detail">{error.message || String(error)}</pre>
        ) : null}
        <div className="standalone-actions">
          <button type="button" className="button-primary" onClick={resetError}>Try again</button>
          <a className="button-secondary" href={import.meta.env.BASE_URL}>Back to Wander Glasgow</a>
          <a className="button-secondary" href={window.location.href}>Reload this page</a>
        </div>
      </section>
    </main>
  );
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: toError(error) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(
      'ErrorBoundary caught an error:',
      toError(error),
      info.componentStack,
    );
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.error !== null &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.resetError();
    }
  }

  resetError = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (error === null) {
      return this.props.children;
    }
    const Fallback = this.props.FallbackComponent ?? DefaultFallback;
    return <Fallback error={error} resetError={this.resetError} />;
  }
}
