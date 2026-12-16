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
  --ts-aurora-1: #38BDF8;
  --ts-aurora-2: #34D399;
  --ts-aurora-3: #C084FC;
  --ts-aurora-4: #60A5FA;
  --ts-aurora-wait-1: #F4BA59;
  --ts-aurora-wait-2: #FB923C;
  --ts-aurora-veil-scale: 1;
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
.ts-host-viewport.ts-rail-left > .ts-agent-bar,
.ts-host-viewport.ts-rail-left > .ts-agent-shield,
.ts-host-viewport.ts-rail-left > .ts-agent-aurora {
  left: 54px;
}

.ts-host-viewport.ts-rail-right > .ts-empty-space,
.ts-host-viewport.ts-rail-right > .ts-agent-bar,
.ts-host-viewport.ts-rail-right > .ts-agent-shield,
.ts-host-viewport.ts-rail-right > .ts-agent-aurora {
  right: 54px;
}

.ts-host-viewport.ts-rail-right > .ts-approval-stack {
  right: 66px;
}

/* Hide tab headers that belong to inactive spaces */
tab-header.tabby-space-hidden {
  display: none !important;
}

/* Lock tab headers against user close/menu/rename/drag while AI owns the space */
tab-header.tabby-space-ai-locked {
  pointer-events: none !important;
  user-select: none !important;
}

tab-header.tabby-space-ai-locked .buttons {
  opacity: 0.25 !important;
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
  background: linear-gradient(135deg, var(--ts-aurora-1), var(--ts-aurora-2), var(--ts-aurora-3));
}

.ts-top-dot.is-busy::after {
  content: '';
  position: absolute;
  inset: -2px;
  border-radius: 2px;
  border: 1px solid var(--ts-aurora-1);
  pointer-events: none;
  will-change: transform, opacity;
  animation: ts-aurora-ping 2.2s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}

.ts-top-dot.is-delegated {
  background-color: var(--ts-state-wait);
}

/* ==========================================================================
   Shared Precision Controls (tactile 5px geometry, hairline borders, crisp focus)
   ========================================================================== */
.ts-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 5px;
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
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
}

.ts-btn:hover {
  background-color: var(--ts-bg-elevated);
  border-color: var(--ts-input-border);
}

.ts-btn-ghost {
  background-color: transparent;
  border-color: transparent;
  box-shadow: none;
  color: var(--ts-ink-secondary);
}

.ts-btn-ghost:hover {
  background-color: var(--ts-bg-elevated);
  border-color: var(--ts-rule);
  color: var(--ts-ink-primary);
}

.ts-btn-primary {
  background-color: var(--ts-btn-primary-bg);
  border-color: color-mix(in srgb, var(--ts-state-run) 56%, var(--ts-rule));
  color: var(--ts-btn-primary-ink);
}

.ts-btn-primary:hover {
  background-color: var(--ts-btn-primary-hover);
  border-color: var(--ts-focus);
}

.ts-btn-warn {
  background-color: var(--ts-btn-warn-bg);
  border-color: color-mix(in srgb, var(--ts-state-wait) 75%, var(--ts-rule));
  color: var(--ts-state-wait);
}

.ts-btn-warn:hover {
  background-color: var(--ts-btn-warn-hover);
  border-color: var(--ts-state-wait);
}

.ts-btn-danger {
  background-color: var(--ts-btn-danger-bg);
  border-color: color-mix(in srgb, var(--ts-state-err) 75%, var(--ts-rule));
  color: var(--ts-state-err);
}

.ts-btn-danger:hover {
  background-color: var(--ts-btn-danger-hover);
  border-color: var(--ts-state-err);
}

.ts-ai-sync-btn {
  flex: 0 0 auto;
  background-color: var(--ts-btn-primary-bg);
  border-color: color-mix(in srgb, var(--ts-state-run) 52%, var(--ts-rule));
  color: var(--ts-btn-primary-ink);
}

.ts-ai-sync-btn:hover {
  background-color: var(--ts-btn-primary-hover);
  border-color: var(--ts-focus);
}

.ts-btn.is-synced,
.ts-ai-sync-btn.is-synced {
  background-color: var(--ts-bg-surface);
  border-color: var(--ts-state-ok);
  color: var(--ts-state-ok);
}

.ts-ov-register-btn {
  height: 26px;
  padding: 0 9px;
  font-size: 11.5px;
}

.ts-btn:focus-visible,
.ts-home-row:focus-visible,
.ts-home-filter:focus-visible,
.ts-home-group-chip:focus-visible,
.ts-home-group-head:focus-visible,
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
  min-height: 48px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  flex-wrap: wrap;
  padding: 8px 0;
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
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: 0 0 8px;
  background-color: var(--ts-accent, var(--ts-state-run));
}

