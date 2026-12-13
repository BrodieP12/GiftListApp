<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Dead code

The scanner flagged 27 exports as potentially unused. Each one was checked with a whole-repo search of `src/`
(tests included), `functions/src/` and `App.tsx`.

## Truly unused (no references outside the defining file)

| Export | File | Type | Note |
|---|---|---|---|
| `AccessDeniedModal` | `src/components/modals/AccessDeniedModal.tsx` | component | Safe to delete |
| `ImageViewerModal` | `src/components/modals/ImageViewerModal.tsx` | component | Safe to delete, or wire into `ItemDetailModal` |
| `useListItems` | `src/hooks/useListItems.ts` | hook | Overlaps `useListDetail` |
| `useUserProfile` | `src/hooks/useUserProfile.ts` | hook | Unused |
| `ColorRole` | `src/theme/palettes.ts` | type | Declared, never referenced, even in its own file |
| `NotificationActionId` | `src/types/notifications.ts` | type | Declared, never referenced |
| `suggestSubstitutions` | `functions/src/itemSubstitution.ts` | Firebase function | Not exported from `functions/src/index.ts`, so never deployed |
| `createVertexAIClient` | `functions/src/aiObservability.ts` | function | Unused |
| `createAiGenerationContext` | `functions/src/aiObservability.ts` | function | Unused |

The scanner missed these, found by import search:
- `ScrollToBottomFab` (`src/components/common/ScrollToBottomFab.tsx`) has no importers.
- `SmartAdBanner` (`src/components/common/SmartAdBanner.tsx`) is entirely commented out and exports nothing.

## Used only inside their own file (drop the `export`, keep the code)

| Export | File | Type |
|---|---|---|
| `DEFAULT_EVENT_CONFIGS` | `src/constants/notifications.ts` | const |
| `NotificationListenerOptions` | `src/services/notificationListener.ts` | type |
| `DispatchNotificationParams` | `src/services/NotificationService.ts` | type |
| `ButtonVariant`, `ConfirmationButton` | `src/components/modals/Confirmation.tsx` | types |
| `FindListingResponse`, `ScrapedData` | `src/services/RetailerService.ts` | types |
| `ShareListOptions` | `src/services/ShareService.ts` | type |
| `RecoveryStackParamList` | `src/navigation/AppNavigator.tsx` | type |
| `MIN_PASSWORD_LENGTH` | `src/screens/SetNewPasswordScreen.tsx` | const |
| `SettingsTile`, `SETTINGS_TILES` | `src/screens/SettingsScreen.tsx` | type, const |
| `isLightColor` | `src/theme/decor/useThemedHeaderOptions.tsx` | function |
| `PatternDecor`, `EffectDecor`, `ThemeTokens` | `src/theme/palettes.ts` | types |
| `SeasonId`, `MonthDay` | `src/theme/seasons.ts` | types |

Types that appear in a public signature are reasonable to keep exported:
- `ConfirmationButton` (the `buttons` prop)
- `ScrapedData` (the `fetchItemMetadata` return type)
- `ShareListOptions` (the `shareList` param)
- `SeasonId` / `MonthDay` (parts of `Season`)

Param-list types such as `RecoveryStackParamList` are conventionally exported too. Real cleanup candidates are the
"truly unused" table above.

## Larger candidate: legacy `functions/`

The Firebase Cloud Functions folder (`functions/`, 10 exported functions) has no callers in the app, which uses
Supabase Edge Functions. Confirm in the Firebase console whether any are still deployed before removing them.
Firebase itself is still needed for **FCM** push delivery (`google-services.json`).
