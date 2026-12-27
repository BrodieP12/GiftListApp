import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { CommonActions } from '@react-navigation/native';
import { StackScreenProps } from '@react-navigation/stack';
import { AppStackParamList } from '../navigation/AppNavigator';
import { listRoutes, RouteState } from '../navigation/webRoutes';
import { useAuth } from '../hooks/useAuth';
import { ExchangeService } from '../services/ExchangeService';
import { ListService } from '../services/ListService';
import { CrashLogger } from '../services/LoggingService';
import { posthog } from '../config/posthog';
import { ThemeColors, useAppTheme } from '../theme/ThemeContext';
import { Button } from '../components/common/Button';

type Props = StackScreenProps<AppStackParamList, 'ListLink'>;

/**
 * Where a list's web address lands (gifttrack.app/CODE, see webRoutes): looks
 * the list up, then puts the right screen in its place.
 *
 * - A list you own or joined opens, on the page the address names.
 * - A gift exchange you're in opens (its codes look the same).
 * - Any other code goes to My Lists with Join List open and the code filled
 *   in. Joining is still the person's own tap.
 */
export const ListLinkScreen = ({ route, navigation }: Props) => {
  const { code, listId, open } = route.params;
  const { user } = useAuth();
  const { colors } = useAppTheme();
  const styles = createStyles(colors);
  const [problem, setProblem] = useState<'missing' | 'offline' | null>(null);
  const [attempt, setAttempt] = useState(0);

  /** Swaps this screen for others, keeping My Lists underneath. */
  const replaceWith = useCallback((routes: RouteState[], dashboardParams?: { joinCode: string }) => {
    navigation.dispatch((state) => {
      const below = state.routes
        .filter((r) => r.name === 'Dashboard')
        .slice(0, 1)
        .map((r) => (dashboardParams ? { ...r, params: dashboardParams } : r));
      const next = [...below, ...routes];
      return CommonActions.reset({ ...state, routes: next, index: next.length - 1 } as any);
    });
  }, [navigation]);

  useEffect(() => {
    let live = true;
    const lookUp = async () => {
      const list = code ? await ListService.findListByCode(code) : listId ? await ListService.getList(listId) : null;
      if (!live) return;
      if (list) {
        replaceWith(listRoutes(list, open, user?.uid));
        return;
      }
      if (!code) {
        setProblem('missing');
        return;
      }
      const exchange = (await ExchangeService.mine().catch(() => [])).find((x) => x.code === code);
      if (!live) return;
      if (exchange) {
        replaceWith([{ name: 'Exchange', params: { exchangeId: exchange.id } }]);
        return;
      }
      posthog?.capture('invite_link_opened', { https: true, web: true });
      replaceWith([], { joinCode: code });
    };
    setProblem(null);
    lookUp().catch((error) => {
      CrashLogger.error(error, 'ListLinkScreen.lookUp');
      if (live) setProblem('offline');
    });
    return () => { live = false; };
  }, [code, listId, open, user?.uid, attempt, replaceWith]);

  if (!problem) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }
  return (
    <View style={styles.container}>
      <Text style={styles.title}>{problem === 'missing' ? 'List not found' : 'Couldn’t open this list'}</Text>
      <Text style={styles.text}>
        {problem === 'missing'
          ? 'It may have been deleted, or it isn’t shared with you. Ask its owner for the list’s code.'
          : 'Check your connection and try again.'}
      </Text>
      {problem === 'missing' ? (
        <Button title="Go to My Lists" onPress={() => navigation.popToTop()} />
      ) : (
        <Button title="Try Again" onPress={() => setAttempt((n) => n + 1)} />
      )}
    </View>
  );
};

/** Styles for this screen, built from the active theme's colors. */
const createStyles = (colors: ThemeColors) => StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.background },
  title: { fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: 8, textAlign: 'center' },
  text: { fontSize: 16, color: colors.textDim, marginBottom: 20, textAlign: 'center' },
});