.ts-home-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.01em;
  line-height: 1.2;
  color: var(--ts-ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-home-space-kind {
  color: var(--ts-ink-secondary);
  font-size: 10.5px;
  font-weight: 600;
  font-family: var(--ts-font-mono);
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: 2px 6px;
  border-radius: 4px;
  background-color: var(--ts-bg-surface);
  border: 1px solid var(--ts-rule);
}

.ts-home-telemetry {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 0 auto;
}

.ts-mcp-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 9px;
  border-radius: 999px;
  background-color: color-mix(in srgb, var(--ts-bg-elevated) 72%, transparent);
  border: 1px solid var(--ts-rule);
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  line-height: 1;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
  box-sizing: border-box;
}

.ts-status-sq {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 6px;
  background-color: var(--ts-ink-muted);
}

.ts-mcp-status.is-live {
  color: var(--ts-state-ok);
  border-color: color-mix(in srgb, var(--ts-state-ok) 34%, var(--ts-rule));
}

.ts-mcp-status.is-live .ts-status-sq {
  background-color: var(--ts-state-ok);
  box-shadow: 0 0 6px color-mix(in srgb, var(--ts-state-ok) 75%, transparent);
}

.ts-mcp-status.is-err {
  color: var(--ts-state-err);
  border-color: color-mix(in srgb, var(--ts-state-err) 38%, var(--ts-rule));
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
  padding: 8px 0;
  border-bottom: 1px solid var(--ts-rule-subtle);
  font-size: 12px;
  color: var(--ts-ink-secondary);
}

.ts-home-agent-strip.is-delegated {
  color: var(--ts-state-wait);
  border-bottom-color: color-mix(in srgb, var(--ts-state-wait) 55%, var(--ts-rule));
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
  height: 26px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.ts-home-agent-link:hover {
  background-color: var(--ts-bg-elevated);
  border-color: var(--ts-input-border);
}

.ts-home-agent-bar {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 6px;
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
  border-bottom: 1px solid var(--ts-rule-subtle);
}

.ts-home-search-box {
  flex: 1 1 220px;
  min-width: 180px;
  height: 30px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 8px 0 10px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 72%, var(--ts-rule));
  background-color: var(--ts-bg-surface);
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.14);
  box-sizing: border-box;
  transition: border-color 140ms ease, background-color 140ms ease, box-shadow 140ms ease;
}

.ts-home-search-box:focus-within {
  border-color: var(--ts-focus);
  background-color: var(--ts-bg-elevated);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ts-focus) 20%, transparent);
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
  border-radius: 4px;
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
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--ts-rule);
  border-radius: 6px;
  background-color: var(--ts-bg-deep);
  flex: 0 0 auto;
  box-sizing: border-box;
}

.ts-home-filters:empty {
  display: none;
}

.ts-home-filter {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 9px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ts-ink-secondary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  flex: 0 0 auto;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, box-shadow 120ms ease;
}

.ts-home-filter:hover {
  color: var(--ts-ink-primary);
  background-color: color-mix(in srgb, var(--ts-bg-surface) 80%, transparent);
}

.ts-home-filter.is-active {
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
  box-shadow:
    0 1px 2px rgba(0, 0, 0, 0.22),
    inset 0 0 0 1px color-mix(in srgb, var(--ts-state-run) 48%, var(--ts-rule));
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
  top: calc(100% + 6px);
  right: 0;
  width: max-content;
  min-width: 216px;
  max-width: min(380px, calc(100vw - 24px));
  z-index: 90;
  display: flex;
  flex-direction: column;
  gap: 1px;
  background-color: var(--ts-bg-elevated);
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 52%, var(--ts-rule));
  border-radius: 8px;
  padding: 5px;
  box-shadow: 0 16px 36px rgba(0, 0, 0, 0.44), 0 3px 10px rgba(0, 0, 0, 0.24);
  box-sizing: border-box;
}

.ts-home-menu-item,
.ts-ov-menu-item {
  width: 100%;
  height: 30px;
  min-height: 30px;
  padding: 0 10px;
  border: none;
  border-radius: 5px;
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
  box-sizing: border-box;
  transition: background-color 120ms ease;
}

.ts-home-menu-item:hover,
.ts-ov-menu-item:hover {
  background-color: color-mix(in srgb, var(--ts-state-run) 12%, var(--ts-bg-surface));
}

.ts-menu-val {
  font-family: var(--ts-font-mono);
  font-size: 11px;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
}

