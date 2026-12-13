<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Hooks

- **`src/hooks/`:** 10 files exporting 14 hooks and providers.
- **`src/theme/`:** three more context hooks (`useAppTheme`, `useFeedback`, `useReduceMotion`) and
  `useThemedHeaderOptions`.
- **How data hooks work:** they open a Supabase Realtime subscription through a `*Service.listenTo*` method in
  `useEffect`, and call its unsubscribe in cleanup.
- **Server state:** there is no TanStack Query; server state lives in hook-local `useState`.

## Summary

| Hook | File | Params | Returns | Consumers |
|---|---|---|---|---|
| `useAuth` | `useAuth.ts:339` | — | `{ user, session, loading, logout, updateUserPreferences, updateNotificationPreferences, updateUsername, isRecoveringPassword, setNewPassword, cancelPasswordRecovery }` | RootNavigator, 10 screens, useNotifications, FeedbackModal, WhatsNewPrompt, GiftListRow |
| `AuthProvider` | `useAuth.ts:95` | `{ children }` | provider | `App.tsx` |
| `useLists` | `useLists.ts:44` | `userId?: string` | `{ ownedLists, sharedLists, loading, error, fetchLists, createList, archiveList, unarchiveList, deleteList, joinList }` | DashboardScreen |
| `useListDetail` | `useListDetail.ts:42` | `ownerId, listId, isOwner, currentUserId?` | `{ items, loading, error, handleToggleClaim }` | ListDetailScreen |
| `useListItems` | `useListItems.ts:22` | `listId, userId?` | items + add/delete | **none (unused)** |
| `useFriends` | `useFriends.ts:32` | `userId?: string` | `{ friends, accepted, pending, loading, error, sendRequest, acceptRequest, declineRequest, removeFriend }` | FriendsScreen |
| `useConversations` | `useConversations.ts:33` | `userId?: string` | `{ conversations, loading, error, openConversation }` | ConversationsScreen, FriendsScreen |
| `useMessages` | `useConversations.ts:88` | `conversationId?: string` | `{ messages, loading, sendMessage }` | ConversationScreen |
| `useUserProfile` | `useUserProfile.ts:31` | `uid: string \| null` | `{ profile, loading }` | **none (unused)** |
| `useNotifications` | `useNotifications.tsx:185` | — | `{ preferences, showInAppBanner, dismissBanner, savePreferences }` | NotificationSettingsScreen |
| `NotificationProvider` | `useNotifications.tsx:41` | `{ navigationRef, children }` | provider | RootNavigator |
| `useAppUpdate` | `useAppUpdate.tsx:167` | — | `{ isChecking, updateInfo, error, checkForUpdates, openUpdate }` | UserProfileScreen, WhatsNewPrompt |
| `UpdateProvider` | `useAppUpdate.tsx:47` | `{ children }` | provider | `App.tsx` |
| `useFlag` | `useFlag.ts:19` | `flag: FeatureFlag` | `boolean` (`useFeatureFlag(flag) === true`) | useNotifications, SettingsScreen, UserProfileScreen |
| `useAppTheme` | `theme/ThemeContext.tsx:161` | — | see [state.md](state.md#themecontext) | every screen, most components, AppNavigator |
| `useFeedback` | `theme/FeedbackContext.tsx:46` | — | `{ openFeedback, closeFeedback, isFeedbackVisible }` | UserProfileScreen, FeedbackTrigger |
| `useReduceMotion` | `theme/useReduceMotion.ts:10` | — | `boolean` (phone's Reduce Motion) | AppearanceSettingsScreen, SeasonalEffect |
| `useThemedHeaderOptions` | `theme/decor/useThemedHeaderOptions.tsx:33` | — | stack `screenOptions` (gradient header) or `{}` | every stack in AppNavigator |

---

## useAuth / AuthProvider

`src/hooks/useAuth.ts`

- **Startup:** restores the persisted session with `supabase.auth.getSession()` (`:165`). Until then `loading` is
  true and `RootNavigator` shows a spinner.
- **Auth events:** subscribes to `supabase.auth.onAuthStateChange` (`:178`), which does three things:
  - syncs the PostHog identity
  - sets recovery on `PASSWORD_RECOVERY` (`:181`)
  - reloads the profile only when the user id changes (`:189`), so token refreshes don't reset the app
- **Profile:** loads `UserService.getUserProfile(uid)` (`:246`). If the profile is missing, it auto-provisions one
  with `createDefaultUser` + `UserService.createUserProfile` (`:249`).
- **Password-reset links:** handled with `Linking.getInitialURL()` (`:220`) and `Linking.addEventListener('url')`
  (`:223`). The URL goes to `parseResetLink` (`:204`), then
  `beginRecovery(() => AuthService.startRecoveryFromLink(...))` (`:211`).
- **`setNewPassword(pw)`** (`:273`): `AuthService.updatePassword`, clears recovery, loads the profile (signs in).
- **`cancelPasswordRecovery()`** (`:281`): `PushNotificationService.unregister()`, then
  `supabase.auth.signOut({ scope: 'local' })`.
- **`logout()`** (`:267`): `PushNotificationService.unregister()` (`:269`), then `supabase.auth.signOut()` (`:270`).
- **`update*` methods:** patch the in-memory `user` after a service call has saved the change.
- **Test:** `hooks/__tests__/useAuth.test.tsx`.

```tsx
const { user, loading, logout, isRecoveringPassword } = useAuth();
```

## useLists

`src/hooks/useLists.ts`

- Merges `ListService.listenToOwnedLists` (`:80`) and `ListService.listenToSharedLists` (`:86`). `loading` clears
  only after both have reported.
- `fetchLists()` is a manual refetch that queries `supabase` directly.
- Mutations: `createList(name, isSharable)`, `deleteList`, `archiveList`, `unarchiveList`, `joinList(code)` (RPC
  `join_list_by_code`).

```tsx
// src/screens/DashboardScreen.tsx:52
const { ownedLists, sharedLists, loading, createList, archiveList, deleteList, joinList } = useLists(user?.uid);
```

## useListDetail

`src/hooks/useListDetail.ts`

- Always subscribes to `ListService.listenToItems(listId)` (`:79`).
- Subscribes to `ClaimService.listenToClaimsForList(listId)` (`:89`) **only when `!isOwner`**. This is the
  surprise-preserving rule.
- `handleToggleClaim(itemId, currentClaimer)` calls `ClaimService.unclaimItem` (`:117`) or
  `ClaimService.claimItem(itemId, currentUserId, ownerId, listId)` (`:119`).

```tsx
// src/screens/ListDetailScreen.tsx:67
const { items, loading, handleToggleClaim } = useListDetail(ownerId, listId, isOwner, currentUserId);
```

## useFriends

`src/hooks/useFriends.ts`. `FriendService.listenToFriends` (`:44`) returns rows split by `status` into `accepted`
and `pending`. The actions wrap `FriendService.sendRequest` (`:55`) / `acceptRequest` (`:64`) / `declineRequest`
(`:73`) / `removeFriend` (`:82`).

## useConversations / useMessages

`src/hooks/useConversations.ts`

- `useConversations` subscribes to `MessageService.listenToConversations` (`:47`).
  `openConversation(otherUserId)` calls `MessageService.getOrCreateConversation` (`:66`, RPC `create_conversation`).
- `useMessages` subscribes to `MessageService.listenToMessages` (`:96`), oldest first.
  `sendMessage(senderId, content)` trims the content and calls `MessageService.sendMessage` (`:112`).

## useNotifications / NotificationProvider

`src/hooks/useNotifications.tsx`

- Off unless the `notifications` PostHog flag is on (`useFlag`, `:43`; guard at `:126`). Then there's no
  permission prompt, listener or banner.
- When on, it does two things:
  - Calls `NotificationService.initializeNotifications(true)` (`:133`). If permission is granted,
    `PushNotificationService.register()` follows (`:136`).
  - Starts `startNotificationListener({ userId, getPreferences, onInAppNotification, onNavigate })`.
- Renders `NotificationBanner` for in-app events. Banners auto-dismiss after 4.5 s (`BANNER_TIMEOUT_MS`, `:25`).
- `navigateToTarget` (`:77`) routes taps across tabs. See [navigation.md](navigation.md#cross-tab-navigation).
- `savePreferences` normalizes the preferences, then calls `UserService.updateNotificationPreferences` (`:117`).

## useAppUpdate / UpdateProvider

`src/hooks/useAppUpdate.tsx`

- **Store updates:** on mount it calls `UpdateService.checkForUpdates()` (the `app_config` table) and
  `UpdateService.checkPlayUpdate()` in parallel (`:59-60`).
  - `openUpdate()` prefers a Play in-app update (`startPlayUpdate`, `:80`) and falls back to opening
    `downloadUrl` (`:83`).
  - When a Play download finishes, a "Restart" alert calls `UpdateService.completePlayUpdate()` (`:43`).
- **OTA updates** (`:106-128`):
  - Only when `OtaUpdateService.isEnabled()`.
  - On return to the foreground it applies a downloaded update if the app was in the background 30+ minutes
    (`shouldApplyOnResume`).
  - Otherwise it fetches a new update at most hourly (`OTA_CHECK_INTERVAL_MS`).

## useFlag

`src/hooks/useFlag.ts`. A thin wrapper over PostHog `useFeatureFlag` that returns a strict boolean. Known flags:
`FeatureFlags.notifications = 'notifications'`.

## Unused hooks

`useListItems` and `useUserProfile` have no importers. `useListDetail` and `useAuth` cover the same ground. See
[dead-code.md](dead-code.md).
