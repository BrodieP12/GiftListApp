/**
 * useReduceMotion.ts
 *
 * True while the phone's Reduce Motion accessibility setting is on (Android:
 * "Remove animations"). Follows changes made while the app is open.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Whether the phone's Reduce Motion setting is on, kept up to date. */
export const useReduceMotion = () => {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(v => mounted && setReduce(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);
  return reduce;
};
