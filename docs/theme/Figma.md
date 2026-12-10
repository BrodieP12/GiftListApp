# Designing themes in Figma

The app's colors and seasonal decorations live in one file,
`src/theme/tokens.json`. A Figma plugin in this repo turns that file into a
Figma design (variables, components, every screen) and turns your edits back
into the file.

```
tokens.json ──"Build design file"──▶ Figma ──"Export theme for the app"──▶ import script ──▶ tokens.json
```

## One-time setup

1. Install the **Figma desktop app** (development plugins only run there).
2. Create a new, empty design file.
3. Menu → **Plugins → Development → Import plugin from manifest…** and pick
   `figma/theme-plugin/manifest.json` from this repo.

## Build the design file

In the empty file: **Plugins → Development → GiftList Theme → Build design
file**. It takes a little while and creates four pages:

| Page | What's on it |
|---|---|
| **Theme** | A palette board for every theme: every color, the header gradient, the pattern and the falling effect |
| **Components** | Button (Primary / Secondary / Danger / Disabled), input, field, switch, list row, gift row, badge, avatar, chat bubbles, header, tab bar, pattern, effect, popup |
| **Screens** | Login, Dashboard, List Detail, Add Item, Edit List, Friends, Messages, Chat, Profile, Store and Notification Preferences, Create Account, plus the item-detail and delete popups |
| **Theme previews** | Login, Dashboard, List Detail, Chat and the item popup in every season × Light/Dark |

The screens are rebuilt from the app's layout and text, not screenshots, so
they're close but not pixel-exact. Icons and photos are placeholders.

## How the variables work

Two variable collections:

- **Theme**, with modes **Light** and **Dark**. Everything in the design is
  bound to these (`primary`, `card`, `decor/gradient/on`, …).
- **Season (source)**, with modes **regular**, **holiday**, **valentines**,
  **halloween**. It holds the real values, as `light/primary`,
  `dark/primary`, and so on. The Theme variables point at these.

To see a screen in another theme, select its frame and pick both modes in
the right panel under **Layer → Appearance** (for example Theme: Dark and
Season (source): holiday).

**To change a color or decoration, edit it in the Season (source)
collection** (`light/…` for light mode, `dark/…` for dark mode). Every screen
using it updates.

Decorations, per season and appearance:

| Variable | Meaning |
|---|---|
| `decor/gradient/on`, `from`, `to`, `angle` | Header gradient. Angle is CSS-style: 90 = left→right, 135 = top-left→bottom-right |
| `decor/gradient/text` | Header title color (white on most gradients) |
| `decor/pattern/snowflakes`, `hearts`, `dots` | Which background pattern to show (turn on at most one) |
| `decor/pattern/color` | Pattern color. **Its transparency is the pattern's opacity**; keep it around 5% |
| `decor/effect/snow`, `hearts`, `leaves` | Which falling effect to show (at most one) |
| `decor/effect/color`, `count`, `speed` | Effect color, how many shapes (max 40), and speed (1 = about 12 s to fall the screen) |

Figma shows the effect as a still frame. The movement only happens in the
app.

**Adding a season:** add a mode to **Season (source)** named with a short id
(e.g. `easter`) and fill in its values. After importing, add its dates to
`SEASON_DATES` in `src/theme/seasons.ts`; the import script reminds you.

**Plan limits:** this needs 4 modes in the Season collection and 2 in Theme.
If your plan allows fewer, the plugin builds what it can and lists the
modes it skipped.

## Bring changes back into the app

1. **Plugins → Development → GiftList Theme → Export theme for the app**,
   then **Download tokens.json**.
2. In the repo:
   ```bash
   node scripts/import-figma-theme.js ~/Downloads/tokens.json --dry-run   # preview
   node scripts/import-figma-theme.js ~/Downloads/tokens.json
   ```
   It checks the file, lists every change, writes `src/theme/tokens.json`
   and rebuilds the plugin.
3. `npm test`, commit, and publish an OTA update (see `docs/CI_CD.md`).
   Theme changes don't need a store release.

## The other direction

After someone edits `tokens.json` in code, run
`node figma/theme-plugin/build.js`, then in Figma run **Update variables from
the app**. It updates the variable values without touching any layers.

## Files

| Path | What |
|---|---|
| `src/theme/tokens.json` | The values |
| `figma/theme-plugin/src/plugin.js` | Plugin source |
| `figma/theme-plugin/build.js` | Builds `code.js` (what Figma runs) from the source and tokens |
| `figma/theme-plugin/manifest.json`, `ui.html` | Plugin manifest and the export window |
| `scripts/import-figma-theme.js` | Imports an export into `tokens.json` |
| `src/theme/figmaPlugin.test.ts` | Runs the plugin against a fake Figma: builds, and checks export round-trips |