/* Group Filter Strip + View Mode Toggle */
.ts-home-group-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 0;
  border-bottom: 1px solid var(--ts-rule);
}

.ts-home-groups {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  overflow-x: auto;
  scrollbar-width: none;
}

.ts-home-groups::-webkit-scrollbar {
  display: none;
}

.ts-home-group-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  max-width: 210px;
  padding: 0 9px;
  border: 1px solid var(--ts-rule);
  border-radius: 999px;
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-secondary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  flex: 0 0 auto;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.ts-home-group-chip:hover {
  color: var(--ts-ink-primary);
  background-color: var(--ts-bg-elevated);
  border-color: var(--ts-input-border);
}

.ts-home-group-chip.is-active {
  background-color: var(--ts-btn-primary-bg);
  color: var(--ts-ink-primary);
  border-color: color-mix(in srgb, var(--ts-state-run) 58%, var(--ts-rule));
}

.ts-home-group-chip-label {
  min-width: 0;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ts-home-group-chip-count {
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  color: var(--ts-ink-muted);
  flex: 0 0 auto;
}

.ts-home-group-chip.is-active .ts-home-group-chip-count {
  color: var(--ts-state-run);
}

.ts-home-view-toggle .ts-home-filter {
  height: 22px;
  padding: 0 8px;
}

/* Collapsible Group Section Header inside Profile List */
.ts-home-group-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 12px;
  border: none;
  border-bottom: 1px solid var(--ts-rule);
  background-color: color-mix(in srgb, var(--ts-bg-surface) 88%, var(--ts-bg-canvas));
  color: var(--ts-ink-secondary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  text-align: left;
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color 100ms ease, color 100ms ease;
}

.ts-home-group-head:hover {
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
}

.ts-home-group-head.is-locked {
  cursor: default;
}

.ts-home-group-chevron {
  font-family: var(--ts-font-mono);
  font-size: 11px;
  width: 12px;
  text-align: center;
  color: var(--ts-ink-muted);
  flex: 0 0 auto;
}

.ts-home-group-head-name {
  min-width: 0;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ts-ink-primary);
}

.ts-home-group-head-count {
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
  font-weight: 500;
  color: var(--ts-ink-muted);
  flex: 0 0 auto;
}

/* Dense 34px Single-Row Profile Table */
.ts-home-table-wrap {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.ts-home-table-head {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: minmax(180px, 1.35fr) 72px minmax(200px, 1.5fr) minmax(100px, 0.85fr);
  align-items: center;
  gap: 12px;
  height: 30px;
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
  grid-template-columns: minmax(180px, 1.35fr) 72px minmax(200px, 1.5fr) minmax(100px, 0.85fr);
  align-items: center;
  gap: 12px;
  min-height: 34px;
  padding: 0 12px;
  border: none;
  border-bottom: 1px solid var(--ts-rule-subtle);
  border-radius: 0;
  background-color: transparent;
  color: var(--ts-ink-primary);
  text-align: left;
  font-family: var(--ts-font-sans);
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color 110ms ease;
}

.ts-home-row:hover {
  background-color: var(--ts-bg-surface);
}

.ts-home-row.is-focused {
  background-color: var(--ts-bg-elevated);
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
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: fit-content;
  padding: 2px 6px;
  border-radius: 4px;
  background-color: var(--ts-bg-surface);
  border: 1px solid var(--ts-rule-subtle);
  font-family: var(--ts-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: 0.05em;
  color: var(--ts-ink-secondary);
}

.ts-row-type.is-ssh {
  color: var(--ts-state-run);
  background-color: color-mix(in srgb, var(--ts-state-run) 10%, var(--ts-bg-surface));
  border-color: color-mix(in srgb, var(--ts-state-run) 30%, var(--ts-rule));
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
  flex: 0 0 46px;
  height: 46px;
  padding: 0 16px;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  border-bottom: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  background-image: linear-gradient(
    180deg,
    color-mix(in srgb, var(--ts-bg-elevated) 70%, var(--ts-bg-surface)) 0%,
    var(--ts-bg-surface) 100%
  );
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

.ts-ov-header-left { gap: 8px; }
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
  padding: 22px 24px 36px;
}

.ts-ov-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: 14px;
  max-width: 1280px;
  margin: 0 auto;
}

/* Individual Space Tile (8px precision card, perimeter-coupled aurora ring & inward edge glow) */
.ts-ov-tile {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-radius: 8px;
  border: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.03);
  box-sizing: border-box;
  overflow: hidden;
  transition: border-color 150ms ease, background-color 150ms ease, box-shadow 150ms ease, transform 150ms ease;
}

