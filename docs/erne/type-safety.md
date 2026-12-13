<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Type safety

`tsconfig.json` has `"strict": true` and excludes `functions/` and `supabase/` (they have their own configs).

## Two counts

| Source | `any` count | Method |
|---|---|---|
| `erne audit` scanner | 160 | Matches the word `any`, so it also counts prose in comments ("any insert", "any failure") |
| Type-position search (this doc) | **123 in 42 files** | Matches `: any`, `as any`, `<any>`, `any[]` on non-comment lines |

The tables below use the type-position count.

## By category

| Category | `any` | Files |
|---|---|---|
| App services (`src/services`, non-test) | 18 | 6 |
| App screens | 18 | 10 |
| App hooks and navigation | 4 | 3 |
| **App source subtotal** | **40** | **19** |
| Legacy Firebase functions (non-test) | 24 | 9 |
| Tests (app + functions) | 59 | 14 |
| **Total** | **123** | **42** |

## Worst offenders (non-test)

| File | `any` |
|---|---|
| `functions/src/videoExtractor.ts` | 8 |
| `src/services/UserService.ts` | 4 |
| `src/services/FriendService.ts` | 4 |
| `src/screens/CreateProfile.tsx` | 4 |
| `functions/src/priceAnalyzer.ts` | 4 |
| `src/services/MessageService.ts` | 3 |
| `src/services/ListService.ts` | 3 |
| `src/services/ClaimService.ts` | 3 |
| `src/screens/NotificationSettingsScreen.tsx` | 3 |
| `src/screens/AccountSettingsScreen.tsx` | 3 |

## Patterns behind the app's 40

1. **Supabase row mapping (17):** `mapRowTo*(row: any)` and `.map((r: any) => ...)` in every service, plus
   `mapListRow` (`useLists.ts:6`) and `members.map((m: any) => ...)` (`ListEditScreen.tsx:125`). Generating types
   with `supabase gen types typescript` and using `createClient<Database>()` would remove most of them.
2. **`catch (err: any)` (9):**
   - `UserService.ts:279`, `:312`
   - `LoginScreen.tsx:73`
   - `CreateProfile.tsx:276`
   - `AccountSettingsScreen.tsx:88`
   - `NotificationSettingsScreen.tsx:74`
   - `ResetPasswordScreen.tsx:63`
   - `SetNewPasswordScreen.tsx:80`
   - `UserProfileScreen.tsx:94`

   Use `unknown` and narrow with `instanceof Error`.
3. **Navigation (11):**
   - `useNavigation<any>()` in AccountSettings (`:38`), NotificationSettings (`:27`), Settings (`:48`) and
     UserProfile (`:54`)
   - `beforeRemove` listener `e: any` (2)
   - `navigation: any` in `CreateProfile.tsx:81`
   - `as any` in `FriendsScreen.tsx:145`
   - `MessagesTab.params?: any` (`AppNavigator.tsx:83`)
   - `useRef<any>` (`AppNavigator.tsx:276`), also passed as `RefObject<any>` (`useNotifications.tsx:37`)

   `NavigatorScreenParams` and `createNavigationContainerRef<TabParamList>()` would type all of them. For
   `SettingsScreen`, typing `SettingsTile.route` as `keyof AppStackParamList` would let `navigate(tile.route)` be
   type-checked.
4. **Other (3):**
   - `Checkbox` props `any` (`CreateProfile.tsx:50`)
   - DateTimePicker `event: any` (`CreateProfile.tsx:371`)
   - `CrashLogger.error(error: any)` (`LoggingService.ts:61`)

The new theme, OTA, share and password-reset code (`src/theme/**`, `OtaUpdateService`, `ShareService`,
`PasswordResetLink`, `PushNotificationService`) has **no** `any`.
