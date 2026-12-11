// src/screens/ResetPasswordScreen.tsx
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { FontAwesome5 } from '@expo/vector-icons';
import { StackScreenProps } from '@react-navigation/stack';
import { AuthStackParamList } from '../navigation/AppNavigator';
import { AuthService } from '../services/AuthService';
import { CrashLogger } from '../services/LoggingService';
import { useAuth } from '../hooks/useAuth';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';

type Props = StackScreenProps<AuthStackParamList, 'ResetPassword'>;

/** Supabase lets each email request a new code once a minute. */
const RESEND_COOLDOWN_SECONDS = 60;
/** Mirrors Supabase Auth's minimum, as on CreateProfile. */
export const MIN_PASSWORD_LENGTH = 6;

/**
 * Checks the new-password fields before anything is sent, so a typo never
 * uses up the single-use reset code. Returns an error message, or null.
 */
export function newPasswordError(password: string, confirm: string): string | null {
  if (!password || !confirm) return 'Enter your new password twice.';
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password !== confirm) return 'Passwords do not match.';
  return null;
}

/**
 * ResetPasswordScreen
 * ---------------------------------------------------------------------------
 * Forgotten-password flow, reached from LoginScreen's "Forgot password?".
 * It uses a code rather than a link because the app has no deep-link
 * handling.
 *
 * 1. Request: the user enters their email and Supabase emails a one-time
 *    code (`AuthService.sendPasswordReset`).
 * 2. Reset: the user enters the code and a new password. The code is checked
 *    with `useAuth().verifyRecoveryCode`, which starts a recovery session,
 *    then `setNewPassword` saves the password and signs the user in.
 *    `RootNavigator` then swaps to the app tabs; no navigation call is needed.
 *
 * A code works once. If it was accepted but saving the password failed
 * (e.g. same as the old one), the code field is hidden and the user only
 * retries the password. Leaving the screen at that point signs the recovery
 * session out (`cancelPasswordRecovery`).
 */
