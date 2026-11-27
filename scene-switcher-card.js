/*
 * scene-switcher-card — a Mushroom-styled row of scene buttons for Home Assistant.
 *
 * - Pick scenes explicitly (`scenes:`) or take every scene of an area (`area:`).
 * - Each button is coloured from the lights stored in the scene itself (read from the scene
 *   editor's config API, so the colour is what the scene WILL set, not what is on now).
 * - Tap = activate. Hold (or right click) = open the scene in the HA scene editor.
 * - The most recently activated scene of the group is marked as current.
 * - Or drive an input_select / select whose options are light modes (`select:` + `options:` mapping
 *   option → scene(s) for the colour): tap selects the option, the current option is the select's state.
 * - In a sections view the card fits whatever grid cell it is given (icon/text shrink, then names go).
 *
 * No dependencies (vanilla custom elements). See docs/scene-switcher-card.md.
 */
const VERSION = "1.1.2";

const HOLD_MS = 500;
const WARM_WHITE = [255, 214, 170];
const OFF_GREY = [158, 158, 158];

// ---------- colour helpers ----------

function hsToRgb(h, s) {
  s /= 100;
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

function kelvinToRgb(k) {
  const t = k / 100;
  let r, g, b;
  if (t <= 66) {
    r = 255;
    g = 99.47 * Math.log(t) - 161.12;
    b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  } else {
    r = 329.7 * Math.pow(t - 60, -0.1332);
    g = 288.12 * Math.pow(t - 60, -0.0755);
    b = 255;
  }
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return [c(r), c(g), c(b)];
}

/** Colour a light will have in a scene, or null when the scene stores no colour for it. */
function lightColor(attrs) {
  if (!attrs || attrs.state !== "on") return null;
  if (Array.isArray(attrs.rgb_color)) return attrs.rgb_color.slice(0, 3);
  if (Array.isArray(attrs.rgbw_color)) return attrs.rgbw_color.slice(0, 3);
  if (Array.isArray(attrs.rgbww_color)) return attrs.rgbww_color.slice(0, 3);
  if (Array.isArray(attrs.hs_color)) return hsToRgb(attrs.hs_color[0], attrs.hs_color[1]);
  if (attrs.color_temp_kelvin) return kelvinToRgb(attrs.color_temp_kelvin);
  if (attrs.color_temp) return kelvinToRgb(1e6 / attrs.color_temp);
  return null;
}

function colorDistance(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

/**
 * Palette of a scene from its stored entity states. Coloured lights win; lights that only
 * store brightness (dimmers, monitors) count as warm white only when nothing is coloured.
 * Brighter lights go first; near-duplicates are merged.
 */
function scenePalette(entities) {
  const lights = Object.entries(entities || {}).filter(([id]) => id.startsWith("light."));
  const on = lights.filter(([, a]) => a && a.state === "on");
  if (!on.length) return { colors: [], off: true };
  let colored = on
    .map(([, a]) => ({ c: lightColor(a), bri: a.brightness ?? 255 }))
    .filter((x) => x.c);
  if (!colored.length) colored = on.map(([, a]) => ({ c: WARM_WHITE, bri: a.brightness ?? 255 }));
  colored.sort((x, y) => y.bri - x.bri);
  const out = [];
  for (const { c } of colored) if (!out.some((o) => colorDistance(o, c) < 60)) out.push(c);
  return { colors: out.slice(0, 4), off: false };
}

const rgb = (c, a = 1) => (a === 1 ? `rgb(${c.join(",")})` : `rgba(${c.join(",")},${a})`);

/** Soft blend for the icon disc: a smooth conic sweep that closes on its first colour. */
function shapeGradient(colors, alpha) {
  if (colors.length === 1) return rgb(colors[0], alpha);
  const ring = [...colors, colors[0]].map((c) => rgb(c, alpha));
  return `conic-gradient(from 200deg, ${ring.join(", ")})`;
}

/** Very faint diagonal wash for the tile behind the active scene. */
function tileGradient(colors, alpha) {
  if (colors.length === 1) return rgb(colors[0], alpha);
  return `linear-gradient(135deg, ${colors.map((c) => rgb(c, alpha)).join(", ")})`;
}

// ---------- the card ----------

class SceneSwitcherCard extends HTMLElement {
  static getConfigElement() {
    return document.createElement("scene-switcher-card-editor");
  }

  // empty on purpose: pick an area or scenes in the editor (no hard-coded entities)
  static getStubConfig() {
    return {};
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._palettes = {}; // entity_id -> {colors, off} | {error}
    this._fetchKey = {}; // entity_id -> last state object we fetched for
    this._renderKey = "";
    this._ro = new ResizeObserver(() => this._fit());
  }

  connectedCallback() {
    this._ro.observe(this);
  }

  disconnectedCallback() {
    this._ro.disconnect();
  }

  // set by HA: "grid" inside a sections view, where the card gets a fixed-size cell
  set layout(v) {
    this._gridLayout = v;
    this._fit();
  }

  get layout() {
    return this._gridLayout;
  }

  setConfig(config) {
    this._config = { columns: 3, layout: "vertical", show_name: true, show_add: false, ...config };
    this._renderKey = "";
    if (this._hass) this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  _tileCount() {
    let n = this._items?.length;
    if (n === undefined) {
      if (this._config?.select && this._config.options && !this._hass) n = Object.keys(this._config.options).length;
      else if (this._config?.select && this._hass) n = this._resolveItems().length;
      else if (this._config?.scenes) n = this._config.scenes.length;
      else if (this._hass && this._config?.area) n = this._resolveItems().length;
      else n = 0;
    }
    return Math.max(1, n + (this._config?.show_add ? 1 : 0));
  }

  _tileRows() {
    return Math.ceil(this._tileCount() / Math.max(1, this._config?.columns || 3));
  }

  getCardSize() {
    return this._tileRows() * (this._config?.layout === "horizontal" ? 1 : 2);
  }

  // Natural size on the sections grid: a horizontal tile is exactly one grid row (56 px), a vertical
  // one exactly two; the 8 px gap between tile rows equals the grid's row gap, so they line up.
  // Any other size set in the UI is fine too: _fit() shrinks the tiles into the cell.
  getGridOptions() {
    return {
      columns: 12,
      rows: this._tileRows() * (this._config?.layout === "horizontal" ? 1 : 2),
      min_columns: 2,
      min_rows: 1,
    };
  }

  // --- which scenes ---

  _sceneArea(eid) {
    const h = this._hass;
    const ent = h.entities?.[eid];
    if (ent?.area_id) return ent.area_id;
    if (ent?.device_id && h.devices?.[ent.device_id]?.area_id) return h.devices[ent.device_id].area_id;
    // fall back to the majority area of the scene's own lights
    const votes = {};
    for (const l of h.states[eid]?.attributes?.entity_id || []) {
      const le = h.entities?.[l];
      const a = le?.area_id || (le?.device_id && h.devices?.[le.device_id]?.area_id);
      if (a) votes[a] = (votes[a] || 0) + 1;
    }
    return Object.entries(votes).sort((a, b) => b[1] - a[1])[0]?.[0];
  }

  _resolveItems() {
    const h = this._hass;
    const c = this._config;
    let items;
    if (c.select) {
      // light-mode select: one tile per option, coloured by the scene(s) mapped to it
      const st = h.states[c.select];
      if (!st) return [];
      const map = c.options || {};
      return (st.attributes.options || [])
        .filter((o) => !(c.exclude || []).includes(o))
        .map((o) => {
          let spec = map[o];
          if (typeof spec === "string" || Array.isArray(spec)) spec = { scenes: [].concat(spec) };
          spec = { ...(spec || {}) };
          const scenes = [].concat(spec.scenes ?? spec.scene ?? []).filter((e) => h.states[e]);
          return { option: o, name: spec.name ?? o, icon: spec.icon, color: spec.color, scenes, entity: scenes[0] };
        });
    }
    if (!c.scenes && !c.area) return [];
    if (c.scenes) {
      items = c.scenes.map((s) => (typeof s === "string" ? { entity: s } : { ...s }));
    } else {
      items = Object.keys(h.states)
        .filter((e) => e.startsWith("scene.") && this._sceneArea(e) === c.area)
        .filter((e) => !(c.exclude || []).includes(e))
        .sort((a, b) => {
          // UI scenes carry a creation-time id: keep the order they were made in
          const ia = Number(h.states[a].attributes.id) || 0;
          const ib = Number(h.states[b].attributes.id) || 0;
          return ia - ib || a.localeCompare(b);
        })
        .map((e) => ({ entity: e }));
    }
    return items.filter((i) => h.states[i.entity]).map((i) => ({ ...i, scenes: [i.entity] }));
  }

  _name(item) {
    if (item.name) return item.name;
    const st = this._hass.states[item.entity];
    let name = st.attributes.friendly_name || item.entity;
    // drop the area name (with a preposition before it) when grouped by area:
    // «Living room night light» / «Night light in the living room» / «Ночной свет в кабинете»
    const strip = this._config.strip ?? (this._config.area ? this._hass.areas?.[this._config.area]?.name : null);
    for (const s of [].concat(strip || [])) {
      const re = new RegExp(`(^|\\s)((?:в|во|in(?:\\s+the)?|at(?:\\s+the)?)\\s+)?${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`, "i");
      name = name.replace(re, " ").trim();
    }
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  // --- colours from the scene config ---

  _fetchPalette(eid) {
    const st = this._hass.states[eid];
    const id = st?.attributes?.id;
    // refetch whenever the scene's state object is replaced: on activation and when HA re-creates
    // the scene after an edit in the scene editor. A handful of tiny GETs, no polling.
    const key = `${id}|${st?.last_updated}`;
    if (this._fetchKey[eid] === key) return;
    this._fetchKey[eid] = key;
    if (!id) {
      this._palettes[eid] = { error: "yaml" };
      return;
    }
    this._hass
      .callApi("GET", `config/scene/config/${id}`)
      .then((cfg) => {
        this._palettes[eid] = scenePalette(cfg.entities);
      })
      .catch(() => {
        this._palettes[eid] = { error: "api" };
      })
      .finally(() => {
        this._renderKey = "";
        this._render();
      });
  }

  _update() {
    if (!this._config || !this._hass) return;
    this._items = this._resolveItems();
    for (const i of this._items) if (!i.color) for (const sc of i.scenes) this._fetchPalette(sc);
    this._render();
  }

  /** Colours of a tile: explicit `color:`, else the merged palettes of its scene(s). */
  _itemPalette(item) {
    if (item.color) return { colors: [].concat(item.color[0]?.length ? item.color : [item.color]), off: false };
    const pals = item.scenes.map((sc) => this._palettes[sc]);
    if (!pals.length || pals.some((p) => !p)) return { colors: [], pending: pals.length > 0 };
    const colors = [];
    for (const p of pals) for (const c of p.colors || []) if (!colors.some((o) => colorDistance(o, c) < 60)) colors.push(c);
    return { colors: colors.slice(0, 4), off: pals.every((p) => p.off) };
  }

  // --- rendering ---

  _render() {
    const h = this._hass;
    const items = this._items || [];
    const c0 = this._config;
    const selState = c0.select ? h.states[c0.select]?.state : undefined;
    const states = c0.select ? [selState] : items.map((i) => h.states[i.entity]?.state);
    // current = the select's option, or the most recently activated scene (a scene's state is its
    // last activation time)
    let current = null;
    if (c0.select) current = items.find((i) => i.option === selState) || null;
    else {
      let best = 0;
      items.forEach((i, n) => {
        const t = Date.parse(states[n]);
        if (!isNaN(t) && t > best) {
          best = t;
          current = i;
        }
      });
    }
    const key = JSON.stringify([items, states, this._palettes, this._config, h.themes?.darkMode]);
    if (key === this._renderKey) return;
    this._renderKey = key;

    const c = this._config;
    const root = this.shadowRoot;
    root.innerHTML = `<style>${STYLE}</style>
      <div class="probe"></div>
      <ha-card lang="${h.language || "en"}" style="--cols:${Math.max(1, c.columns)}"><div class="grid"></div></ha-card>`;
    const grid = root.querySelector(".grid");

    if (!c.scenes?.length && !c.area && !c.select) {
      const hint = document.createElement("div");
      hint.className = "hint";
      hint.textContent =
        h.language === "ru"
          ? "Выберите область, сцены или селект режима в настройках карточки"
          : "Pick an area, scenes or a mode select in the card settings";
      grid.appendChild(hint);
      grid.style.setProperty("--cols", 1);
    }

    for (const item of items) {
      const st = item.entity ? h.states[item.entity] : null;
      const pal = this._itemPalette(item);
      const colors = pal.colors?.length ? pal.colors : pal.off ? [OFF_GREY] : [];
      const icon = item.icon || st?.attributes.icon || (pal.off ? "mdi:lightbulb-off-outline" : "mdi:lightbulb");
      const active = item === current;
      const unavailable = (c.select ? selState : st?.state) === "unavailable";
      const label = c.select ? item.option : st.attributes.friendly_name;

      const tile = document.createElement("div");
      tile.className = `tile${active ? " active" : ""}${unavailable ? " unavailable" : ""}${colors.length ? " colored" : ""}`;
      tile.tabIndex = 0;
      tile.setAttribute("role", "button");
      tile.title = item.entity
        ? `${label}\n${h.language === "ru" ? "Удерживайте, чтобы редактировать сцену" : "Hold to edit the scene"}`
        : label;
      if (colors.length) {
        tile.style.setProperty("--shape-bg", shapeGradient(colors, active ? 1 : 0.3));
        tile.style.setProperty("--icon-color", active ? "rgba(0,0,0,0.55)" : rgb(colors[0]));
        tile.style.setProperty("--accent", rgb(colors[0]));
        tile.style.setProperty("--tile-tint", tileGradient(colors, 0.12));
      }
      tile.innerHTML = `
        <div class="shape"><ha-icon></ha-icon></div>
        ${c.show_name ? `<div class="name"></div>` : ""}`;
      tile.querySelector("ha-icon").icon = icon;
      if (c.show_name) tile.querySelector(".name").textContent = this._name(item);
      this._bindActions(tile, item);
      grid.appendChild(tile);
    }

    if (c.show_add && h.user?.is_admin) {
      const add = document.createElement("div");
      add.className = "tile add";
      add.tabIndex = 0;
      add.setAttribute("role", "button");
      add.innerHTML = `<div class="shape"><ha-icon icon="mdi:plus"></ha-icon></div>
        ${c.show_name ? `<div class="name">${h.language === "ru" ? "Новая сцена" : "New scene"}</div>` : ""}`;
      add.addEventListener("click", () => this._navigate("/config/scene/edit/new"));
      grid.appendChild(add);
    }
    this._fit();
  }

  /**
   * Size the tiles to the space the card has. The height is NOT measured: a measured height can be
   * the card's own content height (first paint, stacks), and shrinking to it locks the card small
   * (1.0.1 did that). Instead, in a sections view with an explicit `grid_options.rows`, the cell
   * height is computed from the rows and the grid's row height/gap; otherwise the card keeps its
   * natural size, which is what getGridOptions() asks the grid for. Only the width is measured —
   * it never depends on the content. Shrink order: smaller icon + one line → horizontal → icon only.
   */
  _fit() {
    const card = this.shadowRoot.querySelector("ha-card");
    const grid = card?.querySelector(".grid");
    if (!grid || !this._config) return;
    const n = grid.children.length || 1;
    // from the config, NOT getComputedStyle: on a dashboard's first paint the computed custom property is
    // still empty, which read as 1 column and squeezed 4 scenes into 4 rows (1.0.1–1.0.3)
    const cols = grid.querySelector(".hint") ? 1 : Math.max(1, Math.min(Number(this._config.columns) || 3, n));
    const rows = Math.ceil(n / cols);
    const GAP = 8;
    const W = this.clientWidth;
    let H = Infinity;
    // in a sections view the cell is either the configured rows or what getGridOptions() asked for
    const cfgRows =
      typeof this._config.grid_options?.rows === "number" ? this._config.grid_options.rows : this.getGridOptions().rows;
    if (this._gridLayout === "grid" && cfgRows > 0) {
      // let the browser resolve the grid tokens to px (they may be rem/calc, not px — 1.0.2 parsed
      // "3.5rem" as 3.5 px); the probe's size never depends on the card's content
      const probe = this.shadowRoot.querySelector(".probe");
      const rowH = probe?.offsetHeight || 56;
      const rowGap = probe?.offsetWidth || 8;
      H = cfgRows * rowH + (cfgRows - 1) * rowGap;
    }
    if (!W) return;
    const w = (W - (cols - 1) * GAP) / cols;
    const h = (H - (rows - 1) * GAP) / rows;
    const showName = this._config.show_name !== false;

    let mode = this._config.layout === "horizontal" ? "horizontal" : "vertical";
    let pad, shape, lines, font;
    if (mode === "vertical") {
      if (h >= 108) [pad, shape, lines, font] = [12, 42, 2, 14];
      else if (h >= 84) [pad, shape, lines, font] = [8, 36, 1, 14];
      else mode = "horizontal";
      // narrow vertical tile: smaller text on two lines; too narrow even for that → icon only
      if (mode === "vertical" && w < 100) {
        if (w < 64) mode = "icon";
        else if (h >= 104) [pad, lines, font] = [6, 2, 12];
        else if (h >= 84) [pad, lines, font] = [6, 1, 12];
      }
    }
    if (mode === "horizontal") {
      if (h >= 56) [pad, shape, lines, font] = [10, 36, 2, 14];
      else if (h >= 36) [pad, shape, lines, font] = [6, Math.max(24, h - 12), 1, 13];
      else [pad, shape, lines, font] = [4, Math.max(16, h - 8), 1, 12];
      // not enough width for a name next to the icon
      if (w < shape + pad * 2 + 52) mode = "icon";
    }
    if (!showName) mode = "icon";
    if (mode === "icon") {
      // no names: let the disc use the tile (up to 60 px)
      pad = Math.min(pad ?? 10, 10);
      const room = Math.min(w, h === Infinity ? 80 : h) - pad * 2;
      shape = Math.max(16, Math.min(60, room * 0.75));
    }
    if (font === 14 && lines === 2 && w < 120) font = 13;

    card.dataset.mode = mode;
    card.style.setProperty("--pad", `${pad}px`);
    card.style.setProperty("--shape", `${Math.round(shape)}px`);
    card.style.setProperty("--icon", `${Math.round(shape * 0.52)}px`);
    card.style.setProperty("--font", `${font ?? 14}px`);
    card.style.setProperty("--lh", `${Math.round((font ?? 14) * 1.3)}px`);
    card.style.setProperty("--lines", lines ?? 1);
  }

  _bindActions(el, item) {
    let timer = null;
    let held = false;
    const start = (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      held = false;
      timer = setTimeout(() => {
        held = true;
        this._hold(item);
      }, HOLD_MS);
    };
    const cancel = () => clearTimeout(timer);
    el.addEventListener("pointerdown", start);
    el.addEventListener("pointerup", cancel);
    el.addEventListener("pointerleave", cancel);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      cancel();
      if (!held) this._hold(item);
      held = true;
    });
    el.addEventListener("click", () => {
      if (held) {
        held = false;
        return;
      }
      this._tap(item, el);
    });
    el.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        this._tap(item, el);
      }
    });
  }

  _tap(item, el) {
    el.classList.remove("pressed");
    void el.offsetWidth;
    el.classList.add("pressed");
    const sel = this._config.select;
    if (sel) this._hass.callService(sel.split(".")[0], "select_option", { entity_id: sel, option: item.option });
    else this._hass.callService("scene", "turn_on", { entity_id: item.entity });
    if (navigator.vibrate) navigator.vibrate(30);
  }

  _hold(item) {
    if (navigator.vibrate) navigator.vibrate(50);
    const action = item.hold_action || this._config.hold_action || "edit";
    const fallback = item.entity || this._config.select;
    if (action === "more-info") return this._moreInfo(fallback);
    // select mode: the first scene mapped to the option
    const id = item.entity && this._hass.states[item.entity]?.attributes?.id;
    if (!id || !this._hass.user?.is_admin) return this._moreInfo(fallback);
    this._navigate(`/config/scene/edit/${id}`);
  }

  _moreInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  _navigate(path) {
    history.pushState(null, "", path);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }
}

