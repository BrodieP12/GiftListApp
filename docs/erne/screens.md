<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Screens

> The `erne audit` scanner reported **0 screens**. These blueprints come from reading every file in
> `src/screens/` directly.

| Screen | File | Lines | Stack / route | Params |
|---|---|---|---|---|
| LoginScreen | `src/screens/LoginScreen.tsx` | 209 | Auth / `Login` | — |
| CreateProfile | `src/screens/CreateProfile.tsx` | 688 | Auth / `CreateProfile` | — |
| ResetPasswordScreen | `src/screens/ResetPasswordScreen.tsx` | 180 | Auth / `ResetPassword` | `{ email? }` |
| SetNewPasswordScreen | `src/screens/SetNewPasswordScreen.tsx` | 175 | Recovery / `SetNewPassword` | — |
| DashboardScreen | `src/screens/DashboardScreen.tsx` | 275 | Lists / `Dashboard` | — |
| ListDetailScreen | `src/screens/ListDetailScreen.tsx` | 197 | Lists / `ListDetail` | `{ listId, ownerId }` |
| AddItemScreen | `src/screens/AddItemScreen.tsx` | 503 | Lists / `AddItem` (modal) | `{ listId }` |
| ListEditScreen | `src/screens/ListEditScreen.tsx` | 572 | Lists / `ListEdit` | `{ listId }` |
| FriendsScreen | `src/screens/FriendsScreen.tsx` | 322 | Friends / `Friends` | — |
| ConversationsScreen | `src/screens/ConversationsScreen.tsx` | 113 | Messages / `Conversations` | — |
| ConversationScreen | `src/screens/ConversationScreen.tsx` | 173 | Messages / `Conversation` | `{ conversationId }` |
| UserProfileScreen | `src/screens/UserProfileScreen.tsx` | 292 | Profile / `UserProfileScreen` | — |
| SettingsScreen | `src/screens/SettingsScreen.tsx` | 106 | Profile / `Settings` | — |
| AccountSettingsScreen | `src/screens/AccountSettingsScreen.tsx` | 562 | Profile / `AccountSettings` | — |
| AppearanceSettingsScreen | `src/screens/AppearanceSettingsScreen.tsx` | 164 | Profile / `AppearanceSettings` | — |
| NotificationSettingsScreen | `src/screens/NotificationSettingsScreen.tsx` | 302 | Profile / `NotificationSettings` | — |

Every screen reads colors from `useAppTheme()` and builds its styles with
`createStyles(colors) => StyleSheet.create(...)`, so it follows light/dark and seasonal palettes. Dashboard,
ListDetail, Friends and Conversations draw a `<ThemePattern />` background (seasonal pattern, if any).

Tests: `SettingsScreen.test.tsx` and `SetNewPasswordScreen.test.ts`.

---

## Auth stack

### LoginScreen

Email/password sign-in, the entry point of the Auth stack.

| | |
|---|---|
| Props | `{ navigation }: LoginScreenProps` (`StackNavigationProp<AuthStackParamList>`) |
| Local state | `email`, `password`, `loading` (`:50-52`) |
| Services | `AuthService.login` (`:72`), `CrashLogger` |
| Components | `KeyboardAwareScrollView` (abandoned dep, see dependency-health.md) |
| Navigates to | `ResetPassword { email: email.trim() }` (`:130`), `CreateProfile` (`:137`) |
| After success | No navigate. `useAuth`'s auth listener swaps to `AppTabs` |

Rules: both fields are required. `AuthService.login` maps Supabase errors to friendly copy (`mapAuthError`).

### CreateProfile

Two-step signup in one component. The `step` state is 1 or 2.

| | |
|---|---|
| Props | `{ navigation }: any`, unused (`:81`) |
| Local state | Step 1: `username`, `checkingUsername`, `givenName`, `familyName`, `birthday`, `showDatePicker`, `isMinor`, `parentEmail`. Step 2: `email`, `password`, `confirmPassword`, `checkingLocation`, `isEUUser`, `termsAccepted`, `privacyAccepted`, `acceptedDataProcessing`. Plus `isSubmitting` (`:84-105`) |
| Services | `UserService.isUsernameAvailable` (`:186`), `AuthService.register` (`:255`), `UserService.createUserProfile` (`:272`), `WhatsNewService.markSeen(latestKeyFor(UpdateService.getCurrentVersion()))` (`:274`) |
| Components | `KeyboardAwareScrollView`, `DateTimePicker` |
| Effects | `:113`, `:130`: IP geolocation via `fetch('https://ipapi.co/json/')` (`:135`) pre-selects "EU/EEA resident", which adds a data-processing consent. It's a best guess the user can untoggle. This is the only non-Supabase, non-Expo HTTP call in the app |
| After success | No navigate. The auth listener swaps the tree |

