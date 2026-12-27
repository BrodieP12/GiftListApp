/**
 * AppNavigator.tsx
 *
 * Defines the entire app's navigation structure and is the single place
 * that auth-gates routes: {@link RootNavigator} renders either the
 * unauthenticated {@link AuthNavigator} (Login / CreateProfile / ResetPassword),
 * the {@link RecoveryNavigator} (SetNewPassword) during a password reset, or the
 * authenticated {@link AppTabs} bottom-tab navigator, based on `useAuth()`'s
 * `user` state, showing a loading spinner while that state is being
 * resolved. There is no per-screen auth check elsewhere — being inside
 * `AppTabs` at all implies the user is signed in.
 *
 * `AppTabs` is a 4-tab bottom navigator (Lists / Friends / Messages /
 * Profile), each tab hosting its own stack navigator so screens can push
 * deeper (e.g. Dashboard -> ListDetail -> AddItem) without leaving that
 * tab's context. Also builds a `react-navigation` theme object from the
 * app's own `ThemeContext` colors so native navigation chrome (header,
 * tab bar) matches the app's light/dark theme rather than react-navigation's
 * defaults.
 */
import React from 'react';
import { createStackNavigator } from '@react-navigation/stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { NavigationContainer, DefaultTheme, DarkTheme, getFocusedRouteNameFromRoute } from '@react-navigation/native';
import { ActivityIndicator, View, StyleSheet } from 'react-native';
import { FontAwesome5 } from '@expo/vector-icons';
import { PostHogProvider } from 'posthog-react-native';

import { useAuth } from '../hooks/useAuth';
import { NotificationProvider } from '../hooks/useNotifications';
import { useAppTheme } from '../theme/ThemeContext';
import { useThemedHeaderOptions } from '../theme/decor/useThemedHeaderOptions';
import { navigationIntegration } from '../services/sentry';
import { ShareIntentHandler } from '../components/common/ShareIntentHandler';
import { useInviteLinks } from '../services/InviteLinks';
import { useReturnToPage, webLinking } from './webLinking';
import type { ListLinkParams } from './webRoutes';
import { FeatureFlags, useFlag } from '../hooks/useFlag';
import { LoginScreen } from '../screens/LoginScreen';
import { CreateProfile } from '../screens/CreateProfile';
import { ResetPasswordScreen } from '../screens/ResetPasswordScreen';
import { SetNewPasswordScreen } from '../screens/SetNewPasswordScreen';
import { DashboardScreen } from '../screens/DashboardScreen';
import { ListDetailScreen } from '../screens/ListDetailScreen';
import { ListLinkScreen } from '../screens/ListLinkScreen';
import { ItemFormScreen } from '../screens/ItemFormScreen';
import { ListEditScreen } from '../screens/ListEditScreen';
import { WhoGaveWhatScreen } from '../screens/WhoGaveWhatScreen';
import { ExchangeScreen } from '../screens/ExchangeScreen';
import { DeliveriesScreen } from '../screens/DeliveriesScreen';
import { OrderEmailScreen } from '../screens/OrderEmailScreen';
import { UserProfileScreen } from '../screens/UserProfileScreen';
import { AccountSettingsScreen } from '../screens/AccountSettingsScreen';
import { NotificationSettingsScreen } from '../screens/NotificationSettingsScreen';
import { AppearanceSettingsScreen } from '../screens/AppearanceSettingsScreen';
import { FeaturesSettingsScreen } from '../screens/FeaturesSettingsScreen';
import { PrivacySettingsScreen } from '../screens/PrivacySettingsScreen';
import { ArchivedListsScreen } from '../screens/ArchivedListsScreen';
import { AccountScreen } from '../screens/AccountScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { FriendsScreen } from '../screens/FriendsScreen';
import { ConversationsScreen } from '../screens/ConversationsScreen';
import { NewGroupChatScreen } from '../screens/NewGroupChatScreen';
import { ChatInfoScreen } from '../screens/ChatInfoScreen';
import { ConversationScreen } from '../screens/ConversationScreen';
import { posthog } from '../config/posthog';
import type { SharedItemDraft } from '../services/SharedContent';

/** Screens available before the user is signed in. */
export type AuthStackParamList = {
  Login: undefined;
  CreateProfile: undefined;
  /** `email` pre-fills the form with whatever was typed on Login. */
  ResetPassword: { email?: string } | undefined;
};

/** The single screen shown while a password reset is in progress. */
export type RecoveryStackParamList = {
  SetNewPassword: undefined;
};

/** Screens available once the user is signed in, with their route params.
 * Note: several of these (`ListDetail`, `AddItem`, `EditItem`, `ListEdit`) carry a
 * `listId`, and `ListDetail` additionally carries `ownerId` so the detail
 * screen can determine claim-visibility (owner vs. non-owner) without an
 * extra fetch. */
