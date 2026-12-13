# GiftListApp

Shared gift lists: create wishlists, share them with a 7-character code, and let friends claim items without the
owner seeing who claimed what. Includes friends, 1:1 messaging, push notifications, seasonal themes and
over-the-air updates.

Built with Expo SDK 54 (dev client), React Native 0.81, TypeScript, React Navigation 7 and Supabase.

## Quick start

```powershell
npm ci
```

Copy `.env.example` to `.env` and set at least `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`.

```powershell
npx expo run:android
```

```powershell
npm test
```

## Documentation

- [docs/erne/setup.md](docs/erne/setup.md): prerequisites, env vars, builds, OTA, CI
- [docs/erne/architecture.md](docs/erne/architecture.md): stack, layering, theming, diagrams
- [docs/erne/navigation.md](docs/erne/navigation.md) and [docs/erne/screens.md](docs/erne/screens.md): routes,
  deep links and per-screen blueprints
- [docs/erne/](docs/erne/): API, hooks, state, components, dead code, type safety and dependency health
- [docs/](docs/): hand-written docs (CI/CD, push notifications, theme and Figma, plans)
