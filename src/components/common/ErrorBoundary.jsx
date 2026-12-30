import React from 'react';
import * as Sentry from '@sentry/react';

// Class component because React has no hook equivalent of
// getDerivedStateFromError / componentDidCatch yet.
export class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error, info) {
        console.error('Uncaught error in the component tree:', error, info.componentStack);
        // No-op if Sentry was never initialized (no VITE_SENTRY_DSN set).
        Sentry.captureException(error, { extra: { componentStack: info.componentStack } });
    }

    render() {
        if (this.state.hasError) {
            // A route-level boundary passes its own in-page fallback so the
            // header and nav tabs stay usable; the root boundary falls back
            // to this full-page one when nothing else is left standing.
            return this.props.fallback ?? (
                <div className="flex items-center justify-center min-h-screen bg-surface p-4">
                    <div className="max-w-md w-full bg-white rounded-2xl shadow-lg border border-line p-8 text-center">
                        <h1 className="text-2xl font-black text-stone-900 tracking-tight">Something went wrong</h1>
                        <p className="text-stone-600 text-sm font-medium mt-2">
                            Sorry about that — try reloading the page. Your plan and recipes are safe either way; this only affects what's on screen right now.
                        </p>
                        <button
                            onClick={() => window.location.reload()}
                            className="w-full bg-accent hover:bg-accent-dark text-white font-bold py-4 rounded-xl shadow-lg transition-all active:scale-95 mt-6"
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