export type AppStackParamList = {
  /** `joinCode`: from an invite link; opens the Join modal with it filled in. */
  Dashboard: { joinCode?: string } | undefined;
  /** `shareCode` gives the web version the list's address; screens don't need to pass it. */
  ListDetail: { listId: string; ownerId: string; shareCode?: string | null };
  /** Web only: a list's address, before the list has been looked up. */
  ListLink: ListLinkParams;
  /** `shared`: something another app shared to GiftList (see `SharedContent`). */
  AddItem: { listId: string; shared?: SharedItemDraft };
  EditItem: { listId: string; itemId: string };
  ListEdit: { listId: string };
  /** After a list's occasion, who gave what (owner only). */
  WhoGaveWhat: { listId: string };
  /** A gift exchange (Secret Santa). */
  Exchange: { exchangeId: string };
  UserProfileScreen: undefined;
  AccountSettings: undefined;
  NotificationSettings: undefined;
  AppearanceSettings: undefined;
  /** Switches for optional features (feature packs). */
  FeaturesSettings: undefined;
  PrivacySettings: undefined;
  Settings: undefined;
  ArchivedLists: undefined;
  Account: undefined;
  /** Gifts bought, from forwarded order emails (email-tracking). */
  Deliveries: undefined;
  /** Setting up the order-email forwarding address. */
  OrderEmail: undefined;
  Friends: undefined;
  Conversations: undefined;
  Conversation: { conversationId: string };
  /** New group chat; with `conversationId`, add friends to that group (`memberIds` are already in it). */
  NewGroupChat: { conversationId?: string; memberIds?: string[] } | undefined;
  ChatInfo: { conversationId: string };
  MessagesTab: { screen: string; params?: any };
};

/** The bottom tabs. */
export type TabParamList = {
  ListsTab: undefined;
  FriendsTab: undefined;
  MessagesTab: undefined;
  ProfileTab: undefined;
};

// The web version's addresses (undefined on phones).
const linking = webLinking();

const AuthStack = createStackNavigator<AuthStackParamList>();
const AppStack = createStackNavigator<AppStackParamList>();
const RecoveryStack = createStackNavigator<RecoveryStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

/** Stack shown to signed-out users: Login, CreateProfile for new sign-ups
 * and ResetPassword for forgotten passwords (headers shown on those two;
 * Login has its own custom header-less design). */
const AuthNavigator = () => {
  const headerOptions = useThemedHeaderOptions();
  return (
    <AuthStack.Navigator screenOptions={{ ...headerOptions, headerShown: false }}>
      <AuthStack.Screen name="Login" component={LoginScreen} />
      <AuthStack.Screen
        name="CreateProfile"
        component={CreateProfile}
        options={{ headerShown: true, title: 'Create Account' }}
      />
      <AuthStack.Screen
        name="ResetPassword"
        component={ResetPasswordScreen}
        options={{ headerShown: true, title: 'Reset Password' }}
      />
    </AuthStack.Navigator>
  );
};

/** Shown while `useAuth().isRecoveringPassword` is true: the user opened a
 * password-reset link and must choose a new password
 * before being signed in. Back/cancel is handled by the screen itself. */
const RecoveryNavigator = () => {
  const headerOptions = useThemedHeaderOptions();
  return (
    <RecoveryStack.Navigator screenOptions={headerOptions}>
      <RecoveryStack.Screen
        name="SetNewPassword"
        component={SetNewPasswordScreen}
        options={{ title: 'Reset Password', headerLeft: () => null }}
      />
    </RecoveryStack.Navigator>
  );
};

/** "Lists" tab stack: Dashboard (list of the user's/shared lists) -> list
 * detail -> add/edit item screens. `AddItem` and `EditItem` share one form
 * and are presented as modal sheets rather than pushed screens. */
const ListsStack = () => {
  const headerOptions = useThemedHeaderOptions();
  return (
    <AppStack.Navigator screenOptions={headerOptions}>
      <AppStack.Screen name="Dashboard" component={DashboardScreen} options={{ title: 'My Lists' }} />
      <AppStack.Screen name="ListDetail" component={ListDetailScreen} options={{ title: 'List Details' }} />
      <AppStack.Screen name="ListLink" component={ListLinkScreen} options={{ title: 'List Details' }} />
      <AppStack.Screen name="AddItem" component={ItemFormScreen} options={{ presentation: 'modal', title: 'Add Item' }} />
      <AppStack.Screen name="EditItem" component={ItemFormScreen} options={{ presentation: 'modal', title: 'Edit Item' }} />
      <AppStack.Screen name="ListEdit" component={ListEditScreen} options={{ title: 'Edit List' }} />
      <AppStack.Screen name="WhoGaveWhat" component={WhoGaveWhatScreen} options={{ title: 'Who gave what' }} />
      <AppStack.Screen name="Exchange" component={ExchangeScreen} options={{ title: 'Gift exchange' }} />
    </AppStack.Navigator>
  );
};

