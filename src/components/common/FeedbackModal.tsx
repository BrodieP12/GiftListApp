/**
 * FeedbackModal.tsx
 *
 * Bottom-sheet-style modal that lets a signed-in user submit app feedback
 * (general comment, bug report, or feature request), optionally anonymously.
 * Rendered by {@link FeedbackTrigger}, which decides *when* to show it
 * (shake gesture or edge swipe); this component only owns the form UI and
 * the submit flow via `FeedbackService.submitFeedback`.
 */
import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  TouchableWithoutFeedback,
  Keyboard,
  Alert,
  Switch,
  TouchableOpacity
} from 'react-native';
import { Button } from './Button';
import { FeedbackService } from '../../services/FeedbackService';
import { useAuth } from '../../hooks/useAuth';
import {CrashLogger} from "../../services/LoggingService";
import { posthog } from '../../config/posthog';
import { PostHogLogger } from '../../services/PostHogLogger';
import { useAppTheme, ThemeColors } from '../../theme/ThemeContext';

/** Props for {@link FeedbackModal}. `visible` controls the native Modal's
 * visibility; `onClose` is called both when the user cancels and after a
 * successful submit. */
interface FeedbackModalProps {
  visible: boolean;
  onClose: () => void;
}

/** The kinds of feedback a user can send. */
type FeedbackType = 'general' | 'bug' | 'feature';

/**
 * Feedback submission form. Lets the user pick a feedback type (general/bug/
 * feature), enter free text, and optionally send anonymously — in which
 * case the displayed/submitted sender email is replaced with a placeholder
 * (`anonymous@example.com`) rather than the user's real address. Requires
 * an authenticated user (`useAuth`); submitting is a no-op if there is none.
 */
export const FeedbackModal = ({ visible, onClose }: FeedbackModalProps) => {
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [type, setType] = useState<FeedbackType>('general');

  // Validates and submits the feedback form. When `isAnonymous` is on,
  // FeedbackService stores neither the user's id nor their email, and no
  // analytics event is sent, so the feedback can't be traced back to them.
  const handleSubmit = async () => {
    if (!user) return;
    if (!text.trim()) {
      Alert.alert('Empty Feedback', 'Please enter some text before sending.');
      return;
    }

    setLoading(true);
    try {
      await FeedbackService.submitFeedback(
        user.uid,
        user.email || 'Anonymous',
        text,
        type,
        isAnonymous
      );

      // Anonymous feedback sends analytics nothing: an event tied to the
      // account at the same moment would show who wrote it.
      if (!isAnonymous) {
        posthog?.capture('feedback_submitted', { feedback_type: type });
        PostHogLogger.info('feedback submitted', { feedback_type: type });
      }
      Alert.alert('Thank You', 'We appreciate your feedback!');
      setText('');
      setType('general');
      onClose();
    } catch (error) {
      CrashLogger.error(error);
      Alert.alert('Error', 'Could not send feedback. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // "Sending as" preview shown to the user: masked to a placeholder address
  // when Anonymous is toggled on, so the user can see for themselves what
  // will (and won't) be visible on their submission.
  const senderEmail = isAnonymous ? 'anonymous@example.com' : (user?.email || 'N/A');

  return (
    <Modal
      animationType="slide"
      transparent={true}
      visible={visible}
      onRequestClose={onClose}
    >
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <KeyboardAvoidingView 
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.centeredView}
        >
          <View style={styles.modalView}>
            <Text style={styles.modalTitle}>Send Feedback</Text>
            
            <View style={styles.typeSelector}>
              {(['general', 'bug', 'feature'] as FeedbackType[]).map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.typeChip, type === t && styles.typeChipSelected]}
                  onPress={() => setType(t)}
                  disabled={loading}
                >
                  <Text style={[styles.typeText, type === t && styles.typeTextSelected]}>
                    {t === 'general' ? 'General' : t === 'bug' ? 'Bug' : 'Feature'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={styles.input}
              placeholder="Type your thoughts here..."
              placeholderTextColor={colors.placeholder}
              multiline
              numberOfLines={4}
              value={text}
              onChangeText={setText}
              editable={!loading}
            />

            <View style={styles.optionsContainer}>
              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>Send Anonymously?</Text>
                <Switch
                    value={isAnonymous}
                    onValueChange={setIsAnonymous}
                    trackColor={{ false: colors.border, true: colors.primary + '80' }}
                    thumbColor={isAnonymous ? colors.primary : colors.switchThumb}
                    disabled={loading}
                />
              </View>
              
              <View style={styles.emailPreview}>
                <Text style={styles.emailLabel}>Sending as:</Text>
                <Text style={styles.emailValue}>{senderEmail}</Text>
              </View>
            </View>

            <View style={styles.buttonRow}>
              <Button 
                title="Cancel" 
                variant="secondary" 
                onPress={onClose} 
                style={styles.button}
                disabled={loading}
              />
              <View style={{ width: 12 }} />
              <Button 
                title="Send" 
                onPress={handleSubmit} 
                loading={loading}
                style={styles.button}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </TouchableWithoutFeedback>
    </Modal>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  centeredView: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.overlay,
  },
  modalView: {
    width: '90%',
    maxHeight: '80%',
    backgroundColor: colors.card,
    borderRadius: 24,
    padding: 24,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
    elevation: 5,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: colors.text,
    marginBottom: 20,
    textAlign: 'center',
  },
  typeSelector: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  typeChip: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: 12,
    marginHorizontal: 4,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  typeChipSelected: {
    backgroundColor: colors.primary + '15',
    borderColor: colors.primary,
  },
  typeText: {
    fontSize: 14,
    color: colors.textDim,
    fontWeight: '600',
  },
  typeTextSelected: {
    color: colors.primary,
  },
  input: {
    width: '100%',
    minHeight: 120,
    backgroundColor: colors.background,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 20,
    textAlignVertical: 'top',
    fontSize: 16,
    color: colors.text,
  },
  optionsContainer: {
    width: '100%',
    marginBottom: 24,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  switchLabel: {
    fontSize: 16,
    color: colors.text,
    fontWeight: '500',
  },
  emailPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    backgroundColor: colors.surfaceMuted,
    borderRadius: 10,
  },
  emailLabel: {
    fontSize: 12,
    color: colors.textDim,
    marginRight: 6,
  },
  emailValue: {
    fontSize: 12,
    color: colors.text,
    fontWeight: '600',
  },
  buttonRow: {
    flexDirection: 'row',
    width: '100%',
  },
  button: {
    flex: 1,
  }
});