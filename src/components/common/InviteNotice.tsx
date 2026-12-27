import React, { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { pendingInviteCode } from '../../navigation/webLinking';
import { buildAndroidAppLink } from '../../services/InviteLinks';
import { APP_WEBSITE_URL } from '../../constants/share';
import { ThemeColors, useAppTheme } from '../../theme/ThemeContext';
import { Button } from './Button';

/**
 * Web only, on the sign-in screen: tells someone who opened an invite
 * (gifttrack.app/CODE) that the list is waiting behind it. On an Android
 * phone it also offers the app, or the page that says how to get it.
 * Renders nothing when no invite is waiting, and nothing in the phone app.
 */
export const InviteNotice = () => {
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [code] = useState(() => pendingInviteCode());
  if (!code) return null;
  const onAndroid = Platform.OS === 'web' && /android/i.test(window.navigator.userAgent);

  return (
    <View style={styles.card} testID="invite-notice">
      <Text style={styles.title}>You’re invited to a gift list</Text>
      <Text style={styles.code}>{code}</Text>
      <Text style={styles.text}>Sign in or create a free account, and you can open it straight after.</Text>
      {onAndroid && (
        <Button
          title="Open in the GiftList app"
          icon="gift"
          onPress={() => window.location.assign(buildAndroidAppLink(code, APP_WEBSITE_URL))}
          style={styles.button}
        />
      )}
    </View>
  );
};

/** Styles for this component, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  card: {
    padding: 16,
    marginBottom: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.card,
    alignItems: 'center',
  },
  title: { fontSize: 18, fontWeight: '700', color: colors.text, textAlign: 'center' },
  code: { fontSize: 24, fontWeight: '700', letterSpacing: 4, color: colors.primary, marginVertical: 8 },
  text: { fontSize: 14, color: colors.textDim, textAlign: 'center' },
  button: { marginTop: 12, alignSelf: 'stretch' },
});