Rules: minors need a parent email. EU users must accept data processing. Terms and privacy must be accepted. The
username must be available, and uniqueness is also enforced by the DB.

### ResetPasswordScreen

"Forgot password": requests a reset email.

| | |
|---|---|
| Props | `StackScreenProps<AuthStackParamList, 'ResetPassword'>`. Uses `route` only |
| Params | `email?`, pre-fills the field (`:41`) |
| Local state | `step: 'request' \| 'sent'`, `email`, `loading`, `cooldown` (`:40-43`) |
| Services | `AuthService.sendPasswordReset(email)` (`:59`). Supabase emails a link that redirects to `giftlistapp://reset-password` |
| Behavior | After sending, shows a "sent" step with a 60 s resend cooldown (`RESEND_COOLDOWN_SECONDS`, `:23`) |
| Next | The user taps the link on the phone. `useAuth` handles the URL and `RootNavigator` shows `SetNewPassword` |

### SetNewPasswordScreen

The only screen in `RecoveryNavigator`, shown while `useAuth().isRecoveringPassword` is true.

| | |
|---|---|
| Hooks | `useAuth()` → `setNewPassword`, `cancelPasswordRecovery` (`:46`) |
| Local state | `password`, `confirmPassword`, `loading` (`:50-52`) |
| Validation | `newPasswordError(password, confirm)` (`:23`): min `MIN_PASSWORD_LENGTH = 6` (`:20`, mirrors Supabase) and the two fields must match. Unit-tested |
| Save | `setNewPassword(password)` (`:77`) calls `AuthService.updatePassword`, clears recovery and loads the profile, which signs the user in |
| Cancel | Hardware back (`BackHandler`, `:61-62`) or the cancel button asks to confirm, then `cancelPasswordRecovery()` (`:57`). That unregisters this phone's push token and signs out the recovery session locally |

---

## Lists tab

### DashboardScreen

"My Lists" home: owned lists plus "Shared With Me".

| | |
|---|---|
| Props | `{ navigation }: { navigation: DashboardNavProp }` |
| Local state | `createModalVisible`, `createLoading`, `shareCodeModalVisible`, `pendingShareCode`, `pendingShareTitle`, `joinModalVisible`, `joinLoading`, `archiveDeleteTargetId`, `confirmDeleteVisible1`, `confirmDeleteVisible2` (unused) (`:56-67`) |
| Hooks | `useAuth`, `useLists(user?.uid)` (`:52`) |
| Services (via `useLists`) | `ListService.listenToOwnedLists`, `listenToSharedLists`, `createList`, `deleteList`, `archiveList`, `joinListByCode` (RPC `join_list_by_code`) |
| Components | `ThemePattern`, `Button`, `GiftListRow`, `CreateListModal`, `ShareCodeModal` (gets `listTitle` and `sharerName={sharerNameFor(user)}`, `:237`), `JoinListModal`, `ConfirmationModal` |
| Analytics | `posthog`, `PostHogLogger` |
| Navigates to | `ListDetail` with `{ listId: item.id, ownerId: item.ownerId }` (`:163`) |

Rules:
- Only owners see the delete affordance.
- A swipe-delete opens "Archive or Delete List". **Archive** (`archiveList`) can be undone; **Delete**
  (`deleteList`) is permanent and also deletes the list's items and claims on the server.
- After creating a shareable list, `ShareCodeModal` shows the code and can open the system share sheet.

### ListDetailScreen

Items on one list. Owners manage items, non-owners claim them.

