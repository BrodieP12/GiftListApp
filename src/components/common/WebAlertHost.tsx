/**
 * WebAlertHost.tsx
 *
 * Draws the dialogs that `Alert.alert` queues in the web version of the app
 * (see `services/webAlert.ts`), in the app's theme. Rendered once, in
 * `App.tsx`; it renders nothing on phones, where `Alert.alert` shows the
 * system dialog instead.
 *
 * Laid out like the iPhone's dialog: one or two buttons side by side with
 * Cancel on the left, three or more stacked with Cancel at the bottom.
 * Destructive buttons are red. Pressing Escape chooses Cancel when there is
 * one; tapping outside closes the dialog only when the call passed
 * `{ cancelable: true }`.
 */
import React, { useEffect, useState } from 'react';
import {
  AlertButton,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ThemeColors, useAppTheme } from '../../theme/ThemeContext';
import {
  currentWebAlert,
  resolveWebAlert,
  subscribeWebAlert,
  WebAlertRequest,
} from '../../services/webAlert';

/**
 * Puts the buttons in the order they appear: with two or fewer, side by
 * side, Cancel goes first (left); stacked, it goes last (bottom).
 */
export const orderAlertButtons = (buttons: AlertButton[]): AlertButton[] => {
  const cancel = buttons.filter((b) => b.style === 'cancel');
  const others = buttons.filter((b) => b.style !== 'cancel');
  return buttons.length <= 2 ? [...cancel, ...others] : [...others, ...cancel];
};

/**
 * What Escape does: choose Cancel if there is one, else close the dialog if
 * it allows that, else choose its only button. Returns false to do nothing.
 */
const escapeAction = (alert: WebAlertRequest): AlertButton | undefined | false => {
  const cancel = alert.buttons.find((b) => b.style === 'cancel');
  if (cancel) return cancel;
  if (alert.options?.cancelable) return undefined;
  if (alert.buttons.length === 1) return alert.buttons[0];
  return false;
};

/** Shows the queued `Alert.alert` dialogs one at a time, on the web only. */
export const WebAlertHost = ({ platform = Platform.OS }: { platform?: string }) => {
  const [alert, setAlert] = useState<WebAlertRequest | null>(currentWebAlert);
  const { colors } = useAppTheme();

  useEffect(() => {
    if (platform !== 'web') return undefined;
    // A dialog may have been queued before this mounted.
    setAlert(currentWebAlert());
    return subscribeWebAlert(setAlert);
  }, [platform]);

  if (platform !== 'web' || !alert) return null;

  const styles = createStyles(colors);
  const buttons = orderAlertButtons(alert.buttons);
  const stacked = buttons.length > 2;

  const handleEscape = () => {
    const action = escapeAction(alert);
    if (action !== false) resolveWebAlert(alert.id, action);
  };

  const buttonColor = (button: AlertButton) => {
    if (button.style === 'destructive') return colors.danger;
    if (button.style === 'cancel') return colors.textDim;
    return colors.primary;
  };

  return (
    <Modal key={alert.id} visible transparent animationType="fade" onRequestClose={handleEscape}>
      <Pressable
        style={styles.overlay}
        onPress={alert.options?.cancelable ? () => resolveWebAlert(alert.id) : undefined}
        accessible={false}
      >
        {/* Stops a tap on the dialog itself from reaching the backdrop. */}
        <Pressable style={styles.dialog} onPress={() => {}} role="alertdialog" aria-label={alert.title}>
          <View style={styles.body}>
            {!!alert.title && <Text style={styles.title}>{alert.title}</Text>}
            {!!alert.message && (
              <ScrollView style={styles.messageScroll}>
                <Text style={styles.message}>{alert.message}</Text>
              </ScrollView>
            )}
          </View>
          <View style={stacked ? styles.buttonsStacked : styles.buttonsRow}>
            {buttons.map((button, index) => (
              <Pressable
                key={`${index}-${button.text}`}
                role="button"
                onPress={() => resolveWebAlert(alert.id, button)}
                style={({ pressed }) => [
                  styles.button,
                  stacked ? styles.buttonStacked : styles.buttonInRow,
                  !stacked && index > 0 && styles.buttonRowDivider,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text
                  style={[
                    styles.buttonText,
                    { color: buttonColor(button) },
                    button.style === 'cancel' && styles.cancelText,
                  ]}
                >
                  {button.text ?? 'OK'}
                </Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
};

/** Styles for the dialog, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: colors.overlayStrong,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 32,
    },
    dialog: {
      width: '100%',
      maxWidth: 320,
      backgroundColor: colors.card,
      borderRadius: 16,
      overflow: 'hidden',
      shadowColor: colors.shadow,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.15,
      shadowRadius: 16,
      elevation: 6,
    },
    body: {
      paddingHorizontal: 20,
      paddingTop: 20,
      paddingBottom: 16,
      alignItems: 'center',
    },
    title: {
      fontSize: 17,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
    },
    messageScroll: {
      maxHeight: 240,
      marginTop: 6,
    },
    message: {
      fontSize: 14,
      lineHeight: 20,
      color: colors.textDim,
      textAlign: 'center',
    },
    buttonsRow: {
      flexDirection: 'row',
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    buttonsStacked: {
      flexDirection: 'column',
    },
    button: {
      paddingVertical: 13,
      paddingHorizontal: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    buttonInRow: {
      flex: 1,
    },
    buttonRowDivider: {
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: colors.border,
    },
    buttonStacked: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
    },
    buttonPressed: {
      backgroundColor: colors.surfaceMuted,
    },
    buttonText: {
      fontSize: 16,
      fontWeight: '600',
      textAlign: 'center',
    },
    cancelText: {
      fontWeight: '500',
    },
  });
