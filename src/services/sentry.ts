import * as Sentry from '@sentry/react-native';

/**
 * Shared React Navigation integration so route transitions and
 * time-to-initial-display spans are recorded automatically.
 */
export const navigationIntegration = Sentry.reactNavigationIntegration({
  enableTimeToInitialDisplay: true,
});

/**
 * Initializes the Sentry React Native SDK once at app startup.
 * Samples 100% of traces in development and 10% in production.
 */
export function initSentry(): void {
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (!dsn) return;

  Sentry.init({
    dsn,
    sendDefaultPii: false,
    environment: __DEV__ ? 'development' : 'production',
    tracesSampleRate: __DEV__ ? 1.0 : 0.1,
    enableLogs: true,
    integrations: [navigationIntegration],
  });
}