| | |
|---|---|
| Props | `StackScreenProps<AppStackParamList, 'ListDetail'>` |
| Params | `listId`, `ownerId` (`:52`) |
| Derived | `isOwner = currentUserId === ownerId` |
| Local state | `deleteTargetId`, `confirmVisible`, `selectedItem` (`:57-59`) |
| Hooks | `useAuth`, `useListDetail(ownerId, listId, isOwner, currentUserId)` (`:67`) |
| Services | `ListService.deleteItem` (`:81`). Via the hook: `ListService.listenToItems`, `ClaimService.listenToClaimsForList` (non-owners only), `ClaimService.claimItem` / `unclaimItem` |
| Components | `ThemePattern`, `GiftItemRow`, `ItemDetailModal`, `ConfirmationModal` |
| Header | Owner-only edit button via `navigation.setOptions` (`:108`) |
| Navigates to | `ListEdit { listId }` (`:111`), `AddItem { listId }` from the owner FAB (`:156`) |
| Reached from | Dashboard row, notification tap (`ListsTab > ListDetail`) |

Rule, the core guarantee: owners never subscribe to claims, so the UI cannot reveal who claimed what.

### AddItemScreen

Modal for adding an item manually, by URL scrape, or by "find online" product match.

| | |
|---|---|
| Hooks | `useNavigation` (`:47`), `useRoute<RouteProp<AppStackParamList,'AddItem'>>`, `useAuth` (`:50`) |
| Params | `listId` (`:53`). Alerts and goes back if missing (`:181`) |
| Local state | `name`, `price`, `description`, `url`, `substitutions`, `imageUri`, `findingOnline`, `matchModalVisible`, `matchCandidates`, `lastSearchQuery`, `effectiveRetailers`, `submitting`, `scraping`, `uploadingImage` |
| Services | `ListService.getList` (resolves the list's preferred retailers, `:71`), `RetailerService.findProductListing` (Edge Function `find-product-listing`, `:105`), `RetailerService.fetchItemMetadata` (Edge Function `extract-product`, `:202`), `ImageUploadService.uploadItemImage` (Edge Function `moderation`, `:255`), `ListService.addItem` (`:272`) |
| Native | `expo-image-picker`: `launchImageLibraryAsync` with no permission prompt (Android photo picker) |
| Components | `ProductMatchModal`, `KeyboardAwareScrollView` |
| After success | `navigation.goBack()` (`:286`). The realtime item subscription shows the new row |

Rules: only `name` is required. Price parses to a float and defaults to 0. Scraping is best-effort. Images are
moderated before storage.

### ListEditScreen

Owner-only list settings: rename, privacy/share code, store preferences, participants.

| | |
|---|---|
| Hooks | `useRoute`, `useNavigation` (`:65`), `useAuth` (`:66`) |
| Params | `listId` (`:67`) |
| Local state | `list`, `loading`, `saving`, `title`, `isPrivate`, `inheritStores`, `selectedRetailers`, `participants` (`:72-81`) |
| Services | `ListService.getList` (`:98`), **direct** `supabase.from('list_members')…neq('role','owner')` (`:119-122`), `UserService.getUserProfiles` (`:126`), `ListService.updateList` (`:159`), `ShareService.shareList({ shareCode, listTitle, sharerName, source: 'list_edit' })` (`:206`) |
| Native | `expo-clipboard` (Copy), system share sheet (Share) |
| Components | `Button` |
| Navigates | `goBack()` on save (`:169`), cancel (`:388`), non-owner bounce (`:101`, `:190`) |

Rules: a client-side owner re-check is UX only, RLS enforces it. Title is required. Making a list shareable
generates a share code; making it private clears it. An existing share code is kept on save.

---

## Friends and Messages tabs

### FriendsScreen

Search users, manage requests, start a DM.

| | |
|---|---|
| Props | `{ navigation }: { navigation: StackNavigationProp<AppStackParamList> }` |
| Local state | `searchQuery`, `searchResults`, `searching`, `tab: 'friends' \| 'requests'` (`:59-62`) |
| Hooks | `useAuth`, `useFriends(user?.uid)` (`:56`), `useConversations(user?.uid)` (`:57`) |
| Services | `UserService.searchUsers` (RPC `find_profile`, exact match, `:74`). Via hooks: `FriendService.sendRequest` / `acceptRequest` / `declineRequest` / `removeFriend` / `listenToFriends`, `MessageService.getOrCreateConversation` (RPC `create_conversation`) |
| Components | `ThemePattern` |
| Navigates to | `MessagesTab > Conversation { conversationId }` via `as any` (`:145`) |

Rules: Accept/Decline is shown only to the recipient. Search results hide yourself and people already friended
or invited.

### ConversationsScreen

DM inbox.

| | |
|---|---|
| Props | `{ navigation }: { navigation: NavProp }` |
| Hooks | `useAuth`, `useConversations(user?.uid)` (`:43`) |
| Services (via hook) | `MessageService.listenToConversations` |
| Components | `ThemePattern`, `FlatList` |
| Navigates to | `Conversation { conversationId: item.id }` (`:56`) |

UI shows only `participants[0]`, so conversations are effectively 1:1.

### ConversationScreen

One chat thread.

| | |
|---|---|
| Props | `StackScreenProps<AppStackParamList, 'Conversation'>` |
| Params | `conversationId` (`:44`) |
| Local state | `draft`, `sending` (`:49-50`) |
| Hooks | `useAuth`, `useMessages(conversationId)` (`:48`) |
| Services (via hook) | `MessageService.listenToMessages`, `MessageService.sendMessage` |
| Reached from | ConversationsScreen, FriendsScreen, notification tap |

Rules: no send while one is in flight or the draft is blank. Access is enforced by RLS.

---

## Profile tab

### UserProfileScreen

Identity, editable @username, app updates, What's New, feedback, logout.

| | |
|---|---|
| Hooks | `useAuth` (`:55`), `useNavigation<any>`, `useFeedback` (`:58`), `useAppUpdate` (`:59`), `useFlag(FeatureFlags.notifications)` (`:60`, only changes the Settings description text) |
| Local state | `usernameDraft`, `savingUsername`, `updateModalVisible`, `whatsNewVisible` |
| Services | `UserService.updateUsername` (`:90`), `normalizeUsername` |
| Components | `Button`, `ProfileImage` (default export), `UpdateModal`, `WhatsNewModal` |
| Navigates to | `Settings` (header gear `:71`, button `:133`) |
| Logout | `useAuth().logout()`: unregisters the push token, then `supabase.auth.signOut()` |

### SettingsScreen

A grid of tiles, one per settings page.

| | |
|---|---|
| Hooks | `useNavigation<any>` (`:48`), `useFlag(FeatureFlags.notifications)` (`:49`) |
| Data | `SETTINGS_TILES` (`:25`): List Preferences, Appearance, and Notifications (flag-gated) |
| Navigates to | `tile.route` (`:62`) |
| Test | `SettingsScreen.test.tsx` |

### AccountSettingsScreen

Account-wide list settings ("List Preferences"): the "Refine Link Details" switch (`profiles.auto_refine_details`) and preferred retailers.

| | |
|---|---|
| Hooks | `useNavigation<any>`, `useAuth` (`:39`) |
| Local state | `selectedRetailers`, `customDomain`, `saving`, `saveSuccessMsg` (`:50-53`) |
| Services | `UserService.updatePreferredRetailers` (`:85`), which writes `profiles.preferred_retailers` |
| Behavior | Hides the parent tab bar (`navigation.getParent()`, `:69`). Auto-saves on back via a custom header (`navigation.setOptions`, `:112`) and a `beforeRemove` listener, then `goBack()` (`:108`) |

### AppearanceSettingsScreen

Light/dark mode, seasonal themes, themed animations. Every change is saved on the phone straight away.

| | |
|---|---|
| Hooks | `useAppTheme()` → `appearance`, `currentSeason`, `setColorMode`, `setSeasonalThemes`, `setThemedAnimations` (`:26`). `useColorScheme`, `useReduceMotion` (`:29`) |
| Storage | `appearanceSettings.ts` → AsyncStorage. These are device settings: they don't sync and survive sign-out |
| Rules | Color mode is System, Light or Dark (`:66`). Animations is a sub-setting shown only while seasonal themes are on. It is greyed out and shown as off while the phone's Reduce Motion is on (`:52`, `:96`) |

### NotificationSettingsScreen

Per-event notification toggles. It is reached only through the flag-gated Settings tile.

| | |
|---|---|
| Hooks | `useNavigation<any>`, `useNotifications()` → `preferences`, `savePreferences` (`:30`) |
| Local state | `draft: NotificationPreferences`, `permissionGranted`, `saving` (`:32-36`) |
| Services | `NotificationService.getPermissionStatus` (`:47`), `NotificationService.requestPermissions` (`:156`). Saves through `savePreferences`, which calls `UserService.updateNotificationPreferences` |
| Behavior | Hides the parent tab bar (`:59`). Saves on back (`:94`, `:98`). Offers `Linking.openSettings()` if permission is denied |
