export const TABBY_SPACE_STYLE_ID = 'tabby-space-plugin-styles'

export const TABBY_SPACE_CSS = `
/* SpaceX-inspired Flight Console Tokens (opaque 3-step surfaces, hairline structure, zero blur/glow) */
:root {
  --ts-color-scheme: dark;
  --ts-bg-deep: #070B0E;
  --ts-bg-canvas: #0B1014;
  --ts-bg-surface: #10161B;
  --ts-bg-elevated: #151C23;
  --ts-rule: #2C3741;
  --ts-rule-subtle: #1C252D;
  --ts-input-border: #6B7B89;
  --ts-focus: #8AC7F5;
  --ts-ink-primary: #E7EDF3;
  --ts-ink-secondary: #9AA8B5;
  --ts-ink-muted: #6C7B88;
  --ts-state-run: #75CDF2;
  --ts-state-wait: #F4BA59;
  --ts-state-ok: #76C9A1;
  --ts-state-err: #FF827B;
  --ts-btn-primary-bg: #162736;
  --ts-btn-primary-hover: #1D354A;
  --ts-btn-primary-ink: #E7EDF3;
  --ts-btn-warn-bg: #2A2112;
  --ts-btn-warn-hover: #362A16;
  --ts-btn-danger-bg: #2A1617;
  --ts-btn-danger-hover: #381C1E;
  --ts-delegated-bg: #1A160E;
  --ts-trigger-hover-bg: rgba(231, 237, 243, 0.08);
  --ts-backdrop: rgba(7, 11, 14, 0.76);
  --ts-term-bg: #070B0E;
  --ts-term-fg: #B4C1CD;
  --ts-font-sans: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Pretendard', 'Inter', 'Segoe UI', system-ui, sans-serif;
  --ts-font-mono: 'JetBrains Mono', 'SF Mono', Menlo, Monaco, ui-monospace, Consolas, monospace;
}

/* Host Viewport Anchor (.content holding start-page & tab-body) */
.ts-host-viewport {
  position: relative !important;
}

.ts-host-viewport.ts-home-visible > start-page {
  visibility: hidden !important;
  pointer-events: none !important;
}

/* Docked 32px Agent Status Strip pushes active terminal & empty home down so no terminal line is covered */
.ts-host-viewport.ts-agent-bar-visible > tab-body.content-tab-active,
.ts-host-viewport.ts-agent-bar-visible > .ts-empty-space {
  top: 32px !important;
  height: calc(100% - 32px) !important;
}

.ts-host-viewport.ts-rail-left > tab-body.content-tab-active {
  left: 54px !important;
  width: calc(100% - 54px) !important;
}

.ts-host-viewport.ts-rail-right > tab-body.content-tab-active {
  right: 54px !important;
  width: calc(100% - 54px) !important;
}

.ts-host-viewport.ts-rail-left > .ts-empty-space,
.ts-host-viewport.ts-rail-left > .ts-agent-bar {
  left: 54px;
}

.ts-host-viewport.ts-rail-right > .ts-empty-space,
.ts-host-viewport.ts-rail-right > .ts-agent-bar {
  right: 54px;
}

.ts-host-viewport.ts-rail-right > .ts-approval-stack {
  right: 66px;
}

/* Hide tab headers that belong to inactive spaces */
tab-header.tabby-space-hidden {
  display: none !important;
}

/* Measure background agent terminals invisibly so xterm resize$ starts PTY/SSH */
tab-body.ts-bg-bootstrapping:not(.content-tab-active) {
  display: flex !important;
  position: absolute !important;
  inset: 0 !important;
  visibility: hidden !important;
  pointer-events: none !important;
  z-index: -1 !important;
}

.ts-svg {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  line-height: 0;
}

.ts-mono {
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
}

.ts-ascii-tag {
  font-family: var(--ts-font-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

/* Top-Right Toolbar 2x2 Spaces Grid Button */
.ts-top-anchor {
  display: flex;
  align-items: center;
  -webkit-app-region: no-drag;
}

.ts-top-trigger {
  position: relative;
  display: inline-flex !important;
  align-items: center;
  justify-content: center;
  padding: 0 11px !important;
  color: var(--ts-ink-secondary) !important;
  transition: color 120ms ease, background-color 120ms ease;
}

.ts-top-trigger:hover,
.ts-top-trigger.is-open {
  color: var(--ts-ink-primary) !important;
  background-color: var(--ts-trigger-hover-bg) !important;
}

.ts-top-trigger.is-busy {
  color: var(--ts-state-run) !important;
}

.ts-top-trigger.is-delegated {
  color: var(--ts-state-wait) !important;
}

.ts-top-icon {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 17px;
  height: 17px;
}

/* Override Tabby's global .btn-tab-bar svg { fill: white; } */
.ts-top-trigger svg,
.ts-top-icon svg,
[data-ts-space-trigger="1"] svg {
  fill: none !important;
  fill-opacity: 0 !important;
  stroke: currentColor !important;
  width: 15.5px !important;
  height: 15.5px !important;
}

.ts-top-dot {
  position: absolute;
  top: -2px;
  right: -3px;
  width: 6px;
  height: 6px;
  border-radius: 1px;
  background-color: var(--ts-accent, var(--ts-state-run));
  border: 1px solid var(--ts-bg-canvas);
}

.ts-top-dot.is-busy {
  background-color: var(--ts-state-run);
}

.ts-top-dot.is-delegated {
  background-color: var(--ts-state-wait);
}

/* ==========================================================================
   Shared Precision Controls (radius 2px, 1px hairline borders, crisp focus)
   ========================================================================== */
.ts-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 2px;
  border: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  white-space: nowrap;
  box-sizing: border-box;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.ts-btn:hover {
  background-color: var(--ts-bg-elevated);
  border-color: var(--ts-input-border);
}

.ts-btn-ghost {
  background-color: transparent;
  border-color: transparent;
  color: var(--ts-ink-secondary);
}

.ts-btn-ghost:hover {
  background-color: var(--ts-bg-elevated);
  border-color: var(--ts-rule);
  color: var(--ts-ink-primary);
}

.ts-btn-primary {
  background-color: var(--ts-btn-primary-bg);
  border-color: var(--ts-state-run);
  color: var(--ts-btn-primary-ink);
}

.ts-btn-primary:hover {
  background-color: var(--ts-btn-primary-hover);
  border-color: var(--ts-focus);
}

.ts-btn-warn {
  background-color: var(--ts-btn-warn-bg);
  border-color: var(--ts-state-wait);
  color: var(--ts-state-wait);
}

.ts-btn-warn:hover {
  background-color: var(--ts-btn-warn-hover);
}

.ts-btn-danger {
  background-color: var(--ts-btn-danger-bg);
  border-color: var(--ts-state-err);
  color: var(--ts-state-err);
}

.ts-btn-danger:hover {
  background-color: var(--ts-btn-danger-hover);
}

.ts-btn:focus-visible,
.ts-home-row:focus-visible,
.ts-home-filter:focus-visible,
.ts-home-menu-item:focus-visible,
.ts-home-agent-link:focus-visible,
.ts-ov-tile-open:focus-visible,
.ts-ov-act-btn:focus-visible,
.ts-ov-add-tile:focus-visible,
.ts-ov-menu-item:focus-visible,
.ts-swatch:focus-visible,
.ts-space-btn:focus-visible,
.ts-input:focus-visible {
  outline: 2px solid var(--ts-focus);
  outline-offset: -1px;
}

/* ==========================================================================
   Screen 1: Main Start Page / Single-Row Profile Console (.ts-empty-space)
   ========================================================================== */
.ts-empty-space {
  position: absolute;
  inset: 0;
  z-index: 45;
  display: flex;
  flex-direction: column;
  background-color: var(--ts-bg-canvas);
  color: var(--ts-ink-primary);
  color-scheme: var(--ts-color-scheme, dark);
  font-family: var(--ts-font-sans);
  box-sizing: border-box;
  overflow: hidden;
  -webkit-font-smoothing: antialiased;
}

.ts-home-shell {
  width: 100%;
  max-width: 1160px;
  height: 100%;
  margin: 0 auto;
  padding: 0 24px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

/* Top Bar: Space Identity + Edit | MCP Status + Spaces Switcher */
.ts-home-header {
  flex: 0 0 auto;
  min-height: 46px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  flex-wrap: wrap;
  padding: 6px 0;
  border-bottom: 1px solid var(--ts-rule);
}

.ts-home-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 180px;
  min-width: 0;
}

.ts-accent-bar {
  width: 3px;
  height: 16px;
  flex: 0 0 3px;
  background-color: var(--ts-accent, var(--ts-state-run));
}

.ts-home-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.2;
  color: var(--ts-ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-home-space-kind {
  color: var(--ts-ink-secondary);
  font-size: 11px;
  font-family: var(--ts-font-mono);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.ts-home-telemetry {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 0 0 auto;
}

.ts-mcp-status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-status-sq {
  width: 7px;
  height: 7px;
  flex: 0 0 7px;
  background-color: var(--ts-ink-muted);
}

.ts-mcp-status.is-live {
  color: var(--ts-state-ok);
}

.ts-mcp-status.is-live .ts-status-sq {
  background-color: var(--ts-state-ok);
}

.ts-mcp-status.is-err {
  color: var(--ts-state-err);
}

.ts-mcp-status.is-err .ts-status-sq {
  background-color: var(--ts-state-err);
}

/* Optional Active Agent Notice or Other Agent Spaces Strip */
.ts-home-agent-strip {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 7px 0;
  border-bottom: 1px solid var(--ts-rule);
  font-size: 12px;
  color: var(--ts-ink-secondary);
}

.ts-home-agent-strip.is-delegated {
  color: var(--ts-state-wait);
  border-bottom-color: var(--ts-state-wait);
}

.ts-home-agent-links {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.ts-home-agent-link {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 24px;
  padding: 0 8px;
  border-radius: 2px;
  border: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.ts-home-agent-link:hover {
  background-color: var(--ts-bg-elevated);
  border-color: var(--ts-input-border);
}

.ts-home-agent-bar {
  width: 3px;
  height: 12px;
  background-color: var(--ts-accent, var(--ts-state-run));
}

.ts-home-agent-state {
  font-family: var(--ts-font-mono);
  font-size: 11px;
  color: var(--ts-ink-secondary);
}

.ts-home-agent-state.is-busy { color: var(--ts-state-run); }
.ts-home-agent-state.is-delegated { color: var(--ts-state-wait); }

/* Search + Filter + Primary Action Toolbar */
.ts-home-toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 0;
  border-bottom: 1px solid var(--ts-rule);
}

.ts-home-search-box {
  flex: 1 1 220px;
  min-width: 180px;
  height: 30px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px 0 10px;
  border-radius: 2px;
  border: 1px solid var(--ts-input-border);
  background-color: var(--ts-bg-surface);
  box-sizing: border-box;
  transition: border-color 120ms ease, background-color 120ms ease;
}

.ts-home-search-box:focus-within {
  border-color: var(--ts-focus);
  background-color: var(--ts-bg-elevated);
}

.ts-home-search-icon {
  color: var(--ts-ink-muted);
}

.ts-home-search {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 13px;
  outline: none;
}

.ts-home-search::placeholder {
  color: var(--ts-ink-muted);
}

.ts-home-count {
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--ts-ink-muted);
  white-space: nowrap;
}

.ts-home-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 20px;
  padding: 0 6px;
  border: none;
  border-radius: 2px;
  background: transparent;
  color: var(--ts-ink-secondary);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  flex: 0 0 auto;
  cursor: pointer;
}

.ts-home-search-clear:hover {
  background-color: var(--ts-bg-canvas);
  color: var(--ts-ink-primary);
}

.ts-home-filters {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--ts-rule);
  border-radius: 2px;
  background-color: var(--ts-bg-surface);
  flex: 0 0 auto;
}

.ts-home-filters:empty {
  display: none;
}

.ts-home-filter {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-right: 1px solid var(--ts-rule);
  background: transparent;
  color: var(--ts-ink-secondary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  flex: 0 0 auto;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.ts-home-filter:last-child {
  border-right: none;
}

.ts-home-filter:hover {
  color: var(--ts-ink-primary);
  background-color: var(--ts-bg-elevated);
}

.ts-home-filter.is-active {
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
  box-shadow: inset 0 -2px 0 var(--ts-state-run);
}

.ts-home-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}

.ts-menu-wrap {
  position: relative;
}

.ts-menu-pop {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  width: max-content;
  min-width: 210px;
  max-width: min(380px, calc(100vw - 24px));
  z-index: 90;
  display: flex;
  flex-direction: column;
  background-color: var(--ts-bg-surface);
  border: 1px solid var(--ts-rule);
  border-radius: 2px;
  padding: 4px 0;
}

.ts-home-menu-item,
.ts-ov-menu-item {
  width: 100%;
  min-height: 30px;
  padding: 0 12px;
  border: none;
  background: transparent;
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  line-height: 1.2;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.ts-home-menu-item:hover,
.ts-ov-menu-item:hover {
  background-color: var(--ts-bg-elevated);
}

.ts-menu-val {
  font-family: var(--ts-font-mono);
  font-size: 11px;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
}

/* Dense 32px Single-Row Profile Table */
.ts-home-table-wrap {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.ts-home-table-head {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: minmax(180px, 1.35fr) 68px minmax(200px, 1.5fr) minmax(100px, 0.85fr);
  align-items: center;
  gap: 12px;
  height: 28px;
  padding: 0 12px;
  border-bottom: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-canvas);
  color: var(--ts-ink-muted);
  font-size: 11px;
  font-weight: 600;
}

.ts-home-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-bottom: 16px;
}

.ts-home-row {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(180px, 1.35fr) 68px minmax(200px, 1.5fr) minmax(100px, 0.85fr);
  align-items: center;
  gap: 12px;
  min-height: 32px;
  padding: 0 12px;
  border: none;
  border-bottom: 1px solid var(--ts-rule-subtle);
  border-left: 2px solid transparent;
  border-radius: 0;
  background-color: transparent;
  color: var(--ts-ink-primary);
  text-align: left;
  font-family: var(--ts-font-sans);
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color 100ms ease, border-color 100ms ease;
}

.ts-home-row:hover {
  background-color: var(--ts-bg-surface);
}

.ts-home-row.is-focused {
  background-color: var(--ts-bg-elevated);
  border-left-color: var(--ts-focus);
}

.ts-row-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--ts-ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-row-type {
  font-family: var(--ts-font-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--ts-ink-secondary);
}

.ts-row-type.is-ssh {
  color: var(--ts-state-run);
}

.ts-row-target {
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-home-row.is-focused .ts-row-target {
  color: var(--ts-ink-primary);
}

.ts-row-group {
  font-size: 12px;
  color: var(--ts-ink-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-home-state-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 12px;
  border-bottom: 1px solid var(--ts-rule-subtle);
  color: var(--ts-ink-secondary);
  font-size: 13px;
}

.ts-home-state-row.is-err {
  color: var(--ts-state-err);
}

/* ==========================================================================
   Screen 2: Multi-Space Mission Control Tile Wall (.ts-overview)
   ========================================================================== */
.ts-overview {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  flex-direction: column;
  background-color: var(--ts-bg-canvas);
  color: var(--ts-ink-primary);
  color-scheme: var(--ts-color-scheme, dark);
  user-select: none;
  font-family: var(--ts-font-sans);
  -webkit-font-smoothing: antialiased;
}

.ts-ov-header {
  flex: 0 0 44px;
  height: 44px;
  padding: 0 16px;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  border-bottom: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  -webkit-app-region: drag;
}

.ts-platform-macos .ts-ov-header {
  padding-left: 84px;
}

.ts-ov-header-left,
.ts-ov-header-center,
.ts-ov-header-right {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  -webkit-app-region: no-drag;
}

.ts-ov-header-center { justify-content: center; }
.ts-ov-header-right { justify-content: flex-end; }

.ts-ov-count {
  font-size: 13px;
  font-weight: 600;
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--ts-ink-primary);
  white-space: nowrap;
}

.ts-ov-body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 20px 24px 36px;
}

.ts-ov-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: 12px;
  max-width: 1280px;
  margin: 0 auto;
}

/* Individual Space Tile (0px radius, 1px hairline, no fake traffic lights or fade) */
.ts-ov-tile {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-radius: 0;
  border: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  box-sizing: border-box;
  transition: border-color 120ms ease, background-color 120ms ease;
}

.ts-ov-tile:hover {
  border-color: var(--ts-input-border);
}

.ts-ov-tile.is-active {
  border-color: var(--ts-focus);
}

.ts-ov-tile.is-busy {
  border-color: var(--ts-state-run);
}

.ts-ov-tile.is-delegated {
  border-color: var(--ts-state-wait);
  box-shadow: inset 0 0 0 1px var(--ts-state-wait);
}

.ts-ov-tile-head {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  min-height: 30px;
  border-bottom: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-surface);
}

.ts-ov-tile-open {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}

.ts-ov-tile-title-btn {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  border: none;
  background: transparent;
  color: var(--ts-ink-primary);
  text-align: left;
  cursor: pointer;
  font-family: inherit;
}

.ts-ov-tile-name {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-ov-current-tag {
  font-family: var(--ts-font-mono);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.2;
  color: var(--ts-focus);
  border: 1px solid var(--ts-focus);
  padding: 1px 4px;
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-ov-tile-actions {
  display: flex;
  align-items: stretch;
  flex: 0 0 auto;
  border-left: 1px solid var(--ts-rule-subtle);
}

.ts-ov-act-btn {
  min-width: 28px;
  padding: 0 7px;
  border: none;
  border-right: 1px solid var(--ts-rule-subtle);
  background: transparent;
  color: var(--ts-ink-secondary);
  font-family: var(--ts-font-sans);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.ts-ov-act-btn:last-child {
  border-right: none;
}

.ts-ov-act-btn:hover {
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
}

.ts-ov-act-btn.is-close:hover {
  background-color: var(--ts-btn-danger-bg);
  color: var(--ts-state-err);
}

/* 16:10 Real Terminal Preview Body (latest lines anchored clearly, no fade) */
.ts-ov-screen {
  aspect-ratio: 16 / 10;
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  background-color: var(--ts-term-bg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.ts-ov-code {
  display: flex;
  flex-direction: column;
  font-family: var(--ts-font-mono);
  font-size: 10.5px;
  line-height: 1.42;
  color: var(--ts-term-fg);
  overflow: hidden;
}

.ts-ov-line {
  white-space: pre;
  overflow: hidden;
  text-overflow: clip;
}

.ts-ov-line.is-prompt { color: var(--ts-ink-primary); }
.ts-ov-line.is-err { color: var(--ts-state-err); }
.ts-ov-line.is-ok { color: var(--ts-state-ok); }

.ts-ov-empty {
  margin: auto 0;
  text-align: center;
  font-family: var(--ts-font-sans);
  font-size: 12px;
  color: var(--ts-ink-muted);
}

.ts-ov-tile-foot {
  min-height: 26px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-top: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-surface);
  font-size: 11px;
}

.ts-ov-foot-tab {
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.ts-ov-foot-meta {
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  color: var(--ts-ink-muted);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-ov-foot-meta.is-busy { color: var(--ts-state-run); }
.ts-ov-foot-meta.is-delegated { color: var(--ts-state-wait); }
.ts-ov-foot-meta.is-user { color: var(--ts-ink-primary); }

/* Final "+" Add Space Tile */
.ts-ov-add-tile {
  min-height: 180px;
  border-radius: 0;
  border: 1px dashed var(--ts-rule);
  background-color: transparent;
  color: var(--ts-ink-secondary);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  font-family: var(--ts-font-sans);
  font-size: 12px;
  font-weight: 500;
  transition: border-color 120ms ease, background-color 120ms ease, color 120ms ease;
}

.ts-ov-add-tile:hover {
  border-style: solid;
  border-color: var(--ts-input-border);
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-primary);
}

/* ==========================================================================
   Screen 3: Agent 32px Docked Status Strip + Docked Approval Panel
   ========================================================================== */
.ts-agent-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 32px;
  z-index: 55;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px;
  box-sizing: border-box;
  background-color: var(--ts-bg-surface);
  border-bottom: 1px solid var(--ts-rule);
  color: var(--ts-ink-primary);
  color-scheme: var(--ts-color-scheme, dark);
  font-family: var(--ts-font-sans);
  font-size: 12px;
}

.ts-agent-bar.is-busy {
  border-bottom: 2px solid var(--ts-state-run);
}

.ts-agent-bar.is-delegated {
  border-bottom: 3px double var(--ts-state-wait);
  background-color: var(--ts-delegated-bg);
}

.ts-agent-bar.is-user {
  border-bottom: 2px solid var(--ts-ink-primary);
}

.ts-agent-bar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
}

.ts-agent-bar-name {
  font-weight: 600;
  color: var(--ts-ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 180px;
}

.ts-agent-bar-state {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-agent-bar.is-busy .ts-agent-bar-state { color: var(--ts-state-run); }
.ts-agent-bar.is-delegated .ts-agent-bar-state { color: var(--ts-state-wait); }
.ts-agent-bar.is-user .ts-agent-bar-state { color: var(--ts-ink-primary); }

.ts-agent-bar-center {
  flex: 1 1 0;
  min-width: 0;
  font-family: var(--ts-font-mono);
  font-size: 11.5px;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-agent-bar.is-delegated .ts-agent-bar-center {
  font-family: var(--ts-font-sans);
  color: var(--ts-state-wait);
}

.ts-agent-bar-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}

.ts-agent-bar .ts-btn {
  height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
}

/* Docked Approval Panel (incremental timer updates, separated policy scope) */
.ts-approval-stack {
  position: absolute;
  top: 10px;
  right: 12px;
  z-index: 70;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(460px, calc(100% - 24px));
  color-scheme: var(--ts-color-scheme, dark);
}

.ts-host-viewport.ts-agent-bar-visible > .ts-approval-stack {
  top: 40px;
}

.ts-approval-other-banner {
  padding: 6px 10px;
  background-color: var(--ts-delegated-bg);
  border: 1px solid var(--ts-state-wait);
  border-left: 3px solid var(--ts-state-wait);
  color: var(--ts-state-wait);
  font-family: var(--ts-font-sans);
  font-size: 11.5px;
  font-weight: 500;
}

.ts-approval-card {
  border-radius: 0;
  background-color: var(--ts-bg-surface);
  border: 1px solid var(--ts-state-wait);
  border-left: 3px solid var(--ts-state-wait);
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  display: flex;
  flex-direction: column;
}

.ts-approval-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--ts-rule-subtle);
  font-size: 12px;
}

.ts-approval-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  flex-wrap: wrap;
  font-weight: 600;
  color: var(--ts-state-wait);
}

.ts-approval-tool {
  font-family: var(--ts-font-mono);
  font-size: 11px;
  color: var(--ts-ink-primary);
  background-color: var(--ts-bg-elevated);
  border: 1px solid var(--ts-rule);
  padding: 1px 6px;
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-approval-timer {
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 600;
  color: var(--ts-ink-primary);
  flex: 0 0 auto;
}

.ts-approval-timer.is-urgent {
  color: var(--ts-state-err);
}

.ts-approval-detail {
  margin: 0;
  padding: 9px 12px;
  background-color: var(--ts-bg-deep);
  border-bottom: 1px solid var(--ts-rule-subtle);
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-mono);
  font-size: 11.5px;
  line-height: 1.48;
  max-height: 112px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
}

.ts-approval-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
}

.ts-approval-decision-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ts-approval-policy-group {
  display: flex;
  align-items: center;
  padding-left: 8px;
  border-left: 1px solid var(--ts-rule);
}

.ts-approval-progress {
  height: 2px;
  background-color: var(--ts-bg-deep);
}

.ts-approval-progress-fill {
  height: 100%;
  background-color: var(--ts-state-wait);
  transition: width 140ms linear;
}

.ts-approval-progress-fill.is-urgent {
  background-color: var(--ts-state-err);
}

/* ==========================================================================
   Screen 4: Compact Space Modal (360px, radius 4px, square color radios)
   ========================================================================== */
.ts-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1250;
  background-color: var(--ts-backdrop);
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--ts-font-sans);
}

.ts-modal {
  width: 360px;
  max-width: calc(100vw - 24px);
  border-radius: 4px;
  background-color: var(--ts-bg-surface);
  border: 1px solid var(--ts-rule);
  color: var(--ts-ink-primary);
  color-scheme: var(--ts-color-scheme, dark);
  display: flex;
  flex-direction: column;
}

.ts-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ts-rule);
}

.ts-modal-preview-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ts-modal-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-modal-subtitle {
  font-size: 11px;
  color: var(--ts-ink-muted);
  flex: 0 0 auto;
}

.ts-modal-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ts-modal-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ts-modal-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ts-ink-secondary);
}

.ts-input {
  width: 100%;
  height: 32px;
  box-sizing: border-box;
  border-radius: 2px;
  border: 1px solid var(--ts-input-border);
  background-color: var(--ts-bg-canvas);
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 13px;
  padding: 0 10px;
  outline: none;
  transition: border-color 120ms ease;
}

.ts-input:focus {
  border-color: var(--ts-focus);
}

.ts-swatches {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 6px;
}

.ts-swatch {
  height: 26px;
  border-radius: 2px;
  border: 1px solid transparent;
  cursor: pointer;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ts-bg-canvas);
  transition: border-color 120ms ease;
}

.ts-swatch.is-selected {
  border-color: var(--ts-ink-primary);
  box-shadow: inset 0 0 0 1px var(--ts-bg-surface);
}

.ts-modal-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 16px;
  border-top: 1px solid var(--ts-rule);
}

.ts-modal-footer-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

/* ==========================================================================
   Optional Side Space Switcher Rail (54px, 0px radius, active side bar)
   ========================================================================== */
.ts-rail {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 54px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding: 6px 0 8px;
  gap: 4px;
  background-color: var(--ts-bg-canvas);
  border-right: 1px solid var(--ts-rule);
  color-scheme: var(--ts-color-scheme, dark);
  box-sizing: border-box;
  z-index: 60;
  user-select: none;
  -webkit-app-region: no-drag;
}

.ts-host-viewport.ts-rail-right > .ts-rail {
  left: auto;
  right: 0;
  border-right: none;
  border-left: 1px solid var(--ts-rule);
}

.ts-rail-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ts-rail-divider {
  height: 1px;
  margin: 4px 8px;
  background-color: var(--ts-rule);
}

.ts-rail-spacer {
  flex: 1 1 auto;
}

.ts-space-btn {
  position: relative;
  height: 36px;
  width: 100%;
  border-radius: 0;
  border: none;
  border-left: 3px solid transparent;
  background: transparent;
  color: var(--ts-ink-secondary);
  font-family: var(--ts-font-mono);
  font-size: 11px;
  font-weight: 600;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  cursor: pointer;
  padding: 0;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.ts-host-viewport.ts-rail-right .ts-space-btn {
  border-left: none;
  border-right: 3px solid transparent;
}

.ts-space-btn:hover {
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-primary);
}

.ts-space-btn.is-active {
  background-color: var(--ts-bg-elevated);
  border-left-color: var(--ts-accent, var(--ts-state-run));
  color: var(--ts-ink-primary);
}

.ts-host-viewport.ts-rail-right .ts-space-btn.is-active {
  border-right-color: var(--ts-accent, var(--ts-state-run));
}

.ts-space-btn.is-delegated {
  color: var(--ts-state-wait);
}

.ts-space-btn.is-agent-busy {
  color: var(--ts-state-run);
}

.ts-space-count {
  font-size: 9.5px;
  font-weight: 500;
  color: var(--ts-ink-muted);
  font-variant-numeric: tabular-nums;
}

.ts-add-btn {
  height: 30px;
  margin: 4px 8px 0;
  border-radius: 2px;
  border: 1px dashed var(--ts-rule);
  background: transparent;
  color: var(--ts-ink-secondary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.ts-add-btn:hover {
  border-style: solid;
  border-color: var(--ts-input-border);
  color: var(--ts-ink-primary);
}

.ts-mcp-indicator {
  margin: 0 6px;
  height: 22px;
  border-top: 1px solid var(--ts-rule);
  padding-top: 6px;
  color: var(--ts-ink-muted);
  font-family: var(--ts-font-mono);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.06em;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.ts-mcp-indicator .ts-led {
  width: 6px;
  height: 6px;
  background-color: var(--ts-ink-muted);
}

.ts-mcp-indicator.is-running .ts-led { background-color: var(--ts-state-ok); }
.ts-mcp-indicator.is-error .ts-led { background-color: var(--ts-state-err); }

/* ==========================================================================
   Responsive & Reduced Motion
   ========================================================================== */
@media (max-width: 720px) {
  .ts-home-shell {
    padding: 0 14px;
  }
  .ts-home-toolbar {
    flex-wrap: wrap;
  }
  .ts-home-table-head {
    display: none;
  }
  .ts-home-row {
    grid-template-columns: 1fr;
    gap: 2px;
    padding: 7px 10px;
    min-height: 44px;
  }
  .ts-row-type,
  .ts-row-group {
    display: none;
  }
  .ts-ov-header {
    padding: 0 12px;
  }
  .ts-ov-body {
    padding: 14px;
  }
  .ts-agent-bar-center {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  * {
    transition-duration: 0ms !important;
  }
}
`