.ts-ov-tile:hover {
  border-color: var(--ts-input-border);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.ts-ov-tile.is-active {
  border-color: var(--ts-focus);
  box-shadow:
    0 6px 20px rgba(0, 0, 0, 0.28),
    0 0 0 1px color-mix(in srgb, var(--ts-focus) 38%, transparent);
}

.ts-ov-tile.is-agent-standby {
  border-color: transparent;
  box-shadow:
    0 6px 18px rgba(0, 0, 0, 0.26),
    0 0 16px -6px color-mix(in oklab, var(--ts-aurora-1) 28%, transparent);
}

.ts-ov-tile.is-busy {
  border-color: transparent;
  box-shadow:
    0 8px 24px rgba(0, 0, 0, 0.32),
    0 0 22px -5px color-mix(in oklab, var(--ts-aurora-1) 36%, transparent);
}

.ts-ov-tile.is-agent-standby::before,
.ts-ov-tile.is-busy::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1.25px;
  background: linear-gradient(
    130deg,
    var(--ts-aurora-1) 0%,
    color-mix(in oklab, var(--ts-aurora-1) 50%, var(--ts-aurora-2)) 22%,
    var(--ts-aurora-2) 45%,
    var(--ts-aurora-3) 72%,
    var(--ts-aurora-4, var(--ts-aurora-1)) 90%,
    var(--ts-aurora-1) 100%
  );
  background-size: 220% 220%;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
  opacity: calc(0.72 * var(--ts-aurora-veil-scale, 1));
  pointer-events: none;
  z-index: 4;
}

.ts-ov-tile.is-busy::before {
  padding: 1.6px;
  opacity: var(--ts-aurora-veil-scale, 1);
  animation: ts-aurora-card-shift 4.6s ease-in-out infinite alternate;
}

.ts-ov-tile.is-delegated {
  border-color: color-mix(in srgb, var(--ts-state-wait) 82%, var(--ts-rule));
  box-shadow:
    0 8px 22px rgba(0, 0, 0, 0.30),
    0 0 18px -6px color-mix(in srgb, var(--ts-state-wait) 34%, transparent);
}

.ts-ov-tile-head {
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  min-height: 32px;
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
  padding: 0 11px;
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
  background-color: color-mix(in srgb, var(--ts-focus) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--ts-focus) 55%, var(--ts-rule));
  border-radius: 4px;
  padding: 1px 5px;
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
  padding: 0 8px;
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

/* 16:10 Real Terminal Preview Body (4-edge inward glow coupled to the tile's perimeter aurora) */
.ts-ov-screen {
  position: relative;
  aspect-ratio: 16 / 10;
  width: 100%;
  box-sizing: border-box;
  padding: 8px 11px;
  background-color: var(--ts-term-bg);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.ts-ov-tile.is-agent-standby .ts-ov-screen::before,
.ts-ov-tile.is-busy .ts-ov-screen::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  box-shadow:
    inset 0 12px 24px -10px color-mix(in oklab, var(--ts-aurora-1) 34%, transparent),
    inset 14px 0 24px -12px color-mix(in oklab, var(--ts-aurora-1) 24%, transparent),
    inset -14px 0 24px -12px color-mix(in oklab, var(--ts-aurora-3) 26%, transparent),
    inset 0 -12px 22px -10px color-mix(in oklab, var(--ts-aurora-2) 24%, transparent);
  background:
    radial-gradient(85% 52% at 22% 0%, color-mix(in oklab, var(--ts-aurora-1) 18%, transparent) 0%, transparent 74%),
    radial-gradient(85% 52% at 78% 0%, color-mix(in oklab, var(--ts-aurora-3) 16%, transparent) 0%, transparent 74%);
  opacity: calc(0.62 * var(--ts-aurora-veil-scale, 1));
}

.ts-ov-tile.is-busy .ts-ov-screen::before {
  opacity: calc(0.94 * var(--ts-aurora-veil-scale, 1));
}

.ts-ov-tile.is-delegated .ts-ov-screen::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  box-shadow:
    inset 0 12px 24px -10px color-mix(in oklab, var(--ts-aurora-wait-1) 32%, transparent),
    inset 14px 0 22px -12px color-mix(in oklab, var(--ts-aurora-wait-1) 20%, transparent),
    inset -14px 0 22px -12px color-mix(in oklab, var(--ts-aurora-wait-2) 22%, transparent),
    inset 0 -12px 22px -10px color-mix(in oklab, var(--ts-aurora-wait-1) 20%, transparent);
  background:
    radial-gradient(90% 50% at 50% 0%, color-mix(in oklab, var(--ts-aurora-wait-1) 16%, transparent) 0%, transparent 74%);
  opacity: calc(0.88 * var(--ts-aurora-veil-scale, 1));
}

