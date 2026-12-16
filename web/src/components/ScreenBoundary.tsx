import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

// Catches a crash in one screen so the rest of the app (the tab bar) keeps
// working. The screen's header is inside it, so it goes too. App.tsx gives each screen a new one by key,
// so moving to another tab clears it.
export class ScreenBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Screen crashed:', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="screen-crash" role="alert">
        <h1>Something went wrong on this screen</h1>
        <p className="muted">Your data is safe. Reload to try again, or pick another tab below.</p>
        <button className="primary" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
