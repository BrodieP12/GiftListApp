<!-- ERNE Audit | Generated: 2026-12-13T08:00:00Z | Code: main @ bc6158e | Source hash: ecgn0l | Confidence: high -->

# Components

21 component files in `src/components/`, plus 3 decor components in `src/theme/decor/`. 16 of the 21 have a
TSDoc block. The ones without are NotificationBanner, SmartAdBanner, Confirmation, ImageViewerModal and
ProductMatchModal. "Used in" was found by searching imports, not taken from the scanner.

## Catalog

| Component | File | Used in | Status |
|---|---|---|---|
| `Button` | `common/Button.tsx:55` | DashboardScreen, ListEditScreen, UserProfileScreen, FeedbackModal, UpdateModal, WhatsNewModal | active |
| `ErrorBoundary` (class) | `common/ErrorBoundary.tsx:26` | `App.tsx` | active |
| `FeedbackModal` | `common/FeedbackModal.tsx:50` | FeedbackTrigger | active |
| `FeedbackTrigger` | `common/FeedbackTrigger.tsx:27` | `App.tsx` | active, has a test |
| `NotificationBanner` | `common/NotificationBanner.tsx:15` | `NotificationProvider` (useNotifications.tsx) | active |
| `ProfileImage` (**default export**) | `common/ProfileImage.tsx:156` | UserProfileScreen | active |
| `ScrollToBottomFab` | `common/ScrollToBottomFab.tsx:28` | — | **unused** |
| `SmartAdBanner` | `common/SmartAdBanner.tsx` | — | **fully commented out** |
| `UpdateModal` | `common/UpdateModal.tsx:29` | `UpdateProvider` (useAppUpdate.tsx), UserProfileScreen | active |
| `WhatsNewModal` | `common/WhatsNewModal.tsx:32` | UserProfileScreen, WhatsNewPrompt | active, has a test |
| `WhatsNewPrompt` | `common/WhatsNewPrompt.tsx:17` | `App.tsx` | active |
| `GiftItemRow` | `lists/GiftItemRow.tsx:80` | ListDetailScreen | active |
| `GiftListRow` | `lists/GiftListRow.tsx:53` | DashboardScreen | active |
| `ItemDetailModal` | `lists/ItemDetailModal.tsx:31` | ListDetailScreen | active |
| `AccessDeniedModal` | `modals/AccessDeniedModal.tsx:27` | — | **unused** |
| `ConfirmationModal` | `modals/Confirmation.tsx:42` | DashboardScreen, ListDetailScreen | active |
| `CreateListModal` | `modals/CreateList.tsx:50` | DashboardScreen | active |
| `ImageViewerModal` | `modals/ImageViewerModal.tsx:20` | — | **unused** |
| `JoinListModal` | `modals/JoinListModal.tsx:33` | DashboardScreen | active |
| `ProductMatchModal` | `modals/ProductMatchModal.tsx:23` | AddItemScreen | active |
| `ShareCodeModal` | `modals/ShareCodeModal.tsx:45` | DashboardScreen | active, has a test |
| `SeasonalEffect` | `theme/decor/SeasonalEffect.tsx:191` | `App.tsx` | active |
| `ThemePattern` | `theme/decor/ThemePattern.tsx:43` | Dashboard, ListDetail, Friends, Conversations screens | active |
| `ThemeGradient` | `theme/decor/ThemeGradient.tsx:23` | `useThemedHeaderOptions` | active |

Departures from the project rules (`.claude/rules/common/coding-style.md`):
- `ProfileImage` uses a default export.
- `ErrorBoundary` is a class. That is unavoidable for error boundaries.
- `modals/CreateList.tsx` exports `CreateListModal`, so the file name doesn't match the component.
- `modals/Confirmation.tsx` exports `ConfirmationModal`, with the same mismatch.

Most components build styles from theme colors (`createStyles(colors)`). Hard-coded hex colors were moved into
`tokens.json` in `f72b10e`.

---

## common/

### Button
`common/Button.tsx:55`

| Prop | Type | Required |
|---|---|---|
| `title` | `string` | yes |
| `onPress` | `() => void` | yes |
| `variant` | `'primary' \| 'secondary' \| 'danger'` | |
| `loading` | `boolean` | |
| `disabled` | `boolean` | |
| `icon` | `string` (FontAwesome5 name) | |
| `iconPosition` | `'left' \| 'right'` | |
| `style` / `textStyle` | `StyleProp<ViewStyle>` / `StyleProp<TextStyle>` | |

```tsx
// src/screens/ListEditScreen.tsx:380
<Button title="Save Changes" onPress={handleSave} loading={saving} ... />
```

### ErrorBoundary
`common/ErrorBoundary.tsx:26`. Props: `{ children }`. Wraps the whole app. It shows the error message and
component stack on screen and logs through `CrashLogger.error` (Sentry + `error_logs`, `:35`). It is the only error boundary, so there are
none per screen.

### FeedbackTrigger / FeedbackModal
- `FeedbackTrigger` (`:27`) wraps the navigator and renders `FeedbackModal` when `useFeedback().isFeedbackVisible`
  is true. Its shake listener is removed on cleanup (`8d8c3d9`, tested).
- `FeedbackModal` takes `{ visible, onClose }` and submits through `FeedbackService.submitFeedback`, which writes
  to the `feedback` table.

