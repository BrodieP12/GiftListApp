<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Navigation

> The `erne audit` scanner reported **0 routes**. It only detects Expo Router file-based routes. This document
> was written by reading `src/navigation/AppNavigator.tsx` directly.

All navigation lives in one file: [`src/navigation/AppNavigator.tsx`](../../src/navigation/AppNavigator.tsx). It
uses React Navigation 7:
- `@react-navigation/stack` (JS stack)
- `@react-navigation/bottom-tabs`
- `NavigationContainer`, themed from `ThemeContext`

Every stack navigator spreads `useThemedHeaderOptions()` into its `screenOptions`. That paints the header with
the current seasonal gradient when one is active (`src/theme/decor/useThemedHeaderOptions.tsx`).

## Auth gate

`RootNavigator` (`AppNavigator.tsx:273`) is the **only** auth check in routing. It picks one navigator
(`AppNavigator.tsx:306`):

| State (from `useAuth()`) | Renders |
|---|---|
| `loading` | Full-screen `ActivityIndicator`, no navigator |
| `isRecoveringPassword` | `RecoveryNavigator`. A password-reset link was opened, and Supabase holds a session the user can't use until a new password is saved |
| `user` set | `AppTabs` |
| otherwise | `AuthNavigator` |

Login, signup, logout and finishing a password reset never call `navigate`. `useAuth` updates its state from
Supabase's `onAuthStateChange`, and the tree swaps navigators.

## Flow diagram

```mermaid
graph TD
    Root["RootNavigator<br/>(NavigationContainer)"] -->|loading| Spinner[ActivityIndicator]
    Root -->|isRecoveringPassword| Recovery
    Root -->|"user == null"| AuthStack
    Root -->|"user != null"| Tabs

    subgraph AuthStack["AuthNavigator (stack)"]
        Login --> CreateProfile["CreateProfile<br/>'Create Account'"]
        Login -->|"{email?}"| ResetPassword["ResetPassword<br/>'Reset Password'"]
    end

    subgraph Recovery["RecoveryNavigator (stack)"]
        SetNewPassword["SetNewPassword<br/>'Reset Password', no back button"]
    end

    ResetLink["giftlistapp://reset-password<br/>(email link, handled in useAuth)"] -.-> Recovery

    subgraph Tabs["AppTabs (bottom tabs)"]
        ListsTab
        FriendsTab
        MessagesTab
        ProfileTab
    end

    subgraph ListsStack
        Dashboard["Dashboard<br/>'My Lists'"] -->|"{listId, ownerId}"| ListDetail["ListDetail<br/>'List Details'"]
        ListDetail -->|"{listId} owner FAB"| AddItem["AddItem<br/>modal 'Add Item'"]
        ListDetail -->|"{listId} owner header btn"| ListEdit["ListEdit<br/>'Edit List'"]
    end

    subgraph FriendsStack
        Friends["Friends"]
    end

    subgraph MessagesStack
        Conversations["Conversations<br/>'Messages'"] -->|"{conversationId}"| Conversation["Conversation<br/>'Chat'"]
    end

    subgraph ProfileStack
        UserProfileScreen["UserProfileScreen<br/>'Profile'"] --> Settings["Settings<br/>tile grid"]
        Settings --> AccountSettings["AccountSettings<br/>'List Preferences'"]
        Settings --> AppearanceSettings["AppearanceSettings<br/>'Appearance'"]
        Settings -->|"flag: notifications"| NotificationSettings["NotificationSettings<br/>'Notification Preferences'"]
    end

    ListsTab --> Dashboard
    FriendsTab --> Friends
    MessagesTab --> Conversations
    ProfileTab --> UserProfileScreen

    Friends -.->|"navigate('MessagesTab', {screen:'Conversation'})"| Conversation
    Banner["Notification tap / in-app banner"] -.-> Friends
    Banner -.-> Conversation
    Banner -.-> ListDetail
```

## Route table