const STYLE = `
  :host { display: block; height: 100%; position: relative; }
  .probe {
    position: absolute; top: 0; left: 0; visibility: hidden; pointer-events: none;
    height: var(--row-height, 56px); width: var(--row-gap, 8px);
  }
  ha-card {
    height: 100%; box-sizing: border-box;
    background: none; border: none; box-shadow: none; padding: 0;
  }
  .grid {
    height: 100%; box-sizing: border-box;
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-auto-rows: minmax(0, 1fr);
    gap: 8px;
  }
  .tile {
    position: relative; overflow: hidden; min-width: 0; min-height: 0; box-sizing: border-box;
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 6px; padding: var(--pad, 12px);
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border-radius: var(--ha-card-border-radius, 12px);
    border: var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, #e0e0e0));
    box-shadow: var(--ha-card-box-shadow, none);
    cursor: pointer; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent;
    transition: transform 120ms ease, border-color 200ms ease;
  }
  [data-mode="horizontal"] .tile { flex-direction: row; justify-content: flex-start; gap: 10px; }
  [data-mode="icon"] .tile { gap: 0; }
  [data-mode="icon"] .name { display: none; }
  .tile::before {
    content: ""; position: absolute; inset: 0; background: var(--tile-tint, none);
    opacity: 0; transition: opacity 200ms ease; pointer-events: none;
  }
  .tile.active { border-color: var(--accent, var(--primary-color)); }
  /* no colours (non-admin users can't read scene configs): mark the current tile with the theme colour */
  .tile.active:not(.colored) { --tile-tint: rgba(var(--rgb-primary-color, 3,169,244), 0.12); }
  .tile.active:not(.colored) .shape { background: var(--primary-color); }
  .tile.active:not(.colored) ha-icon { color: var(--text-primary-color, #fff); }
  .tile.active::before { opacity: 1; }
  .tile:hover::before { opacity: 0.6; }
  .tile.active:hover::before { opacity: 1; }
  .tile:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
  .tile.pressed { animation: press 220ms ease; }
  @keyframes press { 40% { transform: scale(0.95); } }
  .tile.unavailable { opacity: 0.5; }
  .shape {
    position: relative; flex: none;
    width: var(--shape, 42px); height: var(--shape, 42px);
    border-radius: var(--mush-icon-border-radius, 50%);
    display: flex; align-items: center; justify-content: center;
    background: var(--shape-bg, rgba(var(--rgb-disabled, 189,189,189), 0.2));
    transition: background 200ms ease;
  }
  .shape ha-icon {
    --mdc-icon-size: var(--icon, 22px);
    color: var(--icon-color, var(--disabled-text-color, #bdbdbd));
    display: flex;
  }
  .name {
    position: relative; min-width: 0; max-width: 100%;
    font-size: var(--font, 14px);
    font-weight: var(--mush-card-primary-font-weight, bold);
    line-height: var(--lh, 18px);
    color: var(--primary-text-color);
    text-align: center;
    overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: var(--lines, 2);
    overflow-wrap: break-word; hyphens: auto;
  }
  [data-mode="horizontal"] .name { text-align: left; }
  .add .shape { background: rgba(var(--rgb-primary-color, 3,169,244), 0.15); }
  .add ha-icon { color: var(--primary-color); }
  .add .name { color: var(--secondary-text-color); font-weight: normal; }
  .hint {
    padding: 12px; border-radius: var(--ha-card-border-radius, 12px);
    border: 1px dashed var(--divider-color, #e0e0e0);
    color: var(--secondary-text-color); font-size: 14px; text-align: center;
    display: flex; align-items: center; justify-content: center;
  }
`;