.ts-ov-code {
  position: relative;
  z-index: 1;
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
  position: relative;
  z-index: 1;
  margin: auto 0;
  text-align: center;
  font-family: var(--ts-font-sans);
  font-size: 12px;
  color: var(--ts-ink-muted);
}

.ts-ov-tile-foot {
  min-height: 28px;
  padding: 0 11px;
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
  min-height: 184px;
  border-radius: 8px;
  border: 1px solid var(--ts-rule-subtle);
  background-color: color-mix(in srgb, var(--ts-bg-surface) 82%, var(--ts-bg-canvas));
  color: var(--ts-ink-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  font-family: var(--ts-font-sans);
  font-size: 12px;
  font-weight: 500;
  transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
}

.ts-ov-add-tile .ts-svg {
  color: var(--ts-ink-muted);
  transition: color 140ms ease;
}

.ts-ov-add-tile:hover {
  border-color: var(--ts-rule);
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
}

.ts-ov-add-tile:hover .ts-svg {
  color: var(--ts-ink-primary);
}

/* ==========================================================================
   Screen 3: Agent 32px Docked Status Strip, Phase-Coupled Border Aurora & Approvals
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
  overflow: clip;
  background-color: var(--ts-bg-surface);
  border-bottom: 1px solid var(--ts-rule);
  color: var(--ts-ink-primary);
  color-scheme: var(--ts-color-scheme, dark);
  font-family: var(--ts-font-sans);
  font-size: 12px;
}

/* When .ts-agent-aurora sits directly at y=32px, drop the bar's own bottom border so the aurora's top specular edge is the single horizon. */
.ts-agent-bar.is-standby {
  border-bottom-color: transparent;
  background-image: linear-gradient(
    90deg,
    color-mix(in oklab, var(--ts-aurora-1) 5%, transparent) 0%,
    color-mix(in oklab, var(--ts-aurora-2) 3.5%, transparent) 36%,
    color-mix(in oklab, var(--ts-aurora-3) 4.5%, transparent) 70%,
    color-mix(in oklab, var(--ts-aurora-4, var(--ts-aurora-1)) 3.5%, transparent) 100%
  );
}

.ts-agent-bar.is-busy {
  border-bottom-color: transparent;
  background-image: linear-gradient(
    90deg,
    color-mix(in oklab, var(--ts-aurora-1) 6.5%, transparent) 0%,
    color-mix(in oklab, var(--ts-aurora-2) 4.5%, transparent) 34%,
    color-mix(in oklab, var(--ts-aurora-3) 5.5%, transparent) 68%,
    color-mix(in oklab, var(--ts-aurora-4, var(--ts-aurora-1)) 4.5%, transparent) 100%
  );
}

.ts-agent-bar.is-standby .ts-accent-bar,
.ts-agent-bar.is-busy .ts-accent-bar {
  background: linear-gradient(135deg, var(--ts-aurora-1), var(--ts-aurora-3));
}

.ts-agent-bar.is-delegated {
  border-bottom-color: transparent;
  background-color: var(--ts-delegated-bg);
  background-image: linear-gradient(
    90deg,
    color-mix(in oklab, var(--ts-aurora-wait-1) 14%, transparent) 0%,
    color-mix(in oklab, var(--ts-aurora-wait-2) 9%, transparent) 55%,
    transparent 100%
  );
}

.ts-agent-bar.is-user {
  border-bottom: 1px solid var(--ts-input-border);
}

/* Viewport Perimeter Aurora: Phase-Coupled 3-Tier Gaussian Optical Stack
   (1.5px specular core + 7px post-mask near bloom + 20px post-mask wide halo + soft top mist) */
.ts-agent-aurora {
  --ts-aurora-speed: 16s;
  --ts-aurora-conic: conic-gradient(
    from 0deg,
    var(--ts-aurora-1) 0deg,
    color-mix(in oklab, var(--ts-aurora-1) 50%, var(--ts-aurora-2)) 45deg,
    var(--ts-aurora-2) 90deg,
    color-mix(in oklab, var(--ts-aurora-2) 50%, var(--ts-aurora-3)) 135deg,
    var(--ts-aurora-3) 180deg,
    color-mix(in oklab, var(--ts-aurora-3) 50%, var(--ts-aurora-4, var(--ts-aurora-1))) 225deg,
    var(--ts-aurora-4, var(--ts-aurora-1)) 270deg,
    color-mix(in oklab, var(--ts-aurora-4, var(--ts-aurora-1)) 50%, var(--ts-aurora-1)) 315deg,
    var(--ts-aurora-1) 360deg
  );
  position: absolute;
  top: 32px;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 48;
  pointer-events: none;
  overflow: hidden;
  contain: strict;
}

.ts-agent-aurora.is-busy {
  --ts-aurora-speed: 6.4s;
}

.ts-agent-aurora.is-delegated {
  --ts-aurora-speed: 9s;
  --ts-aurora-conic: conic-gradient(
    from 0deg,
    var(--ts-aurora-wait-1) 0deg,
    color-mix(in oklab, var(--ts-aurora-wait-1) 50%, var(--ts-aurora-wait-2)) 60deg,
    var(--ts-aurora-wait-2) 120deg,
    color-mix(in oklab, var(--ts-aurora-wait-1) 50%, var(--ts-aurora-wait-2)) 180deg,
    var(--ts-aurora-wait-1) 240deg,
    var(--ts-aurora-wait-2) 305deg,
    var(--ts-aurora-wait-1) 360deg
  );
}

.ts-aurora-veil {
  position: absolute;
  pointer-events: none;
}

/* Tier 1: Crisp 1.25px-1.75px specular edge core */
.ts-aurora-frame {
  position: absolute;
  inset: 0;
  padding: 1.25px;
  box-sizing: border-box;
  overflow: hidden;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
  opacity: calc(0.68 * var(--ts-aurora-veil-scale, 1));
  transition: opacity 240ms ease, padding 240ms ease;
}

.ts-agent-aurora.is-busy .ts-aurora-frame {
  padding: 1.75px;
  opacity: calc(0.92 * var(--ts-aurora-veil-scale, 1));
}

.ts-agent-aurora.is-delegated .ts-aurora-frame {
  padding: 1.5px;
  opacity: calc(0.88 * var(--ts-aurora-veil-scale, 1));
}

.ts-aurora-frame::before {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 150vmax;
  height: 150vmax;
  transform: translate3d(-50%, -50%, 0);
  background: var(--ts-aurora-conic);
  will-change: transform;
  animation: ts-aurora-spin var(--ts-aurora-speed) linear infinite;
}

/* Shared inner XOR-masked perimeter ring blurred by its outer bloom wrapper */
.ts-aurora-ring {
  position: absolute;
  inset: 0;
  padding: 5px;
  box-sizing: border-box;
  overflow: hidden;
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
}

.ts-aurora-ring::before {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 150vmax;
  height: 150vmax;
  transform: translate3d(-50%, -50%, 0);
  background: var(--ts-aurora-conic);
  will-change: transform;
  animation: ts-aurora-spin var(--ts-aurora-speed) linear infinite;
}

/* Tier 2: Post-mask near-field optical bloom (0px -> 14px smooth Gaussian falloff) */
.ts-aurora-bloom-near {
  inset: -2px;
  filter: blur(7px);
  opacity: calc(0.36 * var(--ts-aurora-veil-scale, 1));
  transition: opacity 240ms ease;
}

.ts-agent-aurora.is-busy .ts-aurora-bloom-near {
  opacity: calc(0.64 * var(--ts-aurora-veil-scale, 1));
}

.ts-agent-aurora.is-delegated .ts-aurora-bloom-near {
  opacity: calc(0.52 * var(--ts-aurora-veil-scale, 1));
}

/* Tier 3: Post-mask far-field atmospheric halo (0px -> 36px smooth Gaussian falloff) */
.ts-aurora-bloom-far {
  inset: -6px;
  filter: blur(20px);
  opacity: calc(0.24 * var(--ts-aurora-veil-scale, 1));
  transition: opacity 240ms ease;
}

.ts-aurora-bloom-far .ts-aurora-ring {
  padding: 13px;
}

.ts-agent-aurora.is-busy .ts-aurora-bloom-far {
  opacity: calc(0.46 * var(--ts-aurora-veil-scale, 1));
}

.ts-agent-aurora.is-delegated .ts-aurora-bloom-far {
  opacity: calc(0.36 * var(--ts-aurora-veil-scale, 1));
}

/* Tier 4: Gentle unskewed top horizon mist (keeps row-1 terminal text crystal clear) */
.ts-aurora-veil-top {
  top: 0;
  left: 0;
  right: 0;
  height: 64px;
  background:
    linear-gradient(
      180deg,
      color-mix(in oklab, var(--ts-aurora-1) 14%, transparent) 0%,
      color-mix(in oklab, var(--ts-aurora-2) 6%, transparent) 36%,
      color-mix(in oklab, var(--ts-aurora-3) 2%, transparent) 70%,
      transparent 100%
    ),
    radial-gradient(60% 90% at 24% 0%, color-mix(in oklab, var(--ts-aurora-1) 18%, transparent) 0%, transparent 76%),
    radial-gradient(60% 90% at 76% 0%, color-mix(in oklab, var(--ts-aurora-3) 16%, transparent) 0%, transparent 76%);
  opacity: calc(0.42 * var(--ts-aurora-veil-scale, 1));
  transition: opacity 240ms ease;
}

.ts-agent-aurora.is-busy .ts-aurora-veil-top {
  opacity: calc(0.68 * var(--ts-aurora-veil-scale, 1));
}

.ts-agent-aurora.is-delegated .ts-aurora-veil-top {
  background:
    linear-gradient(
      180deg,
      color-mix(in oklab, var(--ts-aurora-wait-1) 16%, transparent) 0%,
      color-mix(in oklab, var(--ts-aurora-wait-2) 5%, transparent) 42%,
      transparent 100%
    );
  opacity: calc(0.58 * var(--ts-aurora-veil-scale, 1));
}

@keyframes ts-aurora-spin {
  from { transform: translate3d(-50%, -50%, 0) rotate(0deg); }
  to { transform: translate3d(-50%, -50%, 0) rotate(360deg); }
}

@keyframes ts-aurora-card-shift {
  0% { background-position: 0% 50%; }
  100% { background-position: 100% 50%; }
}

@keyframes ts-aurora-ping {
  0% { transform: scale(1); opacity: 0.78; }
  100% { transform: scale(2.35); opacity: 0; }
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
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  background-color: color-mix(in srgb, var(--ts-bg-elevated) 82%, transparent);
  border: 1px solid var(--ts-rule-subtle);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
  box-sizing: border-box;
}

.ts-agent-bar.is-busy .ts-agent-bar-state {
  color: var(--ts-state-run);
  border-color: color-mix(in srgb, var(--ts-state-run) 35%, var(--ts-rule));
}
.ts-agent-bar.is-delegated .ts-agent-bar-state {
  color: var(--ts-state-wait);
  border-color: color-mix(in srgb, var(--ts-state-wait) 40%, var(--ts-rule));
}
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
  border-radius: 4px;
  font-size: 11.5px;
}