| Navigator | Route name | Component | Params | Header / options | Defined at |
|---|---|---|---|---|---|
| AuthStack | `Login` | `LoginScreen` | — | hidden | `AppNavigator.tsx:105` |
| AuthStack | `CreateProfile` | `CreateProfile` | — | "Create Account" | `AppNavigator.tsx:106` |
| AuthStack | `ResetPassword` | `ResetPasswordScreen` | `{ email?: string } \| undefined` | "Reset Password" | `AppNavigator.tsx:111` |
| RecoveryStack | `SetNewPassword` | `SetNewPasswordScreen` | — | "Reset Password", `headerLeft: () => null` | `AppNavigator.tsx:127` |
| Tab | `ListsTab` | `ListsStack` | — | icon `gift`, label "Lists" | `AppNavigator.tsx:241` |
| Tab | `FriendsTab` | `FriendsStack` | — | icon `user-friends`, label "Friends" | `AppNavigator.tsx:242` |
| Tab | `MessagesTab` | `MessagesStack` | — | icon `comment-alt`, label "Messages" | `AppNavigator.tsx:243` |
| Tab | `ProfileTab` | `ProfileStack` | — | icon `user`, label "Profile". Tab bar hidden on `Settings` and the three settings pages | `AppNavigator.tsx:244` |
| ListsStack | `Dashboard` | `DashboardScreen` | — | "My Lists" | `AppNavigator.tsx:143` |
| ListsStack | `ListDetail` | `ListDetailScreen` | `{ listId: string; ownerId: string }` | "List Details" | `AppNavigator.tsx:144` |
| ListsStack | `AddItem` | `AddItemScreen` | `{ listId: string }` | `presentation: 'modal'`, "Add Item" | `AppNavigator.tsx:145` |
| ListsStack | `ListEdit` | `ListEditScreen` | `{ listId: string }` | "Edit List" | `AppNavigator.tsx:146` |
| FriendsStack | `Friends` | `FriendsScreen` | — | "Friends" | `AppNavigator.tsx:157` |
| MessagesStack | `Conversations` | `ConversationsScreen` | — | "Messages" | `AppNavigator.tsx:168` |
| MessagesStack | `Conversation` | `ConversationScreen` | `{ conversationId: string }` | "Chat" | `AppNavigator.tsx:169` |
| ProfileStack | `UserProfileScreen` | `UserProfileScreen` | — | "Profile" | `AppNavigator.tsx:179` |
| ProfileStack | `Settings` | `SettingsScreen` | — | "Settings" | `AppNavigator.tsx:180` |
| ProfileStack | `AccountSettings` | `AccountSettingsScreen` | — | "List Preferences" | `AppNavigator.tsx:181` |
| ProfileStack | `NotificationSettings` | `NotificationSettingsScreen` | — | "Notification Preferences" | `AppNavigator.tsx:186` |
| ProfileStack | `AppearanceSettings` | `AppearanceSettingsScreen` | — | "Appearance" | `AppNavigator.tsx:191` |

**Totals:** 4 param lists. 7 navigators: auth stack, recovery stack, tab navigator, 4 tab stacks, plus the
`RootNavigator` conditional. 20 routes: 3 auth, 1 recovery, 4 tabs, 12 in-app stack screens. 16 screen
components.

## Param lists

Declared and exported from `AppNavigator.tsx:53-91`:

```ts
type AuthStackParamList = {
  Login: undefined;
  CreateProfile: undefined;
  ResetPassword: { email?: string } | undefined;   // pre-filled from Login's email field
};

type RecoveryStackParamList = { SetNewPassword: undefined };

type AppStackParamList = {
  Dashboard: undefined;
  ListDetail: { listId: string; ownerId: string };
  AddItem: { listId: string };
  ListEdit: { listId: string };
  UserProfileScreen: undefined;
  AccountSettings: undefined;
  NotificationSettings: undefined;
  AppearanceSettings: undefined;
  Settings: undefined;
  Friends: undefined;
  Conversations: undefined;
  Conversation: { conversationId: string };
  MessagesTab: { screen: string; params?: any };   // escape hatch for cross-tab navigation
};

type TabParamList = { ListsTab: undefined; FriendsTab: undefined; MessagesTab: undefined; ProfileTab: undefined };
```

All four tab stacks share one `AppStackParamList` / `createStackNavigator` instance (`AppStack`). Each stack only
registers a subset of its routes.

## Settings grid