export const ResetPasswordScreen = ({ navigation, route }: Props) => {
  const { verifyRecoveryCode, setNewPassword, cancelPasswordRecovery } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  const [step, setStep] = useState<'request' | 'reset'>('request');
  const [email, setEmail] = useState(route.params?.email ?? '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [codeVerified, setCodeVerified] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  // Read by the beforeRemove listener, which would otherwise see stale state.
  const recoveryPending = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  // Leaving after the code was accepted but before the password was saved
  // must not leave a half-finished recovery session signed in.
  useEffect(
    () =>
      navigation.addListener('beforeRemove', () => {
        if (recoveryPending.current) {
          recoveryPending.current = false;
          cancelPasswordRecovery();
        }
      }),
    [navigation, cancelPasswordRecovery],
  );

  const sendCode = async () => {
    const trimmed = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(trimmed)) {
      Alert.alert('Error', 'Enter the email address you signed up with.');
      return;
    }
    setLoading(true);
    try {
      await AuthService.sendPasswordReset(trimmed);
      setStep('reset');
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (error: any) {
      CrashLogger.error(error, 'ResetPasswordScreen.sendCode');
      Alert.alert('Could Not Send Code', error.message);
    } finally {
      setLoading(false);
    }
  };

  const resendCode = async () => {
    setLoading(true);
    try {
      await AuthService.sendPasswordReset(email.trim());
      setCooldown(RESEND_COOLDOWN_SECONDS);
      Alert.alert('Code Sent', 'Check your inbox for a new code.');
    } catch (error: any) {
      CrashLogger.error(error, 'ResetPasswordScreen.resendCode');
      Alert.alert('Could Not Send Code', error.message);
    } finally {
      setLoading(false);
    }
  };

  const resetPassword = async () => {
    const trimmedCode = code.replace(/\s/g, '');
    if (!codeVerified && !/^\d{6,10}$/.test(trimmedCode)) {
      Alert.alert('Error', 'Enter the code from the email.');
      return;
    }
    const passwordProblem = newPasswordError(password, confirmPassword);
    if (passwordProblem) {
      Alert.alert('Error', passwordProblem);
      return;
    }

    setLoading(true);
    try {
      if (!codeVerified) {
        await verifyRecoveryCode(email.trim(), trimmedCode);
        recoveryPending.current = true;
        setCodeVerified(true);
      }
      await setNewPassword(password);
      recoveryPending.current = false;
      Alert.alert('Password Updated', 'Your password has been changed and you are now signed in.');
    } catch (error: any) {
      CrashLogger.error(error, 'ResetPasswordScreen.resetPassword');
      Alert.alert('Could Not Reset Password', error.message);
      setLoading(false);
    }
    // On success the navigator swaps this screen out, so loading stays on.
  };

  const changeEmail = () => {
    setStep('request');
    setCode('');
    setCooldown(0);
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
        {step === 'request' ? (
          <>
            <Text style={styles.title}>Forgot your password?</Text>
            <Text style={styles.subtitle}>
              Enter your email and we'll send you a code to reset it.
            </Text>

            <View style={styles.inputWrapper}>
              <FontAwesome5 name="envelope" size={18} color={colors.textDim} style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                placeholder="Email Address"
                placeholderTextColor={colors.textDim}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                returnKeyType="send"
                onSubmitEditing={sendCode}
              />
            </View>

            <TouchableOpacity style={styles.button} onPress={sendCode} disabled={loading}>
              {loading ? (
                <ActivityIndicator color={colors.onPrimary} />
              ) : (
                <Text style={styles.buttonText}>Send Code</Text>
              )}
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={styles.title}>Choose a new password</Text>
            <Text style={styles.subtitle}>
              {codeVerified
                ? 'Your code was accepted. Enter a new password to finish.'
                : `If an account exists for ${email.trim()}, we've emailed it a code. Enter it below with your new password.`}
            </Text>

            {!codeVerified && (
              <View style={styles.inputWrapper}>
                <FontAwesome5 name="key" size={18} color={colors.textDim} style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="Code from email"
                  placeholderTextColor={colors.textDim}
                  value={code}
                  onChangeText={setCode}
                  keyboardType="number-pad"
                  autoComplete="one-time-code"
                  textContentType="oneTimeCode"
                  maxLength={10}
                />
              </View>
            )}

            <View style={styles.inputWrapper}>
              <FontAwesome5 name="lock" size={18} color={colors.textDim} style={styles.inputIcon} />
              <TextInput
                style={styles.input}
                placeholder="New Password"
                placeholderTextColor={colors.textDim}
                value={password}
                onChangeText={setPassword}
                secureTextEntry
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
                onSubmitEditing={resetPassword}
              />
            </View>

            <TouchableOpacity style={styles.button} onPress={resetPassword} disabled={loading}>
              {loading ? (
                <ActivityIndicator color={colors.onPrimary} />
              ) : (
                <Text style={styles.buttonText}>Reset Password</Text>
              )}
            </TouchableOpacity>

            {!codeVerified && (
              <>
                <TouchableOpacity
                  onPress={resendCode}
                  disabled={loading || cooldown > 0}
                  style={styles.linkContainer}
                >
                  <Text style={styles.linkText}>
                    {cooldown > 0 ? `Resend code in ${cooldown}s` : "Didn't get it? Resend code"}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={changeEmail} disabled={loading} style={styles.linkContainer}>
                  <Text style={styles.linkText}>Use a different email</Text>
                </TouchableOpacity>
              </>
            )}
          </>
        )}
      </View>
    </KeyboardAwareScrollView>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    marginBottom: 8,
    color: colors.text,
  },
  subtitle: {
    fontSize: 16,
    marginBottom: 32,
    color: colors.textDim,
  },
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
  inputIcon: {
    position: 'absolute',
    left: 16,
    zIndex: 1,
  },
  input: {
    flex: 1,
    padding: 16,
    paddingLeft: 48,
    fontSize: 16,
    color: colors.text,
  },
  button: {
    padding: 16,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: colors.primary,
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.onPrimary,
  },
  linkContainer: {
    marginTop: 24,
    alignItems: 'center',
  },
  linkText: {
    fontSize: 14,
    color: colors.textDim,
  },
});
