import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { applyFreshLaunchHome } from './lib/pwaLaunch';

applyFreshLaunchHome();

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('PrimeQuiz crashed:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-dvh flex items-center justify-center px-4 bg-[var(--bg-grouped)]">
          <div className="w-full max-w-sm rounded-[18px] border border-[var(--separator)] bg-[var(--bg-cell)] shadow-[var(--shadow-lg)] p-6 text-center space-y-3">
            <h1 className="text-[13px] font-semibold tracking-[-0.02em] text-[var(--label)]">
              Something went wrong
            </h1>
            <p className="text-[13.5px] text-[var(--label-2)] leading-relaxed">
              Something went wrong. Reload the page. Your exams and results are safe.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="pq-btn pq-btn-primary w-full rounded-full bg-[var(--accent-fill)] hover:bg-[var(--accent-hover)] text-white font-semibold text-[13.5px] py-3 cursor-pointer transition-[background-color,box-shadow,transform] duration-150 active:scale-[0.95] touch-manipulation"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
