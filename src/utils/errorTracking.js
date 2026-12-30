import * as Sentry from '@sentry/react';

// Optional: error tracking is only on when a DSN is configured (locally, in
// CI, or in a Docker build without --build-arg VITE_SENTRY_DSN, it's unset
// and every function below silently does nothing).
const dsn = import.meta.env.VITE_SENTRY_DSN;

export function initErrorTracking() {
    if (!dsn) return;

    Sentry.init({
        dsn,
        // No session replay, no performance tracing, no extra integrations
        // beyond Sentry's defaults — just "an exception happened, here it is".
        sendDefaultPii: false, // don't attach IP address or request headers
    });
}

// The same console.error(label, error) call sites already had, plus a
// report to Sentry when it's configured. Never attaches user info — nothing
// here calls Sentry.setUser(), so a report carries no email, id or name.
export function reportError(label, error) {
    console.error(label, error);
    if (dsn) Sentry.captureException(error, { extra: { label } });
}
