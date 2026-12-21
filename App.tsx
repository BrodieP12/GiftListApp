import 'react-native-gesture-handler';
import './global.css';
import React, { useCallback, useEffect, useState } from 'react';
import { LogBox, StatusBar } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { PostHogProvider } from 'posthog-react-native';
import * as Sentry from '@sentry/react-native';
import { AuthProvider } from './src/hooks/useAuth';
import { RootNavigator } from './src/navigation/AppNavigator';
import { FeedbackTrigger } from './src/components/common/FeedbackTrigger';
import { WhatsNewPrompt } from './src/components/common/WhatsNewPrompt';
import { NotificationPrompt } from './src/components/common/NotificationPrompt';
import { ErrorBoundary } from './src/components/common/ErrorBoundary';
import { WebAlertHost } from './src/components/common/WebAlertHost';
import { FeedbackProvider } from './src/theme/FeedbackContext';
import { ThemeProvider, useAppTheme } from './src/theme/ThemeContext';
import { SeasonalEffect } from './src/theme/decor/SeasonalEffect';
import { UpdateProvider } from './src/hooks/useAppUpdate';
import { CrashLogger } from './src/services/LoggingService';
import { posthog } from './src/config/posthog';
import { initSentry } from './src/services/sentry';
import { FeaturePackService } from './src/services/FeaturePacks';
import * as SplashScreen from 'expo-splash-screen';
import { ShareIntentProvider } from 'expo-share-intent';

initSentry();

// Read which optional features the user turned off before the first screen
// draws, so a feature they turned off doesn't flash up.
FeaturePackService.load();

// Suppress PostHog network errors from the red LogBox overlay — they are
// transient flush failures (no connectivity) and do not affect app function.
LogBox.ignoreLogs([
  'PostHogFetchNetworkError',
  'Error while flushing PostHog',
  'Network error while fetching PostHog',
]);

SplashScreen.preventAutoHideAsync();

// Status bar icons follow the app's theme (which the user can toggle), not just the system's.
const ThemedStatusBar = () => {
  const { isDark } = useAppTheme();
  return <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />;
};

function App() {
  // The notifications offer waits until What's New is out of the way.
  const [whatsNewDone, setWhatsNewDone] = useState(false);
  const handleWhatsNewDone = useCallback(() => setWhatsNewDone(true), []);

  useEffect(() => {
    SplashScreen.hideAsync().catch(err => CrashLogger.error(err, 'SplashScreen.hideAsync'));
  }, []);

  return (
    // Outermost, as expo-share-intent asks: catches links and photos shared
    // to GiftList from other apps; ShareIntentHandler (in RootNavigator) uses them.
    <ShareIntentProvider>
      <PostHogProvider
        client={posthog}
        autocapture={{ captureScreens: false, captureTouches: true }}
        debug={__DEV__}
      >
        <GestureHandlerRootView style={{ flex: 1 }}>
          {/* Everything outside the navigators (e.g. NotificationBanner) reads safe-area insets. */}
          <SafeAreaProvider initialMetrics={initialWindowMetrics}>
            <ErrorBoundary>
              <ThemeProvider>
                <AuthProvider>
                  <UpdateProvider>
                    <FeedbackProvider>
                      <FeedbackTrigger>
                        <RootNavigator />
                        <SeasonalEffect />
                        <ThemedStatusBar />
                        <WhatsNewPrompt onDone={handleWhatsNewDone} />
                        <NotificationPrompt ready={whatsNewDone} />
                      </FeedbackTrigger>
                    </FeedbackProvider>
                  </UpdateProvider>
                </AuthProvider>
                {/* Draws Alert.alert dialogs in the web version; nothing on phones. */}
                <WebAlertHost />
              </ThemeProvider>
            </ErrorBoundary>
          </SafeAreaProvider>
        </GestureHandlerRootView>
      </PostHogProvider>
    </ShareIntentProvider>
  );
}

export default Sentry.wrap(App);
