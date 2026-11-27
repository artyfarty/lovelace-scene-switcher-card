# Scene Switcher Card

A [Mushroom](https://github.com/piitaya/lovelace-mushroom)-styled Home Assistant card that turns a set of scenes
into a row of buttons — **coloured by the lights stored in each scene**.

- Pick the scenes of an **area**, an explicit **list**, or the options of a **light-mode select**
  (`input_select` / `select`).
- Each button's icon disc shows the colours the scene *will* set (up to four, blended), read from the scene
  itself — no hand-picked `color:` per button.
- **Tap** activates the scene. **Hold** (or right click) opens it in the scene editor.
- The current scene (the most recently activated one, or the select's current option) is highlighted.
- Fits any cell of a sections view: icons and text shrink, then the layout goes horizontal, then icon-only —
  it never spills onto neighbouring cards.
- Visual editor included. No dependencies, a single JS file.

## Install

### HACS (custom repository)

HACS → ⋮ → *Custom repositories* → add this repository's URL as type **Dashboard**, install *Scene Switcher Card*,
reload the browser.

### Manual

1. Copy `scene-switcher-card.js` to `<config>/www/`.
2. Settings → Dashboards → ⋮ → *Resources* → add `/local/scene-switcher-card.js` as a **JavaScript module**
   (append `?v=<version>` and bump it on updates to defeat the browser cache).
3. Hard-refresh the browser.

## Configuration

```yaml
type: custom:scene-switcher-card
area: living_room          # every scene in this area
columns: 3                 # default 3
layout: vertical           # vertical (icon above name) | horizontal (icon left of name)
show_name: true
show_add: false            # a «new scene» tile (admins)
```

| Option | Default | Description |
| --- | --- | --- |
| `area` | — | Area id; takes every scene in it (scene's area → its device's area → the majority area of its lights), ordered by creation. |
| `scenes` | — | Explicit list of scenes; overrides `area`. Items may be objects with `entity`, `name`, `icon`, `color`. |
| `select` | — | An `input_select` / `select` whose options are light modes; overrides `scenes` and `area`. See below. |
| `options` | — | For `select`: map of option → scene, list of scenes, or `{scenes, icon, name, color}`. |
| `exclude` | — | Scenes (or select options) to hide. |
| `strip` | area name | Text(s) to remove from scene names (by default the area name, so «Night light in the bedroom» → «Night light»). |
| `columns` | `3` | Tiles per row. |
| `layout` | `vertical` | `vertical` or `horizontal`. |
| `show_name` | `true` | `false` = icon-only tiles; the icon grows with the tile. |
| `show_add` | `false` | Adds a tile that opens a new scene in the editor (admins only). |
| `hold_action` | `edit` | `edit` (scene editor) or `more-info`. |

Per-scene overrides:

```yaml
type: custom:scene-switcher-card
scenes:
  - scene.reading
  - entity: scene.movie
    name: Movie
    icon: mdi:movie-open
    color: [255, 117, 0]       # or a list of [r, g, b]; skips the lookup
```

### Light-mode select

If a room is driven by an `input_select` (an automation turns each option into a scene), point the card at the
select and map the options to scenes for their colours:

```yaml
type: custom:scene-switcher-card
select: input_select.living_room_light_mode
columns: 4
options:
  Day: scene.living_room_day
  Auto evening:
    scenes: [scene.living_room_day, scene.living_room_evening]
    icon: mdi:lightbulb-auto
  Evening: scene.living_room_evening
  Night: scene.living_room_night
```

Tap selects the option (your automation applies the scene), the select's state marks the current tile, a tile
mapped to several scenes blends their colours, hold opens the first mapped scene. Unmapped options are grey.

## Notes and limitations

- **Colours need an admin user.** They come from the scene editor's config API
  (`/api/config/scene/config/<id>`), which Home Assistant only serves to administrators. Non-admins get uncoloured
  tiles (set `color:` per scene if needed); the current tile is then marked with the theme colour.
- Only UI-created scenes (they carry an `id`) can be opened in the editor or coloured automatically; YAML scenes
  fall back to more-info and need `color:`.
- «Current» means *last activated*; the card doesn't check whether the lights still match the scene.

## License

[MIT](LICENSE)
