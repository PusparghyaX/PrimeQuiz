import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initTheme } from './utils/theme';

initTheme();

class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-dvh bg-stone-50 flex items-center justify-center p-4">
          <div className="max-w-sm w-full rounded-xl border border-stone-200 bg-white p-5 text-center space-y-3 shadow-sm">
            <h1 className="text-base font-bold text-stone-900">Something went wrong</h1>
            <p className="text-xs text-stone-600 leading-relaxed">
              The app hit an unexpected error. Your saved attempts and results on this
              device are not affected.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-10 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
            >
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
