import React, { useState, useEffect } from 'react';
import { 
  Alert, 
  Platform, 
  StyleSheet, 
  ActivityIndicator, 
  View, 
  Text, 
  TextInput, 
  TouchableOpacity, 
  Switch, 
  useColorScheme,
  SafeAreaView
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { FontAwesome5 } from '@expo/vector-icons';
import DateTimePicker from '../components/common/DatePicker';

// Services
import { pendingPage } from '../navigation/webLinking';
import { AuthService } from '../services/AuthService';
import {
  UserService,
  createDefaultUser,
  normalizeUsername,
  usernameFormatError,
} from '../services/UserService';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { CrashLogger } from '../services/LoggingService';
import { AnalyticsConsent } from '../services/AnalyticsConsent';
import { isUnder13 } from '../utils/age';
import { useAuth } from '../hooks/useAuth';
import { UpdateService } from '../services/UpdateService';
import { WhatsNewService, latestKeyFor } from '../services/WhatsNewService';
import { Reveal } from '../components/common/Motion';

/**
 * CreateProfile
 * ---------------------------------------------------------------------------
 * Two-step account creation / onboarding flow: collects personal info +
 * COPPA (child-privacy) data in Step 1, then account credentials + legal
 * consent (Terms/Privacy/GDPR) in Step 2, and registers the user with
 * Supabase Auth + creates their `profiles` row.
 *
 * Navigation:
 * - Reached from `LoginScreen` via "Don't have an account? Sign Up"
 *   (`AuthStackParamList['CreateProfile']`, no params).
 * - Does not navigate away on success (see handleSubmitProfile) — once
 *   Supabase Auth's `onAuthStateChange` fires, `RootNavigator`/`useAuth`
 *   swaps the Auth stack for the authenticated app stack automatically.
 *
 * Local component: `Checkbox` is a small themed checkbox used for the
 * consent toggles in Step 2 (Terms, Privacy, GDPR data-processing consent).
 */
const Checkbox = ({ value, onValueChange, label, themeColors }: any) => {
  const styles = createStyles(themeColors);
  return (
  <TouchableOpacity 
    style={styles.checkboxRow} 
    onPress={() => onValueChange(!value)}
    activeOpacity={0.7}
    accessibilityRole="checkbox"
    accessibilityState={{ checked: !!value }}
    accessibilityLabel={label}
  >
    <View style={[
      styles.checkboxBase, 
      { borderColor: themeColors.border, backgroundColor: value ? themeColors.primary : 'transparent' }
    ]}>
      {value && <FontAwesome5 name="check" size={12} color={themeColors.onPrimary} />}
    </View>
    <Text style={[styles.checkboxLabel, { color: themeColors.text }]}>{label}</Text>
  </TouchableOpacity>
  );
};

/**
 * Main two-step signup form.
 *
 * `step` (1 or 2) drives which fieldset is rendered; both steps share this
 * single component/state rather than being separate screens so validation
 * state (e.g. `isMinor`) computed in Step 1 stays available when Step 2
 * checks whether extra consent is required.
 *
 * `navigation` prop is accepted but currently unused directly — navigation
 * back to the app happens implicitly via the auth-state listener in
 * `useAuth`/`RootNavigator` once registration succeeds.
 */
export const CreateProfile = ({ navigation }: any) => {
  const { colors } = useAppTheme();
  const { beginSignUp, finishSignUp } = useAuth();
  const styles = createStyles(colors);
  const [step, setStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // --- Step 1: Personal Info ---
  const [username, setUsername] = useState('');
  const [checkingUsername, setCheckingUsername] = useState(false);
  const [givenName, setGivenName] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [birthday, setBirthday] = useState<Date | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [isMinor, setIsMinor] = useState(false);
  const [parentEmail, setParentEmail] = useState('');

  // --- Step 2: Account Details & Compliance ---
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [checkingLocation, setCheckingLocation] = useState(false);
  const [isEUUser, setIsEUUser] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [acceptedDataProcessing, setAcceptedDataProcessing] = useState(false);

  // COPPA age check: whenever the birthday changes, recompute whether the
  // user is under 13, to the day (a child a week short of 13 is under 13).
  // Driving `isMinor` from an effect (rather than inline) keeps it in sync
  // even if birthday is changed after the user already saw the warning.
  useEffect(() => {
    if (birthday) {
      setIsMinor(isUnder13(birthday));
    } else {
      setIsMinor(false);
    }
  }, [birthday]);

  // GDPR region check: as soon as the user reaches Step 2, kick off an IP
  // geolocation lookup (ipapi.co) to pre-select "I am an EU/EEA resident" so
  // EU users see the mandatory data-processing consent checkbox without
  // having to know to look for it themselves. This is only a UX nicety/best
  // guess, not authoritative — the user can still toggle `isEUUser` off
  // manually, and a failed lookup silently leaves it `false` rather than
  // blocking the form.
  useEffect(() => {
    if (step === 2) {
      /** Works out whether the user is in the EU, so GDPR consent is asked for. */
      const checkLocation = async () => {
        setCheckingLocation(true);
        try {
          let response = await fetch('https://ipapi.co/json/');
          if (response.ok) {
            const contentType = response.headers.get("content-type");
            if (contentType && contentType.includes("application/json")) {
              const data = await response.json();
              if (data && (data.in_eu || data.country_code === 'EU' || data.continent_code === 'EU')) {
                setIsEUUser(true);
              } else {
                setIsEUUser(false);
              }
            }
          }
        } catch (error) {
          // Geolocation check failed
          CrashLogger.error(error);
        } finally {
          setCheckingLocation(false);
        }
      };
      checkLocation();
    }
  }, [step]);

  /**
   * Validates Step 1 (personal info) before advancing to Step 2.
   *
   * Rules:
   * - Username and birthday are required. The username must match the
   *   database format rule and not be taken (checked live; the unique
   *   constraint still guards against a race at save time).
   * - COPPA: if the birthday computation flagged the user as a minor
   *   (`isMinor`), a parent/guardian email is mandatory before continuing —
   *   this is the app's parental-consent gate for under-13 users.
   */
  const handleNextStep1 = async () => {
    const handle = normalizeUsername(username);
    if (!handle || !birthday) {
      Alert.alert('Error', 'Please choose a username and a valid birthday.');
      return;
    }
    const formatError = usernameFormatError(handle);
    if (formatError) {
      Alert.alert('Invalid Username', formatError);
      return;
    }
    if (isMinor && !parentEmail) {
      Alert.alert('COPPA Requirement', 'A parent or guardian email is required for users under 13.');
      return;
    }
    setCheckingUsername(true);
    try {
      if (!(await UserService.isUsernameAvailable(handle))) {
        Alert.alert('Username Taken', `@${handle} is already taken. Please pick another.`);
        return;
      }
    } catch (error) {
      CrashLogger.error(error, 'CreateProfile.isUsernameAvailable');
      Alert.alert('Error', 'Could not check that username. Please try again.');
      return;
    } finally {
      setCheckingUsername(false);
    }
    setUsername(handle);
    setStep(2);
  };

  /**
   * Validates Step 2 and completes registration: creates the Supabase Auth
   * user, then writes the full `User` profile (including compliance fields)
   * to the `profiles` table.
   *
   * Validation order (each step short-circuits with an Alert on failure):
   * 1. Basic — email/password/confirmPassword all present, passwords match,
   *    password length >= 6 (mirrors Supabase Auth's own minimum so the user
   *    gets the friendlier client-side message first).
   * 2. Compliance — Terms and Privacy Policy acceptance are mandatory for
   *    every user. If the location check flagged `isEUUser`, explicit GDPR
   *    data-processing consent (`acceptedDataProcessing`) is additionally
   *    required.
   * 3. Registration + profile creation. A taken email is rejected by
   *    `AuthService.register` (profiles of other users aren't readable, so
   *    there is no separate pre-check).
   *
   * Firebase -> Supabase migration note: this used to call
   * `supabase.auth.getUser()` right after `signUp()` to get the new user's
   * id, which failed because there is no active session yet immediately
   * after sign-up (email confirmation pending, or auto-confirm not yet
   * propagated). It now uses the `{ id, email }` returned directly by
   * `AuthService.register()` instead, which comes from the `signUp` response
   * itself and doesn't depend on a session existing.
   */
  const handleSubmitProfile = async () => {
    // 1. Basic Validation
    if (!email || !password || !confirmPassword) {
      Alert.alert('Error', 'Please fill out all account fields.');
      return;
    }
    if (password !== confirmPassword) {
      Alert.alert('Error', 'Passwords do not match.');
      return;
    }
    if (password.length < 6) {
      Alert.alert('Error', 'Password must be at least 6 characters.');
      return;
    }

    // 2. Compliance Validation
    if (!termsAccepted || !privacyAccepted) {
      Alert.alert('Error', 'You must accept the Terms and Privacy Policy to create an account.');
      return;
    }
    if (isEUUser && !acceptedDataProcessing) {
      Alert.alert('GDPR Requirement', 'EU Users must explicitly consent to data processing.');
      return;
    }

    setIsSubmitting(true);
    // Read now: signing in opens it, which can happen before this finishes.
    const cameFromPage = pendingPage() !== null;
    // No analytics until the saved profile says whether this is a child's account.
    beginSignUp();
    try {
      // 3. Registration (throws "An account with this email already exists."
      // for a taken email)
      const authUser = await AuthService.register(email, password);

      const newUser = createDefaultUser(authUser.id, email);
      const handle = normalizeUsername(username);
      newUser.displayName = handle;
      newUser.givenName = givenName;
      newUser.familyName = familyName;
      newUser.birthday = birthday ? birthday.toISOString() : null;
      newUser.minorProtection.isMinor = isMinor;
      newUser.minorProtection.parentEmail = parentEmail;
      newUser.legalAcceptance.termsAccepted = termsAccepted;
      newUser.legalAcceptance.privacyAccepted = privacyAccepted;
      newUser.legalAcceptance.acceptanceDate = new Date().toISOString();
      newUser.legalAcceptance.isEUUser = isEUUser;
      newUser.legalAcceptance.gdprApplies = isEUUser;
      newUser.legalAcceptance.acceptedDataProcessing = acceptedDataProcessing;

      await UserService.createUserProfile(newUser);
      // New accounts start on the current version: no "What's new" for them.
      await WhatsNewService.markSeen(latestKeyFor(UpdateService.getCurrentVersion()));
      // Sent by finishSignUp below, unless the account is under 13.
      AnalyticsConsent.capture('signed_up');
      // Signed up from an invite in the web version: Join List is already open,
      // and would cover this and any message after it.
      if (!(cameFromPage && authUser.signedIn)) Alert.alert('Success', 'Account created successfully!');
    } catch (error: any) {
      CrashLogger.error(error);
      Alert.alert('Registration Failed', error.message || "An unexpected error occurred.");
    } finally {
      await finishSignUp();
      setIsSubmitting(false);
    }
  };

  const themeColors = {
    ...colors,
    subtext: colors.textDim
  };

  /** The sign-up step indicator. */
  const renderProgressBar = () => {
    const progress = (step / 2) * 100;
    return (
      <View style={styles.progressContainer}>
        <View style={[styles.progressBar, { width: `${progress}%`, backgroundColor: themeColors.primary }]} />
      </View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: themeColors.background }]}>
      {renderProgressBar()}
      <KeyboardAwareScrollView 
        style={styles.scrollView} 
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        enableOnAndroid={true}
        extraScrollHeight={20}
      >
          <Text style={[styles.stepIndicator, { color: themeColors.subtext }]}>Step {step} of 2</Text>

          {/* STEP 1: PERSONAL INFO */}
          {step === 1 && (
            <View style={styles.stepContainer}>
              <Text style={[styles.sectionTitle, { color: themeColors.text }]}>Personal Information</Text>
              
              <Text style={[styles.label, { color: themeColors.text }]}>Username</Text>
              <View style={[styles.inputWrapper, { backgroundColor: themeColors.card, borderColor: themeColors.border }]}>
                 <FontAwesome5 name="user" size={16} color={themeColors.subtext} style={styles.inputIcon} />
                 <TextInput
                   style={[styles.input, { color: themeColors.text }]}
                   placeholder="Your public handle, e.g. jane_doe"
                   placeholderTextColor={themeColors.placeholder}
                   value={username}
                   onChangeText={setUsername}
                   autoCapitalize="none"
                   autoCorrect={false}
                   maxLength={31}
                 />
              </View>

              <Text style={[styles.label, { color: themeColors.text }]}>First Name (optional)</Text>
              <View style={[styles.inputWrapper, { backgroundColor: themeColors.card, borderColor: themeColors.border }]}>
                 <FontAwesome5 name="id-card" size={16} color={themeColors.subtext} style={styles.inputIcon} />
                 <TextInput
                   style={[styles.input, { color: themeColors.text }]}
                   placeholder="Your given name"
                   placeholderTextColor={themeColors.placeholder}
                   value={givenName}
                   onChangeText={setGivenName}
                   autoCorrect={false}
                 />
              </View>

              <Text style={[styles.label, { color: themeColors.text }]}>Last Name (optional)</Text>
              <View style={[styles.inputWrapper, { backgroundColor: themeColors.card, borderColor: themeColors.border }]}>
                 <FontAwesome5 name="id-card" size={16} color={themeColors.subtext} style={styles.inputIcon} />
                 <TextInput
                   style={[styles.input, { color: themeColors.text }]}
                   placeholder="Your family name"
                   placeholderTextColor={themeColors.placeholder}
                   value={familyName}
                   onChangeText={setFamilyName}
                   autoCorrect={false}
                 />
              </View>

              <Text style={[styles.label, { color: themeColors.text }]}>Birthday</Text>
              <Text style={[styles.fieldHint, { color: themeColors.subtext }]}>
                Used to give accounts of children under 13 extra protection.
              </Text>
              <TouchableOpacity onPress={() => setShowDatePicker(true)} activeOpacity={0.7}>
                <View style={[styles.inputWrapper, { backgroundColor: themeColors.card, borderColor: themeColors.border, minHeight: 48, justifyContent: 'center' }]}>
                  <FontAwesome5 name="calendar-alt" size={16} color={themeColors.subtext} style={styles.inputIcon} />
                  <Text style={{ color: birthday ? themeColors.text : themeColors.placeholder, marginLeft: 12 }}>
                    {birthday ? birthday.toLocaleDateString() : 'Select your birthday'}
                  </Text>
                </View>
              </TouchableOpacity>

              {showDatePicker && (
                <DateTimePicker
                  value={birthday || new Date()}
                  maximumDate={new Date()}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  onChange={(event: any, selectedDate?: Date) => {
                    if (Platform.OS === 'android') setShowDatePicker(false);
                    if (selectedDate) setBirthday(selectedDate);
                  }}
                />
              )}
              {/* The iPhone's picker and the web's stay open until Done; Android's closes itself. */}
              {Platform.OS !== 'android' && showDatePicker && (
                <TouchableOpacity onPress={() => setShowDatePicker(false)} style={{ marginBottom: 10 }}>
                  <Text style={{ color: themeColors.primary, textAlign: 'center' }}>Done</Text>
                </TouchableOpacity>
              )}

              <Reveal visible={isMinor}>
                <View style={[styles.warningBox, { backgroundColor: themeColors.dangerBg }]}>
                  <View style={styles.warningHeader}>
                    <FontAwesome5 name="exclamation-triangle" size={14} color={themeColors.dangerText} />
                    <Text style={[styles.warningTitle, { color: themeColors.dangerText }]}>
                      Parental Consent Required
                    </Text>
                  </View>
                  <Text style={[styles.warningText, { color: themeColors.text }]}>
                    A parent or guardian must approve your account under COPPA laws.
                  </Text>
                  <Text style={[styles.label, { color: themeColors.text }]}>Parent's Email Address</Text>
                  <TextInput
                    style={[styles.inputAlt, { borderColor: themeColors.border, backgroundColor: themeColors.card, color: themeColors.text }]}
                    placeholderTextColor={themeColors.placeholder}
                    placeholder="parent@example.com"
                    value={parentEmail}
                    onChangeText={setParentEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                  />
                </View>
              </Reveal>

              <TouchableOpacity 
                style={[styles.mainButton, { backgroundColor: themeColors.primary }]} 
                onPress={handleNextStep1}
                disabled={checkingUsername}
              >
                {checkingUsername ? (
                  <ActivityIndicator color={colors.onPrimary} />
                ) : (
                  <>
                    <Text style={styles.mainButtonText}>Continue</Text>
                    <FontAwesome5 name="arrow-right" size={14} color={colors.onPrimary} style={{ marginLeft: 8 }} />
                  </>
                )}
              </TouchableOpacity>
            </View>
          )}

          {/* STEP 2: ACCOUNT INFO & COMPLIANCE */}
          {step === 2 && (
            <View style={styles.stepContainer}>
              <Text style={[styles.sectionTitle, { color: themeColors.text }]}>Account & Security</Text>
              
              <Text style={[styles.label, { color: themeColors.text }]}>Email Address</Text>
              <View style={[styles.inputWrapper, { backgroundColor: themeColors.card, borderColor: themeColors.border }]}>
                 <FontAwesome5 name="envelope" size={16} color={themeColors.subtext} style={styles.inputIcon} />
                 <TextInput
                   style={[styles.input, { color: themeColors.text }]}
                   placeholder="email@example.com"
                   placeholderTextColor={themeColors.placeholder}
                   value={email}
                   onChangeText={setEmail}
                   autoCapitalize="none"
                   keyboardType="email-address"
                 />
              </View>

              <Text style={[styles.label, { color: themeColors.text }]}>Password</Text>
              <View style={[styles.inputWrapper, { backgroundColor: themeColors.card, borderColor: themeColors.border }]}>
                 <FontAwesome5 name="lock" size={16} color={themeColors.subtext} style={styles.inputIcon} />
                 <TextInput
                   style={[styles.input, { color: themeColors.text }]}
                   placeholder="••••••••"
                   placeholderTextColor={themeColors.placeholder}
                   value={password}
                   onChangeText={setPassword}
                   secureTextEntry
                 />
              </View>

              <Text style={[styles.label, { color: themeColors.text }]}>Confirm Password</Text>
              <View style={[styles.inputWrapper, { backgroundColor: themeColors.card, borderColor: themeColors.border }]}>
                 <FontAwesome5 name="shield-alt" size={16} color={themeColors.subtext} style={styles.inputIcon} />
                 <TextInput
                   style={[styles.input, { color: themeColors.text }]}
                   placeholder="••••••••"
                   placeholderTextColor={themeColors.placeholder}
                   value={confirmPassword}
                   onChangeText={setConfirmPassword}
                   secureTextEntry
                 />
              </View>

              <View style={{ marginTop: 24 }}>
                <Text style={[styles.sectionTitle, { color: themeColors.text, fontSize: 18, marginBottom: 16 }]}>Legal & Compliance</Text>
                
                {checkingLocation ? (
                  <View style={{ marginBottom: 20, flexDirection: 'row', alignItems: 'center' }}>
                    <ActivityIndicator size="small" color={themeColors.primary} />
                    <Text style={{ color: themeColors.subtext, marginLeft: 10 }}>Checking regional requirements...</Text>
                  </View>
                ) : (
                  <>
                    {/* Always shown, so anyone can say where they live: hiding it
                        unless the location guess said EU meant EU residents it
                        missed couldn't tick it, and unticking it hid it for good. */}
                    <View style={[styles.card, { backgroundColor: themeColors.card, borderColor: themeColors.border, marginBottom: 16 }]}>
                      <Checkbox
                        value={isEUUser}
                        onValueChange={setIsEUUser}
                        label="I live in the EU or EEA"
                        themeColors={themeColors}
                      />
                      <Reveal visible={isEUUser}>
                        <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: themeColors.border, paddingTop: 12 }}>
                          <Checkbox
                            value={acceptedDataProcessing}
                            onValueChange={setAcceptedDataProcessing}
                            label="I consent to the processing of my data under GDPR regulations."
                            themeColors={themeColors}
                          />
                        </View>
                      </Reveal>
                    </View>

                    <View style={[styles.card, { backgroundColor: themeColors.card, borderColor: themeColors.border }]}>
                       <Checkbox 
                         value={termsAccepted} 
                         onValueChange={setTermsAccepted} 
                         label="I agree to the Terms of Service *"
                         themeColors={themeColors} 
                       />
                       <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: themeColors.border, paddingTop: 12 }}>
                         <Checkbox 
                           value={privacyAccepted} 
                           onValueChange={setPrivacyAccepted} 
                           label="I have read and accept the Privacy Policy *"
                           themeColors={themeColors} 
                         />
                       </View>
                    </View>
                  </>
                )}
              </View>

              <View style={styles.buttonRow}>
                <TouchableOpacity 
                  style={[styles.outlineButton, { borderColor: themeColors.border }]} 
                  onPress={() => setStep(1)}
                  disabled={isSubmitting}
                >
                  <Text style={[styles.outlineButtonText, { color: themeColors.text }]}>Back</Text>
                </TouchableOpacity>
                
                <TouchableOpacity 
                  style={[styles.mainButton, { backgroundColor: isSubmitting ? themeColors.disabled : themeColors.primary, flex: 2 }]} 
                  onPress={handleSubmitProfile}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? (
                    <ActivityIndicator color={colors.onPrimary} />
                  ) : (
                    <Text style={styles.mainButtonText}>Create Account</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}
      </KeyboardAwareScrollView>
    </View>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: {
    flex: 1,
  },
  progressContainer: {
    height: 4,
    width: '100%',
    backgroundColor: colors.border,
  },
  progressBar: {
    height: '100%',
  },
  scrollView: {
    flex: 1,
  },
  contentContainer: {
    padding: 24,
    paddingTop: 12,
  },
  stepIndicator: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 16,
    textAlign: 'right',
  },
  stepContainer: {
    width: '100%',
  },
  sectionTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    marginBottom: 24,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
  },
  fieldHint: {
    fontSize: 12,
    marginTop: -4,
    marginBottom: 8,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    marginBottom: 20,
    height: 52,
  },
  inputIcon: {
    width: 20,
    textAlign: 'center',
  },
  input: {
    flex: 1,
    height: '100%',
    fontSize: 16,
    marginLeft: 12,
  },
  inputAlt: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    height: 48,
  },
  mainButton: {
    height: 52,
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  mainButtonText: {
    color: colors.onPrimary,
    fontWeight: '700',
    fontSize: 16,
  },
  buttonRow: {
    flexDirection: 'row',
    marginTop: 30,
    gap: 12,
  },
  outlineButton: {
    flex: 1,
    height: 52,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: 'transparent',
  },
  outlineButtonText: {
    fontWeight: '600',
    fontSize: 16,
  },
  warningBox: {
    padding: 16,
    borderRadius: 16,
    marginBottom: 24,
    borderWidth: 1,
    borderColor: colors.dangerBorder,
  },
  warningHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  warningTitle: {
    fontWeight: 'bold',
    marginLeft: 8,
    fontSize: 15,
  },
  warningText: {
    fontSize: 14,
    marginBottom: 16,
    lineHeight: 20,
  },
  card: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    elevation: 1,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  checkboxBase: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkboxLabel: {
    marginLeft: 12,
    fontSize: 14,
    flex: 1,
  },
});