.ts-takeover-btn.is-nudge {
  background-color: var(--ts-btn-warn-hover);
  border-color: var(--ts-state-wait);
}

/* Transparent Interaction Lock Shield over AI-Owned Terminal Viewport */
.ts-agent-shield {
  position: absolute;
  top: 32px;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 48;
  pointer-events: auto;
  user-select: none;
  cursor: default;
  background: transparent;
}

/* Floating Approval Panel (elevated shadow + 7px card geometry separating cleanly from terminal text) */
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
  top: 42px;
}

.ts-approval-other-banner {
  padding: 7px 12px;
  border-radius: 7px;
  background-color: var(--ts-delegated-bg);
  border: 1px solid color-mix(in srgb, var(--ts-state-wait) 42%, var(--ts-rule));
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.38);
  color: var(--ts-state-wait);
  font-family: var(--ts-font-sans);
  font-size: 11.5px;
  font-weight: 500;
}

.ts-approval-card {
  border-radius: 7px;
  overflow: hidden;
  background-color: var(--ts-bg-surface);
  border: 1px solid color-mix(in srgb, var(--ts-state-wait) 42%, var(--ts-rule));
  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.48), 0 3px 10px rgba(0, 0, 0, 0.25);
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
  padding: 9px 12px;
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
  border-radius: 4px;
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
  height: 2.5px;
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
   Screen 4: Compact Space Modal (360px, radius 10px, backdrop blur, color swatches)
   ========================================================================== */
