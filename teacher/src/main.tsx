import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('PrimeQuiz Teacher Portal crashed:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-dvh flex items-center justify-center px-4 bg-pq-paper dark:bg-pq-dark-paper">
          <div className="w-full max-w-sm rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-pq-dark-surface p-6 text-center space-y-3">
            <h1 className="text-base font-bold text-stone-900 dark:text-stone-100">
              Something went wrong
            </h1>
            <p className="text-xs text-stone-500 dark:text-stone-400 leading-relaxed">
              The Teacher Portal hit an unexpected error. Reloading usually fixes it —
              your saved exams and results are safe on the server.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold text-[13px] py-2.5 cursor-pointer"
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
