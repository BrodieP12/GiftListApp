<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Architecture

GiftListApp is a shared gift-list app. Users make wishlists, share them with a 7-character code (in the app or
through the system share sheet), and friends claim items without the list owner seeing who claimed what. It also
has friends, 1:1 chat, push notifications, seasonal themes and over-the-air updates.

The client is an Expo (bare / dev-client) React Native app. The backend is **Supabase** (Postgres + RLS, Auth,
Realtime, Storage, Edge Functions). Push notifications are sent from the database through Expo's push service. A
legacy `functions/` folder of Firebase Cloud Functions is still in the repo, but no client code calls it (see
[Legacy Firebase functions](#legacy-firebase-functions)).

## Stack

| Layer | Choice | Version | Notes |
|---|---|---|---|
| Runtime | Expo SDK | ~54.0.33 | `expo-dev-client`, EAS Build, EAS Update (`expo-updates` ~29.0.20) |
| UI | React Native / React | 0.81.5 / 19.1.0 | |
| Language | TypeScript | strict | `tsconfig.json` extends `expo/tsconfig.base`, excludes `functions/`, `supabase/` |
| Navigation | React Navigation | native 7, stack 7, bottom-tabs 7 | JS stack (`@react-navigation/stack`) |
| Styling | `StyleSheet.create` via `createStyles(colors)` + `ThemeContext` | — | Theme values come from `src/theme/tokens.json`. NativeWind 4 / Tailwind 3 are installed but effectively unused |
| State | React Context + hook-local `useState` | — | No Zustand / Redux / TanStack Query |
| Backend | `@supabase/supabase-js` | ^2.109.0 | Client in `src/api/supabase.ts` |
| Analytics / flags | PostHog (`posthog-react-native`) | ^4.67.0 | Feature flag `notifications` gates the notifications UI and push |
| Crash reporting | Sentry (`@sentry/react-native`) | ~7.2.0 | `initSentry()` in `src/services/sentry.ts`, plus a Supabase `error_logs` table via `CrashLogger` |
| Push | `expo-notifications` | ~0.32.17 | Device token saved through RPC. The DB sends pushes (migration 011) |
| Testing | Jest + `jest-expo` | — | 24 test files under `src/` |

## Folder tree

```
App.tsx                     Root provider tree (see "Provider hierarchy")
index.ts                    registerRootComponent entry
src/
  api/supabase.ts           Supabase client (session persisted in AsyncStorage)
  config/posthog.ts         PostHog client (null when env vars missing)
  navigation/AppNavigator.tsx  All navigators + param lists + auth/recovery gate
  screens/                  16 screens (see screens.md)
  components/
    common/                 Button, ErrorBoundary, Feedback*, NotificationBanner, ProfileImage, UpdateModal, WhatsNew*, ...
    lists/                  GiftItemRow, GiftListRow, ItemDetailModal
    modals/                 Confirmation, CreateList, JoinListModal, ShareCodeModal, ProductMatchModal, ...
  hooks/                    useAuth (+AuthProvider), useLists, useListDetail, useFriends, useConversations,
                            useNotifications (+NotificationProvider), useAppUpdate (+UpdateProvider), useFlag, ...
  services/                 One object per domain: ListService, ClaimService, FriendService, MessageService,
                            UserService, AuthService, NotificationService, PushNotificationService, ShareService,
                            RetailerService, ImageUploadService, UpdateService, OtaUpdateService, PasswordResetLink, ...
  theme/                    ThemeContext, tokens.json (+ palettes.ts), seasons.ts, appearanceSettings.ts,
                            useReduceMotion, decor/ (SeasonalEffect, ThemePattern, ThemeGradient, header options),
                            FeedbackContext
  constants/                notifications, releaseNotes, retailers, share
  types/                    models.ts, notifications.ts, updates.ts
supabase/
  migrations/               001–011 (009 parked in supabase/later/)
  rollbacks/                008, 010, 011
  tests/push_notifications/ SQL tests for migration 011
  templates/recovery.html   Password-reset email template
  functions/                Edge Functions: extract-product, find-product-listing, moderation, sync-feedback-to-sheets
functions/                  Legacy Firebase Cloud Functions (Gemini/Vertex AI); not called by the client
modules/play-in-app-updates Local Expo module (Kotlin) for Google Play in-app updates
.github/workflows/          release-android.yml, supabase-deploy.yml, ota-update.yml
```

## Layering

Screens almost never call `supabase` directly. There is one exception: `ListEditScreen.tsx:119` queries
`list_members` inline. Everything else goes through this chain:

```
Screen  ->  hook (realtime subscription + local state)  ->  *Service (Supabase queries/RPC/channels)  ->  Supabase
```

Realtime data uses `listenTo*` service methods. Each one opens a Supabase `channel()` and returns an
unsubscribe function, which the hook calls in its `useEffect` cleanup.

## Dependency graph

```mermaid
graph TD
    subgraph Screens
        Dashboard[DashboardScreen]
        ListDetail[ListDetailScreen]
        AddItem[AddItemScreen]
        ListEdit[ListEditScreen]
        Friends[FriendsScreen]
        Convos[ConversationsScreen]
        Convo[ConversationScreen]
        Profile[UserProfileScreen]
        Settings[SettingsScreen]
        AcctSettings[AccountSettingsScreen]
        Appearance[AppearanceSettingsScreen]
        NotifSettings[NotificationSettingsScreen]
        Login[LoginScreen]
        Create[CreateProfile]
        Reset[ResetPasswordScreen]
        SetPw[SetNewPasswordScreen]
    end

    subgraph Hooks
        useAuth
        useLists
        useListDetail
        useFriends
        useConversations[useConversations / useMessages]
        useNotifications
        useAppUpdate
        useAppTheme
    end

    subgraph Services
        ListService
        ClaimService
        FriendService
        MessageService
        UserService
        AuthService
        NotificationService
        PushNotificationService
        ShareService
        RetailerService
        ImageUploadService
        UpdateService
        OtaUpdateService
    end

    subgraph Supabase
        DB[(Postgres + RLS)]
        RT[[Realtime]]
        EF[[Edge Functions]]
        Auth[[Auth]]
    end

    Dashboard --> useLists --> ListService
    Dashboard --> ShareService
    ListDetail --> useListDetail --> ListService
    useListDetail --> ClaimService
    AddItem --> ListService
    AddItem --> RetailerService --> EF
    AddItem --> ImageUploadService --> EF
    ListEdit --> ListService
    ListEdit --> UserService
    ListEdit --> ShareService
    Friends --> useFriends --> FriendService
    Friends --> useConversations --> MessageService
    Friends --> UserService
    Convos --> useConversations
    Convo --> useConversations
    Profile --> UserService
    Profile --> useAppUpdate --> UpdateService
    useAppUpdate --> OtaUpdateService
    Appearance --> useAppTheme
    NotifSettings --> useNotifications --> NotificationService
    useNotifications --> PushNotificationService
    Login --> AuthService --> Auth
    Create --> AuthService
    Create --> UserService
    Reset --> AuthService
    SetPw --> useAuth
    useAuth --> AuthService
    useAuth --> UserService
    useAuth --> PushNotificationService

    ListService --> DB
    ListService --> RT
    ClaimService --> DB
    ClaimService --> RT
    FriendService --> DB
    MessageService --> DB
    MessageService --> RT
    UserService --> DB
    PushNotificationService --> DB
    UpdateService --> DB
```

## Provider hierarchy

From `App.tsx:47-73`, outermost first:

```mermaid
graph TD
    PH[PostHogProvider] --> GH[GestureHandlerRootView]
    GH --> SA[SafeAreaProvider]
    SA --> EB[ErrorBoundary]
    EB --> TP[ThemeProvider]
    TP --> AP[AuthProvider]
    AP --> UP[UpdateProvider]
    UP --> FP[FeedbackProvider]
    FP --> FT[FeedbackTrigger]
    FT --> RN[RootNavigator]
    FT --> SE["SeasonalEffect (falling shapes overlay)"]
    FT --> SB[ThemedStatusBar]
    FT --> WN[WhatsNewPrompt]
    RN --> NC[NavigationContainer]
    NC --> PH2["PostHogProvider (again, only if posthog configured)"]
    PH2 --> NP[NotificationProvider]
    NP --> Tabs["RecoveryNavigator / AppTabs / AuthNavigator"]
```

> **Observation:** `PostHogProvider` is mounted twice, at `App.tsx:47` and again inside `RootNavigator`
> (`AppNavigator.tsx:323`). The outer one passes `client={posthog}`, which is `null` when the PostHog env vars
> are missing.

## Theming

- **Source of truth:** `src/theme/tokens.json` holds the light and dark palettes plus each season's color
  overrides and decor (gradient, pattern, falling effect). `palettes.ts` gives typed access. The same file feeds
  the Figma plugin (`figma/theme-plugin`) and is written by `scripts/import-figma-theme.js`.
- **Seasons:** `seasons.ts` decides when each season runs (month/day ranges, inclusive, local time).
  `ThemeContext` layers the active season on top of the light or dark palette when the user has seasonal themes
  on.
- **User settings:** `appearanceSettings.ts` stores `colorMode` (system/light/dark), `seasonalThemes` and
  `themedAnimations` in AsyncStorage. These are per device, not per account.
- **Decor:**
  - `SeasonalEffect` is a root overlay with `pointerEvents="none"`, using the native-driver `Animated` API.
  - `ThemePattern` draws a faint background on four screens.
  - `ThemeGradient` and `useThemedHeaderOptions` give stack headers a gradient.
  - Animations stop when the user turns them off or the phone's Reduce Motion is on (`useReduceMotion`).

## Data flow: claiming an item (the core "surprise" rule)

1. `DashboardScreen` row tap navigates to `ListDetail` with `{ listId, ownerId }`.
2. `ListDetailScreen` computes `isOwner = currentUserId === ownerId`.
3. `useListDetail(ownerId, listId, isOwner, currentUserId)` (`ListDetailScreen.tsx:67`) always subscribes to
   `ListService.listenToItems`. It only subscribes to `ClaimService.listenToClaimsForList` when the viewer **is
   not** the owner, so owners never receive claim data.
4. A non-owner taps claim. `handleToggleClaim` calls `ClaimService.claimItem` or `unclaimItem`, which writes to
   the `claims` table.
5. Supabase RLS enforces who can claim or unclaim. The Realtime channel pushes the change back to every viewer.

## Data flow: notifications

- **App open:** `startNotificationListener` (`notificationListener.ts`) watches Realtime and turns events into
  local notifications or in-app banners. `NotificationService`'s handler hides incoming pushes tagged
  `data.source === 'push'`, so nothing shows twice.
- **App closed or in the background:** `PushNotificationService.register()` saves the Expo push token through
  `register_push_token`. Postgres triggers in `011_push_notifications.sql` decide who to notify and send
  through Expo's push API.
- **Gating:** all of this runs only when the PostHog `notifications` flag is on for the user
  (`useNotifications.tsx:126`).

## Data flow: updates

| Kind | How |
|---|---|
| OTA (JS/assets) | `expo-updates` checks on every cold start. `useAppUpdate` re-checks hourly while open (`OTA_CHECK_INTERVAL_MS`). It applies a downloaded update on resume only after 30+ minutes in the background (`shouldApplyOnResume`), otherwise on the next cold start. Updates reach only builds with the same `version` (`runtimeVersion.policy: appVersion`) |
| Store (native) | `UpdateService.checkForUpdates()` reads `app_config`. `checkPlayUpdate` / `startPlayUpdate` use Google Play in-app updates through `modules/play-in-app-updates` |

## Supabase surface used by the client

| Kind | Name | Used by |
|---|---|---|
| Table | `lists`, `list_members`, `items` | ListService, useLists, ListEditScreen, notificationListener |
| Table | `claims` | ClaimService |
| Table | `friends` | FriendService |
| Table | `conversations`, `conversation_participants`, `messages` | MessageService, notificationListener |
| Table | `profiles` | UserService |
| Table | `feedback` | FeedbackService |
| Table | `app_config` | UpdateService |
| Table | `error_logs` | LoggingService (`CrashLogger`) |
| RPC | `join_list_by_code` | ListService.joinListByCode |
| RPC | `create_conversation`, `get_conversation_other_participants` | MessageService |
| RPC | `get_public_profiles`, `find_profile`, `is_username_available` | UserService, FriendService |
| RPC | `register_push_token`, `unregister_push_token` | PushNotificationService |
| Edge Function | `extract-product`, `find-product-listing` | RetailerService |
| Edge Function | `moderation` | ImageUploadService (moderates, then uploads to the `item-images` bucket) |
| Edge Function | `sync-feedback-to-sheets` | Server-side only |
| Auth | email/password, password-reset link | AuthService, useAuth |

See [api.md](api.md) for details.

## Legacy Firebase functions

`functions/src/index.ts` exports 10 callable or trigger functions (`processReceipt`, `extractProduct`,
`compareProducts`, `analyzePrice`, `analyzePriceNoHistory`, `manageWishlist`, `extractProductFromVideo`,
`onListCreated`, `syncFeedbackToSheets`, `checkEmailInUse`). Nothing in `src/` or `App.tsx` references them. They
hold 24 of the repo's non-test `any` usages. Note that Firebase is still used for **FCM delivery** of Android
pushes (`google-services.json`, see `app.config.js`). That is separate from these Cloud Functions.