.ts-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1250;
  background-color: var(--ts-backdrop);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: var(--ts-font-sans);
}

.ts-modal {
  width: 360px;
  max-width: calc(100vw - 24px);
  border-radius: 10px;
  overflow: hidden;
  background-color: var(--ts-bg-surface);
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 48%, var(--ts-rule));
  box-shadow: 0 22px 52px rgba(0, 0, 0, 0.52), 0 4px 14px rgba(0, 0, 0, 0.28);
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
  padding: 13px 16px;
  border-bottom: 1px solid var(--ts-rule);
  background-color: color-mix(in srgb, var(--ts-bg-elevated) 55%, var(--ts-bg-surface));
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
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 75%, var(--ts-rule));
  background-color: var(--ts-bg-canvas);
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 13px;
  padding: 0 10px;
  outline: none;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.ts-input:focus {
  border-color: var(--ts-focus);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ts-focus) 20%, transparent);
}

.ts-swatches {
  display: grid;
  grid-template-columns: repeat(8, 1fr);
  gap: 6px;
}

.ts-swatch {
  height: 26px;
  border-radius: 5px;
  border: 1px solid transparent;
  cursor: pointer;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--ts-bg-canvas);
  transition: border-color 120ms ease;
}

.ts-swatch:hover {
  border-color: var(--ts-input-border);
}