### NotificationBanner
`common/NotificationBanner.tsx:15`. Props: `{ notification: InAppNotificationPayload | null, onPress, onDismiss }`.
Mounted by `NotificationProvider`. Auto-dismisses after 4.5 s.

### ProfileImage
`common/ProfileImage.tsx` (default export). Props: `{ email, givenName, familyName, size?, onPress?, style? }`.
Shows an initials avatar with no photo upload.

### UpdateModal
`common/UpdateModal.tsx:29`. Props: `{ visible, updateInfo: AppUpdateInfo | null, onClose, onUpdate }`.

### WhatsNewModal / WhatsNewPrompt
`WhatsNewModal` takes `{ visible, notes: ReleaseNote[], onClose, onShowAll? }`. `WhatsNewPrompt` is mounted once
in `App.tsx`. After an update it shows the release notes not yet seen (`notesToShowOnLaunch`). It records the newest one with
`latestKeyFor(version)`, so OTA updates can add entries within the same app version.

### ScrollToBottomFab (unused) / SmartAdBanner (disabled)
`ScrollToBottomFab` takes `{ visible, onPress }` and nothing imports it. `SmartAdBanner` is entirely commented
out (Google Mobile Ads isn't wired up).

---

## lists/

### GiftListRow
`lists/GiftListRow.tsx:53`. Swipe-to-reveal delete row for a list.

| Prop | Type |
|---|---|
| `list` | `GiftList` |
| `onPress` | `() => void` |
| `onDelete?` | `(id: string) => void` (omitted for non-owners) |
| `revealWidth?` | `number` |
| `containerStyle`, `cardStyle`, `deleteActionStyle`, `titleStyle`, `subTitleStyle` | style overrides |

```tsx
// src/screens/DashboardScreen.tsx:161-165
<GiftListRow
  list={item}
  onPress={() => navigation.navigate('ListDetail', { listId: item.id, ownerId: item.ownerId })}
  onDelete={item.ownerId === user?.uid ? handleDeletePress : undefined}
/>
```

### GiftItemRow
`lists/GiftItemRow.tsx:80`. Swipeable item row with a claim toggle. Its props extend `GiftItemUI`, plus:
- `item`, `claim`
- `onPress`, `onDelete`
- `currentUserId`, `isOwner`
- `onToggleClaim(itemId, currentClaimer)`
- style overrides

### ItemDetailModal
`lists/ItemDetailModal.tsx:31`. Props: `{ item: GiftItemUI | null, isOwner, currentUserId, onClose, onToggleClaim }`.

---

## modals/

### ConfirmationModal
`modals/Confirmation.tsx:42`. A general-purpose dialog.

| Prop | Type |
|---|---|
| `visible`, `title`, `message` | required |
| `onConfirm?` | `(inputValue?: string) => void` |
| `onCancel?` | `() => void` |
| `confirmText?`, `cancelText?`, `hideCancel?` | |
| `type?` | `'danger' \| 'info'` |
| `customContent?` | `ReactNode` |
| `showInput?`, `inputPlaceholder?`, `initialInputValue?` | prompt mode |
| `buttons?` | `ConfirmationButton[]` (custom set, e.g. Archive / Delete / Cancel on the Dashboard) |
| `buttonLayout?` | `'stacked' \| 'row'` |

### CreateListModal
`modals/CreateList.tsx:50`. Props: `{ visible, onClose, onCreate(name, isSharable), loading? }`.

### JoinListModal
`modals/JoinListModal.tsx:33`. Props: `{ visible, onClose, onJoin(code): Promise<void> | void, loading? }`.
Strips non-alphanumerics, uppercases, and caps input at 7 characters.

### ShareCodeModal
`modals/ShareCodeModal.tsx:45`. Props: `{ visible, shareCode, listTitle?, sharerName?, onClose }`. Its Share button
calls `ShareService.shareList({ shareCode, listTitle, sharerName, source: 'list_created' })` (`:64`), which opens
the system share sheet with the code and the tester invite link. Tested.

### ProductMatchModal
`modals/ProductMatchModal.tsx:23`. Props: `{ visible, searchQuery, candidates: ProductMatchCandidate[], onSelect, onClose }`.

### AccessDeniedModal / ImageViewerModal (unused)
`AccessDeniedModal` takes `{ visible, onGoBack }`. `ImageViewerModal` takes `{ visible, imageUri, onClose }`.

---

## theme/decor/

### SeasonalEffect
`theme/decor/SeasonalEffect.tsx:191`. Shapes drifting down over the whole app (snow, hearts, leaves), from the
current theme's `decor.effect`.
- Mounted once in `App.tsx` above the navigator, with `pointerEvents="none"`.
- Uses the `Animated` API with the native driver.
- Renders nothing when there is no effect, when animations are off, or when Reduce Motion is on.
- Test: `decor.test.tsx`.

### ThemePattern
`theme/decor/ThemePattern.tsx:43`. No props. A faint repeating pattern drawn behind a screen's content; place it
as the root view's first child. Renders nothing when the theme has no pattern.

### ThemeGradient
`theme/decor/ThemeGradient.tsx:23`. Props: `{ gradient, style }`. Fills its parent with the theme gradient using
`react-native-svg`. Used for stack headers through `useThemedHeaderOptions`.
