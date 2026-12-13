<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# State

| Kind | Used here |
|---|---|
| Global client state | 5 React Contexts (below) |
| Server state | Hook-local `useState`, fed by Supabase Realtime subscriptions. See [hooks.md](hooks.md) |
| Form state | Controlled `useState` per screen (no React Hook Form) |
| Zustand / Redux stores | **none** |
| TanStack Query keys | **none** |

What's persisted on the device, all in AsyncStorage:

| What | Where |
|---|---|
| Supabase session | `src/api/supabase.ts:40` |
| Appearance settings (`@giftlist_appearance_settings`) | `theme/appearanceSettings.ts:55`, `:65` |
| Caches of preferred retailers and notification preferences | `UserService.ts:164-294` |
| Per-list store prefs | `ListService.ts:151`, `:212` |
| Last-seen What's New key | `WhatsNewService.ts:35`, `:44` |
| `debug_mode` | `LoggingService.ts:23` |

The project rules in `.claude/rules/common/state-management.md` recommend Zustand + TanStack Query. The code
doesn't use either, and `CLAUDE.md` lists "State: None". Treat the rules file as aspirational.

## Contexts

### AuthContext
`src/hooks/useAuth.ts:62`, provided by `AuthProvider` (`App.tsx`).

```ts
interface AuthContextType {
  user: User | null;                 // app user = auth user + profiles row
  session: Session | null;           // Supabase session
  loading: boolean;                  // true until the persisted session is restored
  logout: () => Promise<void>;
  updateUserPreferences: (retailers: string[]) => void;
  updateNotificationPreferences: (preferences: NotificationPreferences) => void;
  updateUsername: (username: string) => void;
  isRecoveringPassword: boolean;     // from an accepted reset link until the new password is saved
  setNewPassword: (password: string) => Promise<void>;
  cancelPasswordRecovery: () => Promise<void>;
}
```

### ThemeContext
`src/theme/ThemeContext.tsx:54`, provided by `ThemeProvider`. Hook: `useAppTheme()`.

```ts
interface ThemeContextProps {
  isDark: boolean;
  colors: ThemeColors;              // light/dark palette with the active season's overrides layered on
  season: Season | null;            // seasonal theme currently applied (null if none today or turned off)
  currentSeason: Season | null;     // today's season whether or not seasonal themes are on
  decor: ThemeDecor;                // gradient / pattern / falling effect; empty when none
  appearance: AppearanceSettings;   // { colorMode, seasonalThemes, themedAnimations }
  setColorMode: (mode: ColorMode) => void;          // 'system' | 'light' | 'dark'
  setSeasonalThemes: (enabled: boolean) => void;
  setThemedAnimations: (enabled: boolean) => void;
  toggleTheme: () => void;
}
```

- `ThemeColors`, `ThemeDecor` and the palettes come from `src/theme/palettes.ts`, a typed view of
  `src/theme/tokens.json`.
- Seasons and their dates are in `src/theme/seasons.ts`.
- Appearance settings load and save through `src/theme/appearanceSettings.ts`. They are per device and survive
  sign-out.

### UpdateContext
`src/hooks/useAppUpdate.tsx:38`, provided by `UpdateProvider`.

```ts
interface UpdateContextType {
  isChecking: boolean;
  updateInfo: AppUpdateInfo | null;
  error: string | null;
  checkForUpdates: () => Promise<void>;
  openUpdate: () => Promise<boolean>;
}
```

### FeedbackContext
`src/theme/FeedbackContext.tsx:22`, provided by `FeedbackProvider`. Hook: `useFeedback()`.

```ts
interface FeedbackContextType { openFeedback: () => void; closeFeedback: () => void; isFeedbackVisible: boolean }
```

### NotificationContext
`src/hooks/useNotifications.tsx:34`, provided by `NotificationProvider` inside `RootNavigator`
(`AppNavigator.tsx:303`).

```ts
interface NotificationContextValue {
  preferences: NotificationPreferences;
  showInAppBanner: (payload: InAppNotificationPayload) => void;
  dismissBanner: () => void;
  savePreferences: (next: NotificationPreferences) => Promise<void>;
}
```

`NotificationPreferences` (`src/types/notifications.ts:38`) is `{ globalEnabled, events }`. It is stored on
`profiles` and merged with defaults by `mergeNotificationPreferences`.

## Data model

`src/types/models.ts`

| Type | Line | Notes |
|---|---|---|
| `User` | 27 | Signed-in user. Uses `uid` |
| `UserProfile` | 184 | Public profile of other users. Uses `id`, not `uid` |
| `GiftList` | 69 | `ownerId`, `title`, `isPrivate`, `isArchived`, `shareCode?`, `inheritStorePreferences?`, `preferredRetailers?` |
| `GiftItem` | 94 | |
| `ItemClaim` | 120 | |
| `GiftItemUI` | 134 | `GiftItem` + `claimStatus` (always null for owners) |
| `Friend` / `FriendStatus` | 169 / 157 | `'pending' \| 'accepted' \| 'declined'` |
| `Conversation` | 205 | `participants: UserProfile[]` |
| `Message` | 213 | |
| `Feedback` | 142 | |

## Security note

Supabase stores the auth session (access and refresh tokens) in **AsyncStorage**, which is unencrypted
(`src/api/supabase.ts:40`). The project rule in `.claude/rules/common/security.md` says tokens must use a secure
store such as `expo-secure-store`.