.ts-swatch.is-selected {
  border-color: var(--ts-ink-primary);
  box-shadow: inset 0 0 0 1.5px var(--ts-bg-surface);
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
   Optional Side Space Switcher Rail (54px, tactile 6px floating tiles)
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
  gap: 3px;
}

.ts-rail-divider {
  height: 1px;
  margin: 4px 9px;
  background-color: var(--ts-rule);
}

.ts-rail-spacer {
  flex: 1 1 auto;
}

.ts-space-btn {
  position: relative;
  height: 36px;
  width: calc(100% - 8px);
  margin: 0 4px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--ts-ink-secondary);
  font-family: var(--ts-font-mono);
  font-size: 11px;
  font-weight: 600;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  cursor: pointer;
  padding: 0;
  box-sizing: border-box;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.ts-space-head {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  line-height: 1;
}

.ts-space-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  flex: 0 0 5px;
  background-color: var(--ts-accent, var(--ts-state-run));
}

.ts-space-btn:hover {
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-primary);
}

.ts-space-btn.is-active {
  background-color: var(--ts-bg-elevated);
  border-color: color-mix(in srgb, var(--ts-input-border) 50%, var(--ts-rule));
  color: var(--ts-ink-primary);
}

.ts-space-btn.is-delegated {
  color: var(--ts-state-wait);
  background-color: color-mix(in srgb, var(--ts-state-wait) 8%, transparent);
  border-color: color-mix(in srgb, var(--ts-state-wait) 34%, var(--ts-rule));
}

.ts-space-btn.is-agent-busy {
  color: var(--ts-state-run);
  background-color: color-mix(in oklab, var(--ts-aurora-1) 10%, var(--ts-bg-surface));
  border-color: color-mix(in oklab, var(--ts-aurora-1) 36%, var(--ts-rule));
}

.ts-space-btn.is-agent-busy .ts-space-dot {
  background: linear-gradient(135deg, var(--ts-aurora-1), var(--ts-aurora-3));
}

.ts-space-count {
  font-size: 9.5px;
  font-weight: 500;
  line-height: 1;
  color: var(--ts-ink-muted);
  font-variant-numeric: tabular-nums;
}

.ts-add-btn {
  height: 30px;
  width: calc(100% - 8px);
  margin: 2px 4px 0;
  border-radius: 6px;
  border: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-secondary);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  box-sizing: border-box;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.ts-add-btn:hover {
  border-color: var(--ts-rule);
  background-color: var(--ts-bg-elevated);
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
  border-radius: 50%;
  background-color: var(--ts-ink-muted);
}

.ts-mcp-indicator.is-running .ts-led {
  background-color: var(--ts-state-ok);
  box-shadow: 0 0 5px color-mix(in srgb, var(--ts-state-ok) 75%, transparent);
}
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

@media (max-width: 640px) {
  .ts-ov-register-btn {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  * {
    transition-duration: 0ms !important;
  }
  .ts-agent-aurora *,
  .ts-agent-aurora *::before,
  .ts-agent-aurora *::after,
  .ts-agent-bar::after,
  .ts-ov-tile::before,
  .ts-ov-tile::after,
  .ts-ov-screen::before,
  .ts-top-dot::after {
    animation: none !important;
  }
  .ts-top-dot.is-busy::after {
    display: none;
  }
}

/* Honor Tabby's own Accessibility -> Animations toggle alongside OS prefers-reduced-motion. */
body.no-animations [class*="ts-"] {
  transition-duration: 0ms !important;
}

body.no-animations .ts-agent-aurora *,
body.no-animations .ts-agent-aurora *::before,
body.no-animations .ts-agent-aurora *::after,
body.no-animations .ts-agent-bar::after,
body.no-animations .ts-ov-tile::before,
body.no-animations .ts-ov-tile::after,
body.no-animations .ts-ov-screen::before,
body.no-animations .ts-top-dot::after {
  animation: none !important;
}

body.no-animations .ts-top-dot.is-busy::after {
  display: none;
}
`
