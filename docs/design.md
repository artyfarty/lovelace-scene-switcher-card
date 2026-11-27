# Design notes

Why the card works the way it does, and the bugs that shaped `_fit()`. Read before changing sizing logic.

## Colours

- Source: `GET /api/config/scene/config/<id>` via `hass.callApi` — the scene's *stored* target states, not the
  lights' current states. Admin-only endpoint (see README).
- Per light: `rgb_color` (HA stores it for colour-temp scenes too) → `rgbw/rgbww` → `hs_color` → kelvin/mireds →
  none. Lights that store only brightness (dimmers, monitor backlights) count as warm white **only** when nothing
  in the scene has a colour — otherwise they'd wash every palette towards white.
- Brightest first, near-duplicates merged (L1 distance < 60), max 4 colours. All lights off → grey + off icon.
- Disc: smooth conic sweep closing on the first colour (hard-stop segments looked like a pie chart). Active tile:
  faint 135° linear wash + accent border; inactive disc at 30 % alpha.
- Refetch key: scene `id` + `last_updated` — changes on activation and when HA re-creates the scene after a
  save in the editor. No polling.
- Uncoloured current tile (non-admin, no `color:`) gets a theme-coloured filled disc + tint; a thin border alone
  was easy to miss. Coloured tiles are unaffected (`.tile.active:not(.colored)`).

## Sizing in a sections view (the hard part)

The grid row is 56 px and the gap 8 px (theme tokens `--row-height` / `--row-gap`). Natural sizes are chosen to
line up with it: a horizontal tile row = 1 grid row, a vertical one = 2 grid rows; the 8 px gap between tile rows
equals the grid gap, so `getGridOptions().rows = tileRows × (1 | 2)` fits exactly.

When the user resizes the card in the UI (`grid_options.rows/columns`), `_fit()` shrinks the content **into**
the cell: smaller disc + one line → horizontal → icon only; narrow vertical tiles use 12 px text on two lines.

Rules learned the hard way:

1. **Never measure the height.** The host's height can be its own content height (first paint, stacks), so
   shrinking to a measured height locks the card small. Compute it instead: only with `layout === "grid"` and a
   numeric `grid_options.rows` (else the rows `getGridOptions()` asked for), as
   `rows × rowHeight + (rows − 1) × rowGap`.
2. **Resolve theme tokens through the browser.** A hidden `.probe` element sized `var(--row-height)` ×
   `var(--row-gap)` returns px whatever the unit; `parseFloat` on the raw value does not.
3. **Take the column count from the config, never from computed CSS.** On a dashboard's first paint the
   computed custom property is still empty → read as 1 column → N tiles in N rows of ~24 px. (Looked fine in the
   card editor, broken after a dashboard load — different render order.)
4. Only the width is measured (ResizeObserver on the host); it never depends on the content, so no feedback.

Version history of these bugs: 1.0.0 fixed-size tiles overflowed a `rows: 1` cell; 1.0.1 measured the height
(rule 1); 1.0.2/1.0.3 parsed tokens and blamed units (rule 2 is still right, but wasn't the cause); 1.0.4 found
rule 3 by inspecting a live dashboard in headless Chromium.

## Hold vs tap

Pointer-down starts a 500 ms timer; firing it marks the gesture as held so the following `click` is swallowed.
Right click (`contextmenu`) = hold. Keyboard Enter/Space = tap. Navigation uses `history.pushState` +
`location-changed`, which is how HA's own cards navigate.

## Testing

`dev/preview.html` renders the card with stubbed `ha-card`/`ha-icon` and synthetic scenes in several cell sizes
(natural, `rows: 1`, half width, masonry, a cell that grows after first paint, rem tokens, non-admin, select
mode). Screenshot it headless and compare; the red dashed outline is the grid cell — nothing may cross it.