// ---------- visual editor ----------

class SceneSwitcherCardEditor extends HTMLElement {
  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (this._form) this._form.hass = hass;
    else this._render();
  }

  _render() {
    if (!this._hass || !this._config) return;
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.computeLabel = (s) =>
        ({
          area: "Area (all its scenes)",
          select: "Or a light-mode select (option → scene mapping: YAML `options:`)",
          scenes: "Scenes (overrides area)",
          columns: "Columns",
          layout: "Layout",
          show_name: "Show names",
          show_add: "Show «new scene» button",
        })[s.name] || s.name;
      this._form.addEventListener("value-changed", (ev) => {
        const v = { ...ev.detail.value };
        // keep per-scene overrides written in YAML for scenes that stay selected
        if (Array.isArray(v.scenes)) {
          const old = Object.fromEntries(
            (this._config.scenes || []).filter((s) => typeof s === "object").map((s) => [s.entity, s]),
          );
          v.scenes = v.scenes.map((e) => old[e] || e);
          if (!v.scenes.length) delete v.scenes;
        }
        if (!v.area) delete v.area;
        if (!v.select) delete v.select;
        this._config = v;
        this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: v }, bubbles: true, composed: true }));
      });
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.schema = [
      { name: "area", selector: { area: {} } },
      { name: "scenes", selector: { entity: { multiple: true, filter: { domain: "scene" } } } },
      { name: "select", selector: { entity: { filter: [{ domain: "input_select" }, { domain: "select" }] } } },
      {
        type: "grid",
        name: "",
        schema: [
          { name: "columns", selector: { number: { min: 1, max: 8, mode: "box" } } },
          {
            name: "layout",
            selector: { select: { mode: "dropdown", options: ["vertical", "horizontal"] } },
          },
        ],
      },
      {
        type: "grid",
        name: "",
        schema: [
          { name: "show_name", selector: { boolean: {} } },
          { name: "show_add", selector: { boolean: {} } },
        ],
      },
    ];
    this._form.data = {
      columns: 3,
      layout: "vertical",
      show_name: true,
      show_add: false,
      ...this._config,
      scenes: (this._config.scenes || []).map((s) => (typeof s === "string" ? s : s.entity)),
    };
  }
}

customElements.define("scene-switcher-card", SceneSwitcherCard);
customElements.define("scene-switcher-card-editor", SceneSwitcherCardEditor);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "scene-switcher-card",
  name: "Scene switcher",
  description: "Scene buttons coloured by the scene's lights; hold to edit the scene.",
  preview: true,
});

console.info(`%c SCENE-SWITCHER-CARD %c ${VERSION} `, "background:#7e57c2;color:#fff", "background:#ddd;color:#333");