/** "Friends" tab stack: currently a single-screen stack for the friends
 * list/friend-request UI. */
const FriendsStack = () => {
  const headerOptions = useThemedHeaderOptions();
  return (
    <AppStack.Navigator screenOptions={headerOptions}>
      <AppStack.Screen name="Friends" component={FriendsScreen} options={{ title: 'Friends' }} />
    </AppStack.Navigator>
  );
};

/** "Messages" tab stack: conversation list -> an individual conversation's
 * thread. */
const MessagesStack = () => {
  const headerOptions = useThemedHeaderOptions();
  return (
    <AppStack.Navigator screenOptions={headerOptions}>
      <AppStack.Screen name="Conversations" component={ConversationsScreen} options={{ title: 'Messages' }} />
      <AppStack.Screen name="Conversation" component={ConversationScreen} options={{ title: 'Chat' }} />
      <AppStack.Screen
        name="NewGroupChat"
        component={NewGroupChatScreen}
        options={({ route }) => ({ title: route.params?.conversationId ? 'Add Friends' : 'New Group' })}
      />
      <AppStack.Screen name="ChatInfo" component={ChatInfoScreen} options={{ title: 'Chat Details' }} />
    </AppStack.Navigator>
  );
};

/** "Profile" tab stack: the signed-in user's own profile/settings screen. */
const ProfileStack = () => {
  const headerOptions = useThemedHeaderOptions();
  return (
    <AppStack.Navigator screenOptions={headerOptions}>
      <AppStack.Screen name="UserProfileScreen" component={UserProfileScreen} options={{ title: 'Profile' }} />
      <AppStack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Settings' }} />
      <AppStack.Screen
        name="AccountSettings"
        component={AccountSettingsScreen}
        options={{ title: 'List Preferences' }}
      />
      <AppStack.Screen
        name="NotificationSettings"
        component={NotificationSettingsScreen}
        options={{ title: 'Notification Preferences' }}
      />
      <AppStack.Screen
        name="AppearanceSettings"
        component={AppearanceSettingsScreen}
        options={{ title: 'Appearance' }}
      />
      <AppStack.Screen
        name="FeaturesSettings"
        component={FeaturesSettingsScreen}
        options={{ title: 'Features' }}
      />
      <AppStack.Screen
        name="PrivacySettings"
        component={PrivacySettingsScreen}
        options={{ title: 'Privacy' }}
      />
      <AppStack.Screen
        name="ArchivedLists"
        component={ArchivedListsScreen}
        options={{ title: 'Archived Lists' }}
      />
      <AppStack.Screen name="Account" component={AccountScreen} options={{ title: 'Account' }} />
      <AppStack.Screen name="Deliveries" component={DeliveriesScreen} options={{ title: 'Deliveries' }} />
      <AppStack.Screen name="OrderEmail" component={OrderEmailScreen} options={{ title: 'Track orders from email' }} />
    </AppStack.Navigator>
  );
};

/**
 * Profile-tab screens that hide the tab bar. This is the only place that
 * hides it: a screen must not call `navigation.getParent().setOptions(...)`
 * for `tabBarStyle`, because options set that way override these for good,
 * keeping the colors of the moment (stale after a light/dark switch) and
 * showing the tab bar on these screens again.
 */
const SCREENS_WITHOUT_TAB_BAR = new Set([
  'Settings',
  'AccountSettings',
  'NotificationSettings',
  'AppearanceSettings',
  'FeaturesSettings',
  'PrivacySettings',
]);

/**
 * Bottom tab navigator shown to authenticated users. Each tab hosts its own
 * independent stack (`ListsStack`/`FriendsStack`/`MessagesStack`/
 * `ProfileStack`) so navigating deeper within a tab doesn't affect the
 * other tabs' navigation state. Tab bar colors are pulled from the app's
 * theme (`useAppTheme`) so the tab bar matches light/dark mode.
 */
