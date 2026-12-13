// src/screens/SetNewPasswordScreen.tsx
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  BackHandler,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { FontAwesome5 } from '@expo/vector-icons';
import { CrashLogger } from '../services/LoggingService';
import { useAuth } from '../hooks/useAuth';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';

/** Mirrors Supabase Auth's minimum, as on CreateProfile. */
export const MIN_PASSWORD_LENGTH = 6;

/** Checks the two new-password fields. Returns an error message, or null. */
export function newPasswordError(password: string, confirm: string): string | null {
  if (!password || !confirm) return 'Enter your new password twice.';
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password !== confirm) return 'Passwords do not match.';
  return null;
}

/**
 * SetNewPasswordScreen
 * ---------------------------------------------------------------------------
 * The last step of a forgotten-password reset. `RootNavigator` shows this
 * screen (and only this screen) while `useAuth().isRecoveringPassword` is
 * true, which happens when the user taps the link in the reset email (the
 * link opens the app).
 *
 * Saving calls `useAuth().setNewPassword`, which signs the user in;
 * `RootNavigator` then shows the app tabs. Cancelling (button or Android
 * back) calls `cancelPasswordRecovery`, which signs the recovery session
 * out and returns to Login.
 */
export const SetNewPasswordScreen = () => {
  const { setNewPassword, cancelPasswordRecovery } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  /** Asks before abandoning the password reset. */
  const confirmCancel = () => {
    Alert.alert('Cancel password reset?', 'Your password will stay the same.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Cancel reset', style: 'destructive', onPress: () => cancelPasswordRecovery() },
    ]);
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      confirmCancel();
      return true;
    });
    return () => sub.remove();
  });

  /** Validates and saves the new password, which signs the user in. */
  const save = async () => {
    const problem = newPasswordError(password, confirmPassword);
    if (problem) {
      Alert.alert('Error', problem);
      return;
    }
    setLoading(true);
    try {
      await setNewPassword(password);
      Alert.alert('Password Updated', 'Your password has been changed and you are now signed in.');
      // The navigator swaps this screen out, so loading stays on.
    } catch (error: any) {
      CrashLogger.error(error, 'SetNewPasswordScreen.save');
      Alert.alert('Could Not Update Password', error.message);
      setLoading(false);
    }
  };

  return (
    <KeyboardAwareScrollView
      style={styles.container}
      contentContainerStyle={{ flexGrow: 1 }}
      enableOnAndroid={true}
      extraScrollHeight={20}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.content}>
        <Text style={styles.title}>Choose a new password</Text>
        <Text style={styles.subtitle}>
          You'll be signed in once it's saved.
        </Text>

        <View style={styles.inputWrapper}>
          <FontAwesome5 name="lock" size={18} color={colors.textDim} style={styles.inputIcon} />
          <TextInput
            style={styles.input}
            placeholder="New Password"
            placeholderTextColor={colors.textDim}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoFocus
            autoComplete="new-password"
            textContentType="newPassword"
          />
        </View>

        <View style={styles.inputWrapper}>
          <FontAwesome5 name="lock" size={18} color={colors.textDim} style={styles.inputIcon} />
          <TextInput
            style={styles.input}
            placeholder="Confirm New Password"
            placeholderTextColor={colors.textDim}
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            returnKeyType="done"
            onSubmitEditing={save}
          />
        </View>

        <TouchableOpacity style={styles.button} onPress={save} disabled={loading}>
          {loading ? (
            <ActivityIndicator color={colors.onPrimary} />
          ) : (
            <Text style={styles.buttonText}>Save Password</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity onPress={confirmCancel} disabled={loading} style={styles.linkContainer}>
          <Text style={styles.linkText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAwareScrollView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, justifyContent: 'center', padding: 24 },
  title: { fontSize: 28, fontWeight: 'bold', marginBottom: 8, color: colors.text },
  subtitle: { fontSize: 16, marginBottom: 32, color: colors.textDim },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 8,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    position: 'relative',
  },
  inputIcon: { position: 'absolute', left: 16, zIndex: 1 },
  input: { flex: 1, padding: 16, paddingLeft: 48, fontSize: 16, color: colors.text },
  button: {
    padding: 16,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: colors.primary,
  },
  buttonText: { fontSize: 16, fontWeight: '600', color: colors.onPrimary },
  linkContainer: { marginTop: 24, alignItems: 'center' },
  linkText: { fontSize: 14, color: colors.textDim },
});
