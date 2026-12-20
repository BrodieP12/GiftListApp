/**
 * webAlert.ts
 *
 * Makes `Alert.alert` work in the web version of the app.
 *
 * On phones, `Alert.alert` from react-native shows the system dialog. On the
 * web, react-native-web ships it as an empty function, so every error
 * message silently disappears and every confirmation ("Delete this list?")
 * never runs its buttons. `installWebAlert()` (called once from `index.ts`)
 * replaces it, on the web only, with `showWebAlert`, which queues the dialog
 * for `WebAlertHost` (rendered in `App.tsx`) to draw in the app's theme.
 * Code keeps calling `Alert.alert` as before; nothing changes on Android or iOS.
 *
 * Dialogs follow the phone's rules: no buttons means a single "OK"; a button
 * runs its `onPress` after the dialog closes; one call made while another
 * dialog is showing waits its turn.
 */
import { Alert, AlertButton, AlertOptions, Platform } from 'react-native';

/** One dialog waiting to be shown, as passed to `Alert.alert`. */
export interface WebAlertRequest {
  /** Unique per call, so the host can tell two identical dialogs apart. */
  id: number;
  title: string;
  message?: string;
  buttons: AlertButton[];
  options?: AlertOptions;
}

type Listener = (current: WebAlertRequest | null) => void;

let nextId = 1;
const queue: WebAlertRequest[] = [];
const listeners = new Set<Listener>();

const notify = () => {
  const current = queue[0] ?? null;
  listeners.forEach((listener) => listener(current));
};

/**
 * Queues a dialog. Takes the same arguments as `Alert.alert`; with no
 * buttons it shows a single "OK".
 */
export const showWebAlert = (
  title: string,
  message?: string,
  buttons?: AlertButton[],
  options?: AlertOptions,
): void => {
  queue.push({
    id: nextId++,
    title,
    message,
    buttons: buttons && buttons.length > 0 ? buttons : [{ text: 'OK' }],
    options,
  });
  if (queue.length === 1) notify();
};

/** The dialog showing now, or null when there is none. */
export const currentWebAlert = (): WebAlertRequest | null => queue[0] ?? null;

/**
 * Calls `listener` whenever the dialog showing changes. Returns the function
 * that stops listening.
 */
export const subscribeWebAlert = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * Closes the dialog `id` (ignored if it is no longer the one showing), shows
 * the next one, then runs what the user chose: the button's `onPress`, or,
 * with no button, the dialog's `onDismiss`. Running it after the close lets
 * it open a follow-up dialog.
 */
export const resolveWebAlert = (id: number, button?: AlertButton): void => {
  const current = queue[0];
  if (!current || current.id !== id) return;
  queue.shift();
  notify();
  if (button) {
    button.onPress?.();
  } else {
    current.options?.onDismiss?.();
  }
};

/**
 * On the web, points `Alert.alert` at `showWebAlert`. Does nothing on phones,
 * which have the system dialog.
 */
export const installWebAlert = (platform: string = Platform.OS): void => {
  if (platform !== 'web') return;
  Alert.alert = showWebAlert;
};

/** Empties the queue and forgets listeners. For tests. */
export const resetWebAlertForTests = (): void => {
  queue.length = 0;
  listeners.clear();
  nextId = 1;
};
