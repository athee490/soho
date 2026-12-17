import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode; onRecover: () => void };
type State = { error: Error | null };

export class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Feature route failed to render", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return <section className="card" role="alert" style={{ padding: 24 }}>
        <div className="eyebrow">This feature could not be opened</div>
        <h1 className="page-title">Something went wrong</h1>
        <p className="page-description">The current route failed to load. Your workspace remains available; return to the feature or reload this route.</p>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <button className="button primary" onClick={this.props.onRecover}>Back to Home</button>
          <button className="button" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      </section>;
    }
    return this.props.children;
  }
}
