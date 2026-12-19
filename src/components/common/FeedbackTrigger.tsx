/**
 * FeedbackTrigger.tsx
 *
 * App-wide wrapper that opens the feedback form when the user shakes the
 * phone, as well as from the "Send Feedback" button on the Profile tab.
 * Open/close state lives in `FeedbackContext`.
 *
 * There is deliberately no swipe gesture: a fast sideways swipe anywhere
 * used to open the form, which fired while flicking through item photos or
 * swiping a row to delete it.
 */

import React, { useEffect, useRef } from 'react';
import { StyleSheet, View, Platform } from 'react-native';
import { Accelerometer } from 'expo-sensors';
import { FeedbackModal } from './FeedbackModal';
import { useFeedback } from '../../theme/FeedbackContext';

/** Wraps the app: listens for shakes and renders the feedback form. */
export const FeedbackTrigger = ({ children }: { children: React.ReactNode }) => {
  const { isFeedbackVisible, openFeedback, closeFeedback } = useFeedback();
  const lastUpdate = useRef(0);

  // --- SHAKE DETECTION ---
  // Opens feedback when the device's accelerometer magnitude spikes well
  // above gravity (1.0g) — i.e. a deliberate shake, not just handling the
  // phone. Guarded by `!isFeedbackVisible` so a shake while the modal is
  // already open doesn't re-trigger it, and by a 2s debounce
  // (`lastUpdate.current`) so a single shake gesture (which produces many
  // accelerometer samples) only opens the modal once.
  useEffect(() => {
    // Browsers have no shake sensor here (and expo-sensors' listener throws
    // on the web), so the web version relies on the Profile tab's button.
    if (Platform.OS === 'web') return undefined;

    // Set update interval to 100ms for responsiveness without too much overhead
    Accelerometer.setUpdateInterval(100);

    const subscription = Accelerometer.addListener(accelerometerData => {
      const { x, y, z } = accelerometerData;

      // Calculate the total force (magnitude)
      const totalForce = Math.sqrt(x * x + y * y + z * z);

      // Shake threshold: 1.0 is gravity. 2.5 - 3.0 is a deliberate shake.
      // Also limit how often it can fire (debounce)
      const now = Date.now();
      if (totalForce > 2.5 && now - lastUpdate.current > 2000) {
        if (!isFeedbackVisible) {
          lastUpdate.current = now;
          openFeedback();
        }
      }
    });

    // Removes this effect's own listener; reading it from state got a stale null and leaked it.
    return () => subscription.remove();
  }, [isFeedbackVisible]); // Resubscribe so the listener sees the current modal state

  return (
    <View style={styles.container}>
      {children}
      <FeedbackModal visible={isFeedbackVisible} onClose={closeFeedback} />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
