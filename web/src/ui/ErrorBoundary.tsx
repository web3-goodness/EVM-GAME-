import { Component, type ReactNode } from "react";

/** Keeps one broken view (a map, a replay) from blanking the whole page: shows what went wrong and a way back. */
export class ErrorBoundary extends Component<{ children: ReactNode; what: string; onBack?: () => void }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(`${this.props.what} failed:`, error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="center-screen">
        <div className="card">
          <h2>The {this.props.what} could not be shown</h2>
          <p className="muted small">{this.state.error.message}</p>
          <button onClick={() => this.setState({ error: null })}>Try again</button>
          {this.props.onBack && (
            <button className="ghost" onClick={this.props.onBack}>
              Back
            </button>
          )}
        </div>
      </div>
    );
  }
}
