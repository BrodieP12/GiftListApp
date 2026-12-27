// src/screens/LoginScreen.tsx
import React, { useState } from 'react';
import { 
  View, 
  Text, 
  TextInput, 
  TouchableOpacity, 
  StyleSheet, 
  ActivityIndicator, 
  Alert,
  Platform
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { AuthService } from '../services/AuthService';
import { FontAwesome5 } from '@expo/vector-icons';
import { StackNavigationProp } from '@react-navigation/stack';
import { AuthStackParamList } from '../navigation/AppNavigator';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { CrashLogger } from '../services/LoggingService';
import { AnalyticsConsent } from '../services/AnalyticsConsent';
import { InviteNotice } from '../components/common/InviteNotice';

/** Navigation prop type for the Login screen. */
type LoginScreenNavigationProp = StackNavigationProp<AuthStackParamList, 'Login'>;

/** Props for `LoginScreen`. */
interface LoginScreenProps {
  navigation: LoginScreenNavigationProp;
}

/**
 * LoginScreen
 * ---------------------------------------------------------------------------
 * The email/password sign-in screen and entry point of the unauthenticated
 * (Auth) navigation stack. Also links to ResetPasswordScreen ("Forgot
 * password?") and into the CreateProfile signup flow.
 *
 * Navigation:
 * - Route: `AuthStackParamList['Login']`, no params.
 * - "Sign Up" link navigates to `CreateProfile` (no params).
 * - On successful login there is no explicit navigation call — signing in
 *   updates the Supabase Auth session, which `useAuth`'s
 *   `onAuthStateChange` listener picks up, causing `RootNavigator` to swap
 *   from the Auth stack to the authenticated app tabs automatically.
 *
 * Validation/business rules:
 * - Both email and password are required before attempting login.
 * - Auth errors from Supabase are translated to user-friendly copy by
 *   `AuthService.login` (via `mapAuthError`) and shown verbatim in an Alert.
 * - "Forgot password?" opens ResetPasswordScreen, pre-filled with whatever
 *   is in the email field.
 */
export const LoginScreen = ({ navigation }: LoginScreenProps) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const { colors } = useAppTheme();
  const styles = createStyles(colors);

  /**
   * Validates required fields then delegates to `AuthService.login`
   * (Supabase `signInWithPassword`). On success, no explicit action is
   * needed here — see the screen-level note on how the auth-state listener
   * takes over navigation. On failure, the mapped error message is shown to
   * the user via Alert.
   */
  const handleLogin = async () => {
    if (!email || !password) {
      Alert.alert('Error', 'Please fill in all fields.');
      return;
    }

    setLoading(true);
    try {
      await AuthService.login(email, password);
      // Sent once the profile shows this account may be tracked.
      AnalyticsConsent.capture('logged_in');
    } catch (error: any) {
      CrashLogger.error(error, 'LoginScreen.handleLogin');
      Alert.alert('Authentication Failed', error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAwareScrollView 
      style={styles.container}
      contentContainerStyle={{ flexGrow: 1 }}
      enableOnAndroid={true}
      extraScrollHeight={20}
    >
      <View style={styles.content}>
        <InviteNotice />
        <Text style={styles.title}>Welcome Back</Text>
        <Text style={styles.subtitle}>Sign in to view your lists.</Text>

        <View style={styles.inputWrapper}>
          <FontAwesome5 name="envelope" size={18} color={colors.textDim} style={styles.inputIcon} />
          <TextInput
            style={styles.input}
            placeholder="Email Address"
            placeholderTextColor={colors.textDim}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
          />
        </View>
 
        <View style={styles.inputWrapper}>
          <FontAwesome5 name="lock" size={18} color={colors.textDim} style={styles.inputIcon} />
          <TextInput
            style={styles.input}
            placeholder="Password"
            placeholderTextColor={colors.textDim}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
          />
        </View>
        
        <TouchableOpacity 
          style={styles.button} 
          onPress={handleLogin} 
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color={colors.onPrimary} />
          ) : (
            <Text style={styles.buttonText}>Login</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => navigation.navigate('ResetPassword', { email: email.trim() })}
          style={styles.switchContainer}
        >
          <Text style={styles.switchText}>Forgot password?</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => navigation.navigate('CreateProfile')}
          style={styles.switchContainer}
        >
          <Text style={styles.switchText}>Don't have an account? Sign Up</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAwareScrollView>
  );
};

/** Styles for this screen, built from the active theme's colors. */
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
    fontSize: 32,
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
  switchContainer: {
    marginTop: 24,
    alignItems: 'center',
  },
  switchText: {
    fontSize: 14,
    color: colors.textDim,
  },
});