const AppTabs = () => {
  const { colors } = useAppTheme();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textDim,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border },
        tabBarIcon: ({ color, size }) => {
          const icons: Record<string, string> = {
            ListsTab: 'gift',
            FriendsTab: 'user-friends',
            MessagesTab: 'comment-alt',
            ProfileTab: 'user',
          };
          return <FontAwesome5 name={icons[route.name]} size={size - 2} color={color} solid />;
        },
        // NOTE: This screenOptions-level tabBarLabel always renders `null`
        // (the `labels` map it builds is unused/dead) — but each
        // individual <Tab.Screen> below sets its own `options.tabBarLabel`
        // string (e.g. 'Lists', 'Friends'), which takes precedence, so tab
        // labels do still show correctly in practice.
        tabBarLabel: ({ color }) => {
          const labels: Record<string, string> = {
            ListsTab: 'Lists',
            FriendsTab: 'Friends',
            MessagesTab: 'Messages',
            ProfileTab: 'Profile',
          };
          return null; // labels rendered by tabBarLabel default
        },
      })}
    >
      <Tab.Screen name="ListsTab" component={ListsStack} options={{ tabBarLabel: 'Lists' }} />
      <Tab.Screen name="FriendsTab" component={FriendsStack} options={{ tabBarLabel: 'Friends' }} />
      <Tab.Screen name="MessagesTab" component={MessagesStack} options={{ tabBarLabel: 'Messages' }} />
      <Tab.Screen
        name="ProfileTab"
        component={ProfileStack}
        options={({ route }) => {
          const routeName = getFocusedRouteNameFromRoute(route) ?? 'UserProfileScreen';
          return {
            tabBarLabel: 'Profile',
            tabBarStyle: SCREENS_WITHOUT_TAB_BAR.has(routeName)
              ? { display: 'none' }
              : { backgroundColor: colors.card, borderTopColor: colors.border },
          };
        }}
      />
    </Tab.Navigator>
  );
};

/**
 * Top-level navigator and the app's auth gate. While the auth state is
 * still being resolved (`loading`), shows a full-screen spinner instead of
 * any navigator (avoids a flash of the login screen for already-authenticated
 * users whose session is still being restored from storage). Once resolved,
 * renders `AppTabs` for a signed-in `user` or `AuthNavigator` otherwise —
 * this single branch is the entire routing-level auth guard for the app.
 */
export const RootNavigator = () => {
  const { user, loading, isRecoveringPassword } = useAuth();
  const { isDark, colors } = useAppTheme();
  const navigationRef = React.useRef<any>(null);

  // Invite links (see InviteLinks): show the list's code on the Join modal.
  // A link that arrives before navigation is ready waits for onReady.
  const pendingInvite = React.useRef<string | null>(null);
  const openInvite = React.useCallback((code: string) => {
    const nav = navigationRef.current;
    if (!nav?.isReady?.()) {
      pendingInvite.current = code;
      return;
    }
    pendingInvite.current = null;
    nav.navigate('ListsTab', { screen: 'Dashboard', params: { joinCode: code } });
  }, []);
  const inviteLinksOn = useFlag(FeatureFlags.inviteLinks);
  useInviteLinks(openInvite, inviteLinksOn && !loading && Boolean(user) && !isRecoveringPassword);
  // Web: a page opened signed out opens once signed in.
  const returnToPage = useReturnToPage(
    navigationRef,
    loading ? 'loading' : user && !isRecoveringPassword ? 'signed-in' : 'signed-out',
  );

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  // Merge the app's own theme colors into react-navigation's base
  // Default/Dark theme so native chrome (headers, tab bar, screen
  // background) matches the app's light/dark mode instead of
  // react-navigation's own default palette.
  const navTheme = {
    ...(isDark ? DarkTheme : DefaultTheme),
    colors: {
      ...(isDark ? DarkTheme.colors : DefaultTheme.colors),
      primary: colors.primary,
      background: colors.background,
      card: colors.card,
      text: colors.text,
      border: colors.border,
    },
  };

  const navigation = (
    <NotificationProvider navigationRef={navigationRef}>
      {/* During password recovery Supabase holds a session, but the user
          isn't signed in until the new password is saved. */}
      {isRecoveringPassword ? <RecoveryNavigator /> : user ? <AppTabs /> : <AuthNavigator />}
      {/* Links and photos shared from other apps; waits until signed in. */}
      {user && !isRecoveringPassword && <ShareIntentHandler navigationRef={navigationRef} />}
    </NotificationProvider>
  );

  return (
    <NavigationContainer
      theme={navTheme}
      ref={navigationRef}
      linking={linking}
      // Web only: keep the browser tab titled "GiftList" rather than each
      // screen's internal route name.
      documentTitle={{ formatter: () => 'GiftList' }}
      onReady={() => {
        navigationIntegration.registerNavigationContainer(navigationRef);
        if (pendingInvite.current) openInvite(pendingInvite.current);
        returnToPage();
        posthog?.screen(navigationRef.current?.getCurrentRoute()?.name);
      }}
      onStateChange={() => {
        posthog?.screen(navigationRef.current?.getCurrentRoute()?.name);
      }}
    >
      {posthog ? (
        <PostHogProvider
          client={posthog}
          autocapture={{ captureScreens: false, captureTouches: true }}
        >
          {navigation}
        </PostHogProvider>
      ) : (
        navigation
      )}
    </NavigationContainer>
  );
};

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
});