`SettingsScreen` renders `SETTINGS_TILES` (`src/screens/SettingsScreen.tsx:25`). Each tile calls
`navigation.navigate(tile.route)` (`:62`). To add a settings page:
1. Register its route in `ProfileStack`.
2. Add a tile to `SETTINGS_TILES`.
3. Add the route to the hide-tab-bar list in `AppTabs` (`AppNavigator.tsx:252-255`).

The Notifications tile has `visible: flags => flags.notifications`.

## Cross-tab navigation

| From | Call | Location |
|---|---|---|
| `FriendsScreen` (Message button) | `navigation.navigate('MessagesTab', { screen: 'Conversation', params: { conversationId } } as any)` | `FriendsScreen.tsx:145` |
| `NotificationProvider.navigateToTarget` | `nav.navigate('FriendsTab')` | `useNotifications.tsx:83` |
| `NotificationProvider.navigateToTarget` | `nav.navigate('MessagesTab', { screen: 'Conversation', params })` | `useNotifications.tsx:88` |
| `NotificationProvider.navigateToTarget` | `nav.navigate('ListsTab', { screen: 'ListDetail', params })` | `useNotifications.tsx:95` |

`NotificationProvider` holds the `NavigationContainer` ref (`AppNavigator.tsx:303`). Targets are typed as
`NotificationNavigationTarget` (`src/types/notifications.ts:43`) and built by `resolveNavigationTarget`
(`NotificationService.ts:104`):

```ts
| { tab: 'FriendsTab' }
| { tab: 'MessagesTab'; screen: 'Conversation'; params: { conversationId: string } }
| { tab: 'ListsTab'; screen: 'ListDetail'; params: { listId: string; ownerId: string } }
```

## Deep links

On the web, `NavigationContainer` gets a `linking` prop (`webLinking.ts`), so every screen has an address; see
[WEB_APP.md](../WEB_APP.md#addresses).

On phones `linking` is undefined, and React Navigation doesn't route URLs to screens. `app.json` registers the URL
scheme `giftlistapp`. Invite links are handled by `InviteLinks.ts`. The other supported link is the password-reset redirect, `giftlistapp://reset-password`
(`PASSWORD_RESET_REDIRECT_URL`, `src/services/PasswordResetLink.ts:16`). `useAuth` handles it itself:
1. It listens with `Linking.getInitialURL()` (`useAuth.ts:220`) and `Linking.addEventListener('url')` (`:223`).
2. It parses the URL fragment with `parseResetLink` (`:204`).
3. On success it calls `AuthService.startRecoveryFromLink(accessToken, refreshToken)` (`:211`), which sets
   `isRecoveringPassword` and so swaps to `RecoveryNavigator`.
4. An `error=` fragment (expired or used link) gives `{ kind: 'error', message }`.

The redirect URL must also be listed in Supabase → Authentication → URL Configuration.

Shared lists are joined by typing a code into `JoinListModal`. The share message from `ShareService` carries the
code and a tester invite link, not an app deep link.

## Screen-tracking integrations

`NavigationContainer` (`AppNavigator.tsx:311-321`) does three things:
- registers with Sentry's `navigationIntegration` in `onReady`
- calls `posthog?.screen(currentRouteName)` on ready
- calls it again on every state change

PostHog autocapture of screens is disabled (`captureScreens: false`).

## Known quirks

- `screenOptions.tabBarLabel` at `AppNavigator.tsx:230` always returns `null`, and its `labels` map is unused.
  Each `Tab.Screen` sets its own `tabBarLabel`, so labels still render. The block can be deleted.
- `navigationRef` is typed `useRef<any>` (`AppNavigator.tsx:276`). `createNavigationContainerRef<TabParamList>()`
  would type the notification navigation calls.
- `CreateProfile` takes `{ navigation }: any` (`CreateProfile.tsx:81`) and never uses it.
- `SettingsScreen`, `UserProfileScreen`, `AccountSettingsScreen` and `NotificationSettingsScreen` call
  `useNavigation<any>()`, so `navigate(tile.route)` isn't type-checked.
- The `UserProfileScreen` doc comment (`:36-42`) says it is the sole Profile-stack screen and never calls
  `navigate`. It navigates to `Settings` (`:71`, `:133`).
- The `RootNavigator` doc comment (`:265-272`) still describes a two-way branch. The recovery branch is
  documented only in the file header and inline at `:304`.
