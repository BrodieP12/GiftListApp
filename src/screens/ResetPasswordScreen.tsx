// src/screens/ResetPasswordScreen.tsx
import React, { useEffect, useState } from 'react';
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

/** Supabase lets each email request a new reset email once a minute. */
const RESEND_COOLDOWN_SECONDS = 60;

/**
 * ResetPasswordScreen ("Forgot password")
 * ---------------------------------------------------------------------------
 * Reached from LoginScreen's "Forgot password?" (route `ResetPassword`,
 * optional `{ email }` to pre-fill the form).
 *
 * 1. The user enters their email; `AuthService.sendPasswordReset` emails a
 *    reset link.
 * 2. Tapping the link on this phone opens the app (`useAuth` handles the
 *    link) and `RootNavigator` shows SetNewPasswordScreen.
 *
 * Fallback: someone reading the email on another device can enter the
 * email's code here instead ("Have a code?"); `useAuth().verifyRecoveryCode`
 * then leads to the same SetNewPasswordScreen.
 */
export const ResetPasswordScreen = ({ route }: Props) => {
  const { verifyRecoveryCode } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  const [step, setStep] = useState<'request' | 'sent'>('request');
  const [email, setEmail] = useState(route.params?.email ?? '');
  const [showCode, setShowCode] = useState(false);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const sendLink = async () => {
    const trimmed = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(trimmed)) {
      Alert.alert('Error', 'Enter the email address you signed up with.');
      return;
    }
    setLoading(true);
    try {
      await AuthService.sendPasswordReset(trimmed);
      if (step === 'sent') Alert.alert('Email Sent', 'Check your inbox for a new reset link.');
      setStep('sent');
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (error: any) {
      CrashLogger.error(error, 'ResetPasswordScreen.sendLink');
      Alert.alert('Could Not Send Email', error.message);
    } finally {
      setLoading(false);
    }
  };

  const submitCode = async () => {
    const trimmedCode = code.replace(/\s/g, '');
    if (!/^\d{6,10}$/.test(trimmedCode)) {
      Alert.alert('Error', 'Enter the code from the email.');
      return;
    }
    setLoading(true);
    try {
      await verifyRecoveryCode(email.trim(), trimmedCode);
      // The navigator now shows SetNewPasswordScreen.
    } catch (error: any) {
      CrashLogger.error(error, 'ResetPasswordScreen.submitCode');
      Alert.alert('Code Not Accepted', error.message);
      setLoading(false);
    }
  };

  const changeEmail = () => {
    setStep('request');
    setShowCode(false);
    setCode('');
    setCooldown(0);
  };

  if (step === 'request') {
    return (
      <KeyboardAwareScrollView
        style={styles.container}
        contentContainerStyle={{ flexGrow: 1 }}
        enableOnAndroid={true}
        extraScrollHeight={20}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.content}>
          <Text style={styles.title}>Forgot your password?</Text>
          <Text style={styles.subtitle}>
            Enter your email and we'll send you a link to reset it.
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
              onSubmitEditing={sendLink}
            />
          </View>

          <TouchableOpacity style={styles.button} onPress={sendLink} disabled={loading}>
            {loading ? (
              <ActivityIndicator color={colors.onPrimary} />
            ) : (
              <Text style={styles.buttonText}>Send Reset Link</Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAwareScrollView>
    );
  }

  return (
    <KeyboardAwareScrollView
      style={styles.container}
      contentContainerStyle={{ flexGrow: 1 }}
      enableOnAndroid={true}
      extraScrollHeight={20}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.content}>
        <FontAwesome5 name="envelope-open-text" size={40} color={colors.primary} style={styles.heroIcon} />
        <Text style={styles.title}>Check your email</Text>
        <Text style={styles.subtitle}>
          If an account exists for {email.trim()}, we've sent it a password reset link.
          Open the email on this phone and tap the link to choose a new password in the app.
        </Text>

        {showCode ? (
          <>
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
                autoFocus
                returnKeyType="done"
                onSubmitEditing={submitCode}
              />
            </View>
            <TouchableOpacity style={styles.button} onPress={submitCode} disabled={loading}>
              {loading ? (
                <ActivityIndicator color={colors.onPrimary} />
              ) : (
                <Text style={styles.buttonText}>Continue</Text>
              )}
            </TouchableOpacity>
          </>
        ) : (
          <TouchableOpacity onPress={() => setShowCode(true)} style={styles.linkContainer}>
            <Text style={styles.linkText}>Reading the email on another device? Enter its code</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          onPress={sendLink}
          disabled={loading || cooldown > 0}
          style={styles.linkContainer}
        >
          <Text style={styles.linkText}>
            {cooldown > 0 ? `Resend email in ${cooldown}s` : "Didn't get it? Resend email"}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={changeEmail} disabled={loading} style={styles.linkContainer}>
          <Text style={styles.linkText}>Use a different email</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAwareScrollView>
  );
};

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, justifyContent: 'center', padding: 24 },
  heroIcon: { marginBottom: 16 },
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
  linkText: { fontSize: 14, color: colors.textDim, textAlign: 'center' },
});
