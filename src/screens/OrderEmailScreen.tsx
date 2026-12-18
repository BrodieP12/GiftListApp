/**
 * "Track orders from email" (Settings › Deliveries › gear, behind
 * `email-tracking`): turns on the person's private forwarding address and
 * shows how to forward order emails to it from Gmail or anywhere else.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useAppTheme, ThemeColors } from '../theme/ThemeContext';
import { useAuth } from '../hooks/useAuth';
import { GMAIL_ORDER_FILTER, OrderTrackingService, TrackingStatus } from '../services/OrderTrackingService';
import { openItemLink } from '../utils/url';
import { CrashLogger } from '../services/LoggingService';
import { posthog } from '../config/posthog';

const GMAIL_FORWARDING_SETTINGS = 'https://mail.google.com/mail/u/0/#settings/fwdandpop';

export function OrderEmailScreen() {
  const navigation = useNavigation<any>();
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const isMinor = user?.minorProtection?.isMinor ?? false;

  const [status, setStatus] = useState<TrackingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (isMinor) {
      setLoading(false);
      return;
    }
    try {
      setStatus(await OrderTrackingService.status());
    } catch (err) {
      CrashLogger.error(err, 'OrderEmailScreen.load');
    } finally {
      setLoading(false);
    }
  }, [isMinor]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const copy = (key: string, text: string) => {
    Clipboard.setStringAsync(text);
    setCopied(key);
    setTimeout(() => setCopied(c => (c === key ? null : c)), 2000);
  };

  const turnOn = async () => {
    setBusy(true);
    try {
      await OrderTrackingService.enable();
      posthog?.capture('order_tracking_enabled');
      await load();
    } catch (err) {
      Alert.alert('Couldn’t turn it on', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const turnOff = () =>
    Alert.alert(
      'Turn off order tracking?',
      'Your forwarding address stops working, and every order found through it is deleted. Gifts already marked bought stay that way.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Turn off and delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await OrderTrackingService.disable();
              posthog?.capture('order_tracking_disabled');
              setStatus(null);
            } catch (err) {
              Alert.alert('Couldn’t turn it off', (err as Error).message);
            }
          },
        },
      ]
    );

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (isMinor) {
    return (
      <View style={styles.center} testID="order-email-minor">
        <FontAwesome5 name="box" size={32} color={colors.textDim} />
        <Text style={[styles.dim, styles.centerText]}>Order tracking from email isn’t available on this account.</Text>
      </View>
    );
  }

  if (!status) {
    return (
      <ScrollView contentContainerStyle={styles.content} testID="order-email-off">
        <View style={styles.hero}>
          <View style={styles.heroIcon}>
            <FontAwesome5 name="shipping-fast" size={26} color={colors.primary} />
          </View>
          <Text style={styles.title}>Track orders from email</Text>
          <Text style={[styles.body, styles.centerText]}>
            Forward order and shipping emails to your own GiftList address, and the gifts you reserved are marked
            bought, with when they’ll arrive.
          </Text>
        </View>
        <View style={styles.card}>
          {[
            ['user-lock', 'Only emails you forward are read. GiftList never sees the rest of your inbox.'],
            ['trash-alt', 'Each email is deleted as soon as it’s read. Only the order details are kept.'],
            ['eye-slash', 'The person whose list it is never sees any of this.'],
            ['question-circle', 'If we’re not sure an order is a gift, we ask you first.'],
          ].map(([icon, text]) => (
            <View key={icon} style={styles.bullet}>
              <FontAwesome5 name={icon} size={14} color={colors.primary} style={styles.bulletIcon} />
              <Text style={[styles.body, styles.flex]}>{text}</Text>
            </View>
          ))}
        </View>
        <TouchableOpacity
          style={[styles.primary, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
          onPress={turnOn}
          disabled={busy}
          accessibilityRole="button"
          testID="order-email-turn-on"
        >
          <Text style={[styles.primaryText, { color: colors.onPrimary }]}>Get my forwarding address</Text>
        </TouchableOpacity>
        <Text style={[styles.dim, styles.centerText]}>
          Order emails are read by Google’s Gemini, or Groq if Gemini is unavailable, to find the order details. You can turn this off at any time.
        </Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.content} testID="order-email-on">
      <Text style={styles.body}>
        Forward order and shipping emails here, and GiftList marks your gifts bought and shows when they’ll arrive.
      </Text>

      <Text style={styles.heading}>Your forwarding address</Text>
      <View style={styles.card}>
        <Text style={styles.address} selectable testID="order-email-address">{status.address}</Text>
        <TouchableOpacity
          style={[styles.copy, { borderColor: copied === 'address' ? colors.success : colors.primary }]}
          onPress={() => copy('address', status.address)}
          accessibilityRole="button"
          testID="order-email-copy-address"
        >
          <Text style={[styles.copyText, { color: copied === 'address' ? colors.success : colors.primary }]}>
            {copied === 'address' ? 'Copied' : 'Copy'}
          </Text>
        </TouchableOpacity>
        <Text style={[styles.dim, styles.top8]}>Only emails sent to this address are read. Nobody else can use it.</Text>
      </View>

      {(status.gmailCode || status.gmailLink) && (
        <View style={[styles.card, styles.codeCard]} testID="order-email-gmail-code">
          <Text style={styles.section}>Confirm forwarding in Gmail</Text>
          {status.gmailLink && (
            <>
              <TouchableOpacity
                style={[styles.confirm, { backgroundColor: colors.primary }]}
                onPress={() => {
                  posthog?.capture('order_tracking_gmail_link_opened');
                  // The phone's browser, where the person is likely signed in to Google.
                  Linking.openURL(status.gmailLink!).catch(err => CrashLogger.error(err, 'OrderEmailScreen.gmailLink'));
                }}
                accessibilityRole="button"
                testID="order-email-gmail-link"
              >
                <Text style={[styles.confirmText, { color: colors.onPrimary }]}>Confirm in Gmail</Text>
              </TouchableOpacity>
              <Text style={styles.dim}>Opens Gmail’s confirmation page. Confirm there to finish adding the forwarding address.</Text>
            </>
          )}
          {status.gmailCode && (
            <>
              <Text style={[styles.code, status.gmailLink ? styles.top8 : null]} selectable>{status.gmailCode}</Text>
              <Text style={styles.dim}>
                {status.gmailLink ? 'Or enter this code in Gmail.' : 'Enter this in Gmail to finish adding the forwarding address.'}
              </Text>
              <TouchableOpacity onPress={() => copy('code', status.gmailCode!)} accessibilityRole="button">
                <Text style={[styles.link, styles.top8]}>{copied === 'code' ? 'Copied' : 'Copy code'}</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      )}

      <Text style={styles.heading}>Forward automatically from Gmail</Text>
      <View style={styles.card}>
        {[
          'In Gmail’s settings, add the address above as a forwarding address. Gmail sends a confirmation, and it shows up here.',
          'Make a filter for order emails: tap “Copy filter” and paste it into Gmail’s search box.',
          'Choose “Forward it to” this address. New orders then arrive by themselves.',
        ].map((text, i) => (
          <View key={i} style={styles.step}>
            <View style={[styles.stepNumber, { backgroundColor: colors.primary }]}>
              <Text style={[styles.stepNumberText, { color: colors.onPrimary }]}>{i + 1}</Text>
            </View>
            <Text style={[styles.body, styles.flex]}>{text}</Text>
          </View>
        ))}
        <View style={styles.row}>
          <TouchableOpacity
            style={[styles.small, { borderColor: colors.primary }]}
            onPress={() => { copy('filter', GMAIL_ORDER_FILTER); posthog?.capture('order_tracking_filter_copied'); }}
            accessibilityRole="button"
            testID="order-email-copy-filter"
          >
            <Text style={[styles.copyText, { color: colors.primary }]}>{copied === 'filter' ? 'Copied' : 'Copy filter'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.small, { borderColor: colors.primary }]}
            onPress={() => openItemLink(GMAIL_FORWARDING_SETTINGS, { toolbarColor: colors.card })}
            accessibilityRole="button"
          >
            <Text style={[styles.copyText, { color: colors.primary }]}>Open Gmail</Text>
          </TouchableOpacity>
        </View>
        <Text style={[styles.dim, styles.top8]}>Using Outlook or another app? Forwarding single emails works too.</Text>
      </View>

      <TouchableOpacity style={[styles.card, styles.row]} onPress={() => navigation.navigate('Deliveries')} accessibilityRole="button">
        <Text style={[styles.section, styles.flex, styles.noMargin]}>Orders found</Text>
        <Text style={styles.dim}>{status.ordersLast30Days} in the last 30 days</Text>
        <FontAwesome5 name="chevron-right" size={12} color={colors.textDim} style={styles.chevron} />
      </TouchableOpacity>

      <TouchableOpacity onPress={turnOff} accessibilityRole="button" testID="order-email-turn-off">
        <Text style={[styles.link, styles.centerText, { color: colors.danger }]}>Turn off and delete my order data</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12, backgroundColor: colors.background },
  content: { padding: 16, paddingBottom: 48, backgroundColor: colors.background, flexGrow: 1 },
  hero: { alignItems: 'center', marginVertical: 12, gap: 8 },
  heroIcon: {
    width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card,
    borderWidth: 1, borderColor: colors.border,
  },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
  dim: { fontSize: 13, lineHeight: 18, color: colors.textDim },
  centerText: { textAlign: 'center' },
  heading: { fontSize: 13, fontWeight: '700', color: colors.textDim, textTransform: 'uppercase', marginTop: 16, marginBottom: 8 },
  section: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 6 },
  card: { backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 14, marginBottom: 12 },
  codeCard: { borderColor: colors.primary },
  code: { fontSize: 26, fontWeight: '800', letterSpacing: 3, color: colors.text, marginBottom: 4 },
  bullet: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 6 },
  bulletIcon: { width: 24, marginTop: 3 },
  flex: { flex: 1 },
  address: { fontSize: 17, fontWeight: '700', color: colors.text },
  copy: { alignSelf: 'flex-start', borderWidth: 1.5, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 18, marginTop: 10 },
  copyText: { fontWeight: '700', fontSize: 14 },
  confirm: { alignSelf: 'flex-start', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 18, marginBottom: 8 },
  confirmText: { fontWeight: '700', fontSize: 15 },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 12 },
  stepNumber: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  stepNumberText: { fontSize: 13, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  small: { borderWidth: 1.5, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 14 },
  top8: { marginTop: 8 },
  noMargin: { marginBottom: 0 },
  chevron: { marginLeft: 8 },
  link: { fontSize: 14, fontWeight: '700', color: colors.primary },
  primary: { borderRadius: 12, paddingVertical: 15, alignItems: 'center', marginVertical: 12 },
  primaryText: { fontSize: 16, fontWeight: '700' },
});
