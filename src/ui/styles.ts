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
  --ts-busy-blue: #38BDF8;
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

.ts-host-viewport.ts-home-visible > start-page,
.ts-host-viewport.ts-home-visible > tab-body.content-tab-active {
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
  background-color: var(--ts-busy-blue, #38BDF8);
  box-shadow: 0 0 5px color-mix(in srgb, var(--ts-busy-blue, #38BDF8) 72%, transparent);
}

.ts-top-dot.is-busy::after {
  display: none;
}

.ts-top-dot.is-delegated {
  background-color: var(--ts-state-wait);
}

/* ==========================================================================
   Shared Precision Controls (Variant A: 4px controls, 6px panels, 4-tier hierarchy)
   ========================================================================== */
.ts-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 4px;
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
  background-color: color-mix(in srgb, var(--ts-ink-primary) 7%, transparent);
  border-color: transparent;
  color: var(--ts-ink-primary);
}

.ts-btn-latch {
  font-family: var(--ts-font-mono);
  font-size: 11px;
  font-weight: 600;
  height: 24px;
  padding: 0 8px;
  border-radius: 4px;
  background-color: var(--ts-bg-deep);
  border: 1px solid var(--ts-rule);
  color: var(--ts-ink-secondary);
}

.ts-btn-latch.is-approve {
  color: var(--ts-state-run);
  border-color: color-mix(in srgb, var(--ts-state-run) 44%, var(--ts-rule));
  background-color: color-mix(in srgb, var(--ts-state-run) 8%, var(--ts-bg-deep));
}

.ts-btn-latch.is-approve:hover {
  border-color: var(--ts-state-run);
  background-color: color-mix(in srgb, var(--ts-state-run) 14%, var(--ts-bg-deep));
}

.ts-btn-latch.is-auto {
  color: var(--ts-state-ok);
  border-color: color-mix(in srgb, var(--ts-state-ok) 38%, var(--ts-rule));
}

.ts-btn-latch.is-auto:hover {
  border-color: var(--ts-state-ok);
  background-color: color-mix(in srgb, var(--ts-state-ok) 10%, var(--ts-bg-deep));
}

.ts-btn-quiet-danger {
  background-color: transparent;
  border-color: transparent;
  color: var(--ts-ink-muted);
}

.ts-btn-quiet-danger:hover,
.ts-btn-quiet-danger:focus-visible,
.ts-btn-quiet-danger.is-confirming {
  background-color: var(--ts-btn-danger-bg);
  border-color: color-mix(in srgb, var(--ts-state-err) 68%, var(--ts-rule));
  color: var(--ts-state-err);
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
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  flex-wrap: wrap;
  padding: 6px 0;
  border-bottom: 1px solid var(--ts-rule-subtle);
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
  height: 24px;
  padding: 0 8px;
  border-radius: 4px;
  background-color: transparent;
  border: 1px solid var(--ts-rule-subtle);
  font-family: var(--ts-font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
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
  padding: 8px 0;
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
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 55%, var(--ts-rule));
  background-color: var(--ts-bg-surface);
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
  border-radius: 4px;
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
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 42%, var(--ts-rule));
  border-radius: 6px;
  padding: 4px;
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
  padding: 6px 0;
  border-bottom: 1px solid var(--ts-rule-subtle);
}

.ts-home-groups {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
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
  padding: 0 8px;
  border: 1px solid var(--ts-rule);
  border-radius: 4px;
  background-color: transparent;
  color: var(--ts-ink-secondary);
  font-family: var(--ts-font-sans);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  flex: 0 0 auto;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease;
}

.ts-home-group-chip:hover {
  color: var(--ts-ink-primary);
  background-color: color-mix(in srgb, var(--ts-ink-primary) 5%, transparent);
  border-color: var(--ts-input-border);
}

.ts-home-group-chip.is-active {
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
  border-color: color-mix(in srgb, var(--ts-state-run) 48%, var(--ts-rule));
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

/* Individual Space Tile (6px precision card, perimeter-coupled aurora ring & inward edge glow) */
.ts-ov-tile {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-radius: 6px;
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
  align-items: center;
  gap: 2px;
  padding-right: 4px;
  flex: 0 0 auto;
  border-left: none;
  opacity: 0.75;
  transition: opacity 120ms ease;
}

.ts-ov-tile:hover .ts-ov-tile-actions,
.ts-ov-tile:focus-within .ts-ov-tile-actions {
  opacity: 1;
}

.ts-ov-act-btn {
  min-width: 26px;
  height: 24px;
  padding: 0 7px;
  border: none;
  border-radius: 4px;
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

.ts-ov-act-btn:hover {
  background-color: color-mix(in srgb, var(--ts-ink-primary) 7%, transparent);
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
  border-radius: 6px;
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
    color-mix(in oklab, #0E7C5A 9%, transparent) 0%,
    color-mix(in oklab, #34D399 5%, transparent) 38%,
    color-mix(in oklab, #7CE577 6%, transparent) 72%,
    color-mix(in oklab, #0E7C5A 5%, transparent) 100%
  );
}

.ts-agent-bar.is-busy {
  border-bottom-color: transparent;
  background-image: linear-gradient(
    90deg,
    color-mix(in oklab, #0E7C5A 13%, transparent) 0%,
    color-mix(in oklab, #7CE577 8%, transparent) 36%,
    color-mix(in oklab, #34D399 9%, transparent) 70%,
    color-mix(in oklab, #F4FFC7 5%, transparent) 100%
  );
}

.ts-agent-bar.is-standby .ts-accent-bar,
.ts-agent-bar.is-busy .ts-accent-bar {
  background: linear-gradient(135deg, #0E7C5A, #7CE577);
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

/* Full-Viewport Translucent Mesh Drift WebGL1 Aurora + Shader-Coupled Hairline Rim.
   mix-blend-mode sits on .ts-agent-aurora itself so its z-index stacking context blends directly with sibling <tab-body>. */
.ts-agent-aurora {
  position: absolute;
  top: 32px;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 48;
  pointer-events: none;
  overflow: hidden;
  mix-blend-mode: screen;
}

.ts-agent-aurora.is-light {
  mix-blend-mode: multiply;
}

.ts-aurora-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
  opacity: var(--ts-aurora-veil-scale, 1);
  transition: opacity 260ms ease;
}

.ts-agent-aurora.is-light .ts-aurora-canvas {
  opacity: 1;
}

.ts-agent-aurora.is-webgl-fallback .ts-aurora-canvas {
  opacity: 0;
}

.ts-aurora-veil {
  position: absolute;
  pointer-events: none;
}

.ts-aurora-mesh-fallback {
  inset: 0;
  opacity: 0;
  box-shadow: inset 0 0 0 1px rgba(124, 229, 119, 0.20);
  background:
    radial-gradient(58% 54% at 22% 28%, rgba(124, 229, 119, 0.22) 0%, rgba(14, 124, 90, 0.12) 48%, transparent 78%),
    radial-gradient(62% 58% at 78% 68%, rgba(244, 255, 199, 0.16) 0%, rgba(14, 124, 90, 0.14) 44%, transparent 76%),
    radial-gradient(75% 70% at 50% 50%, rgba(14, 124, 90, 0.10) 0%, transparent 85%);
  transition: opacity 260ms ease;
}

.ts-agent-aurora.is-delegated .ts-aurora-mesh-fallback {
  box-shadow: inset 0 0 0 1px rgba(244, 186, 89, 0.24);
  background:
    radial-gradient(58% 54% at 24% 30%, rgba(244, 186, 89, 0.22) 0%, rgba(251, 146, 60, 0.10) 48%, transparent 78%),
    radial-gradient(62% 58% at 76% 68%, rgba(255, 240, 199, 0.15) 0%, rgba(138, 75, 14, 0.12) 46%, transparent 76%);
}

.ts-agent-aurora.is-light .ts-aurora-mesh-fallback {
  box-shadow: inset 0 0 0 1px rgba(14, 124, 90, 0.16);
  background:
    radial-gradient(58% 54% at 22% 28%, rgba(130, 227, 183, 0.24) 0%, rgba(195, 243, 190, 0.12) 48%, transparent 78%),
    radial-gradient(62% 58% at 78% 68%, rgba(99, 208, 170, 0.18) 0%, transparent 76%);
}

.ts-agent-aurora.is-light.is-delegated .ts-aurora-mesh-fallback {
  box-shadow: inset 0 0 0 1px rgba(224, 142, 38, 0.18);
  background:
    radial-gradient(58% 54% at 24% 30%, rgba(246, 201, 127, 0.22) 0%, rgba(252, 228, 176, 0.12) 48%, transparent 78%),
    radial-gradient(62% 58% at 76% 68%, rgba(234, 175, 96, 0.18) 0%, transparent 76%);
}

.ts-agent-aurora.is-webgl-fallback .ts-aurora-mesh-fallback {
  opacity: 0.85;
}

.ts-agent-aurora.is-webgl-fallback.is-busy .ts-aurora-mesh-fallback {
  opacity: 1;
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
  min-width: 36px;
  max-width: 150px;
}

.ts-agent-bar-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  padding: 0 2px;
  border-radius: 0;
  background-color: transparent;
  border: none;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
  box-sizing: border-box;
}

.ts-agent-bar-state .ts-svg svg {
  width: 12.5px;
  height: 12.5px;
}

.ts-agent-bar.is-busy .ts-agent-bar-state {
  color: var(--ts-state-run);
}
.ts-agent-bar.is-delegated .ts-agent-bar-state {
  color: var(--ts-state-wait);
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
  border-radius: 6px;
  background-color: var(--ts-delegated-bg);
  border: 1px solid color-mix(in srgb, var(--ts-state-wait) 42%, var(--ts-rule));
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.38);
  color: var(--ts-state-wait);
  font-family: var(--ts-font-sans);
  font-size: 11.5px;
  font-weight: 500;
}

.ts-approval-card {
  border-radius: 6px;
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
  padding-left: 0;
  border-left: none;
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
  border-radius: 6px;
  overflow: hidden;
  background-color: var(--ts-bg-surface);
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 42%, var(--ts-rule));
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
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 62%, var(--ts-rule));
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
  border-radius: 4px;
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
  min-height: 36px;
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
  padding: 3px 2px;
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

.ts-space-btn.is-delegated .ts-space-dot {
  background-color: var(--ts-state-wait);
}

.ts-space-btn.is-agent-busy {
  color: var(--ts-state-run);
}

.ts-space-btn.is-agent-busy .ts-space-dot {
  width: 6px;
  height: 6px;
  flex: 0 0 6px;
  background-color: var(--ts-busy-blue, #38BDF8);
  box-shadow: 0 0 6px color-mix(in srgb, var(--ts-busy-blue, #38BDF8) 78%, transparent);
}

.ts-space-btn.is-agent-busy .ts-space-count {
  color: var(--ts-state-run);
  font-family: var(--ts-font-sans);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: -0.02em;
  white-space: nowrap;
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

.ts-agent-bar-center-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  height: 24px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font-family: var(--ts-font-mono);
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.ts-agent-bar-center-btn:hover {
  background-color: color-mix(in srgb, var(--ts-bg-elevated) 85%, transparent);
  border-color: var(--ts-rule);
  color: var(--ts-ink-primary);
}

.ts-agent-bar-log-btn .ts-svg svg {
  width: 12.5px;
  height: 12.5px;
}

/* ==========================================================================
   Interactive Terminal Manipulation Cue & Floating HUD (.ts-agent-hud)
   ========================================================================== */
.ts-agent-manip-cue {
  position: absolute;
  top: 32px;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 49;
  pointer-events: none;
  overflow: hidden;
  display: none;
}

.ts-host-viewport.ts-rail-left > .ts-agent-manip-cue { left: 54px; }
.ts-host-viewport.ts-rail-right > .ts-agent-manip-cue { right: 54px; }

.ts-agent-manip-cue.is-scan::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--ts-state-run), transparent);
  opacity: 0;
}

.ts-agent-manip-cue.is-pulse::after,
.ts-agent-manip-cue.is-sftp::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--ts-state-ok), transparent);
  opacity: 0;
}

.ts-agent-manip-cue.is-wait::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--ts-state-wait), transparent);
  opacity: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .ts-agent-manip-cue.is-scan::after {
    animation: ts-manip-scan 720ms cubic-bezier(0.22, 1, 0.36, 1) 1;
  }
  .ts-agent-manip-cue.is-pulse::after,
  .ts-agent-manip-cue.is-sftp::after,
  .ts-agent-manip-cue.is-wait::after {
    animation: ts-manip-pulse 520ms cubic-bezier(0.22, 1, 0.36, 1) 1;
  }
}

@keyframes ts-manip-scan {
  0% { transform: translateY(0); opacity: 0.9; }
  85% { opacity: 0.65; }
  100% { transform: translateY(420px); opacity: 0; }
}

@keyframes ts-manip-pulse {
  0% { opacity: 0.95; transform: scaleX(0.35); }
  100% { opacity: 0; transform: scaleX(1); }
}

.ts-agent-hud {
  position: absolute;
  right: 14px;
  left: auto;
  bottom: 14px;
  z-index: 56;
  width: min(388px, calc(100% - 28px));
  display: flex;
  flex-direction: column;
  border-radius: 6px;
  border: 1px solid var(--ts-rule);
  background-color: color-mix(in srgb, var(--ts-bg-surface) 95%, transparent);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.42);
  color: var(--ts-ink-primary);
  color-scheme: var(--ts-color-scheme, dark);
  font-family: var(--ts-font-sans);
  overflow: hidden;
  box-sizing: border-box;
}

.ts-host-viewport.ts-rail-right > .ts-agent-hud {
  right: 68px;
  left: auto;
  width: min(388px, calc(100% - 82px));
}

.ts-agent-hud.is-collapsed {
  width: auto;
  right: 14px;
  left: auto;
  border-radius: 4px;
}

.ts-host-viewport.ts-rail-right > .ts-agent-hud.is-collapsed {
  right: 68px;
  left: auto;
}

.ts-agent-hud.is-running {
  border-color: color-mix(in srgb, var(--ts-state-run) 55%, var(--ts-rule));
}

.ts-hud-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 28px;
  padding: 0 11px;
  border: none;
  background: transparent;
  color: var(--ts-ink-primary);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.ts-hud-pill-mode {
  white-space: nowrap;
}

.ts-hud-expand-mark {
  color: var(--ts-ink-muted);
  font-family: var(--ts-font-mono);
}

.ts-hud-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 28px;
  padding: 4px 8px 4px 10px;
  border-bottom: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-elevated);
}

.ts-hud-head-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
}

.ts-hud-head-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.ts-hud-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 6px;
  background-color: var(--ts-ink-muted);
}

.ts-hud-dot.is-run { background-color: var(--ts-state-run); }
.ts-hud-dot.is-ok { background-color: var(--ts-state-ok); }
.ts-hud-dot.is-warn { background-color: var(--ts-state-wait); }
.ts-hud-dot.is-err { background-color: var(--ts-state-err); }

.ts-hud-mode {
  font-size: 11px;
  font-weight: 600;
  color: var(--ts-ink-primary);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-hud-chip {
  font-size: 10.5px;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.ts-hud-status {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-secondary);
  white-space: nowrap;
}

.ts-hud-status.is-run { color: var(--ts-state-run); border-color: color-mix(in srgb, var(--ts-state-run) 45%, var(--ts-rule)); }
.ts-hud-status.is-ok { color: var(--ts-ink-secondary); border-color: transparent; background-color: transparent; padding-left: 2px; padding-right: 2px; }
.ts-hud-status.is-warn { color: var(--ts-state-wait); border-color: color-mix(in srgb, var(--ts-state-wait) 45%, var(--ts-rule)); }
.ts-hud-status.is-err { color: var(--ts-state-err); border-color: color-mix(in srgb, var(--ts-state-err) 45%, var(--ts-rule)); }

.ts-hud-icon-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  padding: 0 5px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--ts-ink-secondary);
  font-size: 10.5px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.ts-hud-icon-btn .ts-svg svg {
  width: 11px;
  height: 11px;
}

.ts-hud-icon-btn:hover {
  background-color: var(--ts-bg-surface);
  border-color: var(--ts-rule);
  color: var(--ts-ink-primary);
}

.ts-hud-stage {
  width: 100%;
  border: none;
  background-color: var(--ts-bg-deep);
  color: var(--ts-ink-primary);
  text-align: left;
  padding: 9px 10px;
  cursor: pointer;
  display: block;
}

.ts-hud-stage:hover {
  background-color: color-mix(in srgb, var(--ts-bg-surface) 92%, var(--ts-bg-deep));
}

.ts-hud-stage-inner {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.ts-hud-cmd-line {
  display: flex;
  align-items: center;
  min-width: 0;
  font-size: 11.5px;
  line-height: 1.35;
}

.ts-hud-prompt {
  color: var(--ts-state-run);
  flex: 0 0 auto;
}

.ts-hud-cmd-text {
  color: var(--ts-ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.ts-hud-cursor {
  margin-left: 3px;
  color: var(--ts-state-run);
  flex: 0 0 auto;
}

@media (prefers-reduced-motion: no-preference) {
  .ts-hud-cursor {
    animation: ts-hud-blink 900ms steps(2, end) infinite;
  }
}

@keyframes ts-hud-blink {
  0%, 49% { opacity: 1; }
  50%, 100% { opacity: 0.2; }
}

.ts-hud-output-line {
  font-size: 10.5px;
  color: var(--ts-ink-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-hud-keycaps {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.ts-hud-keycap {
  display: inline-flex;
  align-items: center;
  min-height: 21px;
  padding: 0 7px;
  border-radius: 4px;
  border: 1px solid var(--ts-rule);
  border-bottom-width: 2px;
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.ts-hud-key-sep {
  font-size: 10.5px;
  color: var(--ts-ink-muted);
}

.ts-hud-meta-line {
  font-size: 11px;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-hud-scan-bar,
.ts-hud-radar-bar {
  position: relative;
  height: 3px;
  border-radius: 999px;
  background-color: var(--ts-rule-subtle);
  overflow: hidden;
}

.ts-hud-scan-pulse,
.ts-hud-radar-sweep {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 36%;
  border-radius: 999px;
  background-color: var(--ts-state-run);
}

.ts-hud-radar-bar.is-active .ts-hud-radar-sweep {
  background-color: var(--ts-state-wait);
}

@media (prefers-reduced-motion: no-preference) {
  .ts-hud-scan-pulse,
  .ts-hud-radar-bar.is-active .ts-hud-radar-sweep {
    animation: ts-hud-sweep 1.2s cubic-bezier(0.25, 1, 0.5, 1) infinite alternate;
  }
}

@keyframes ts-hud-sweep {
  0% { transform: translateX(0%); }
  100% { transform: translateX(178%); }
}

.ts-hud-flow-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 11px;
}

.ts-hud-flow-dir {
  color: var(--ts-state-ok);
  font-weight: 600;
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-hud-size {
  color: var(--ts-ink-muted);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-hud-trail {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-surface);
}

.ts-hud-trail-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 10px;
  border: none;
  border-bottom: 1px solid var(--ts-rule-subtle);
  background: transparent;
  color: var(--ts-ink-secondary);
  font-size: 10.5px;
  text-align: left;
  cursor: pointer;
}

.ts-hud-trail-row:last-child {
  border-bottom: none;
}

.ts-hud-trail-row:hover {
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
}

.ts-hud-trail-time { color: var(--ts-ink-muted); }
.ts-hud-trail-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ts-hud-trail-state.is-ok { color: var(--ts-state-ok); }
.ts-hud-trail-state.is-err { color: var(--ts-state-err); }
.ts-hud-trail-state.is-warn { color: var(--ts-state-wait); }

/* ==========================================================================
   Right Slide-Over Activity Timeline Drawer (.ts-timeline-drawer)
   ========================================================================== */
.ts-timeline-drawer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 68;
  width: min(448px, 100%);
  min-height: 0;
  max-height: 100%;
  display: flex;
  flex-direction: column;
  background-color: var(--ts-bg-surface);
  border-left: 1px solid var(--ts-rule);
  box-shadow: -12px 0 32px rgba(0, 0, 0, 0.36);
  color: var(--ts-ink-primary);
  color-scheme: var(--ts-color-scheme, dark);
  font-family: var(--ts-font-sans);
  box-sizing: border-box;
  overflow: hidden;
}

.ts-host-viewport.ts-agent-bar-visible > .ts-timeline-drawer {
  top: 32px;
}

.ts-host-viewport.ts-rail-right > .ts-timeline-drawer {
  right: 54px;
  width: min(448px, calc(100% - 54px));
}

.ts-overview > .ts-timeline-drawer {
  top: 46px;
  z-index: 1210;
}

@media (prefers-reduced-motion: no-preference) {
  .ts-timeline-drawer.is-open.is-entering {
    animation: ts-tl-drawer-in 180ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
  }
  .ts-timeline-drawer.is-open.is-entering .ts-tl-item,
  .ts-timeline-drawer.is-open.is-entering .ts-tl-burst {
    animation: ts-tl-item-in 150ms cubic-bezier(0.22, 1, 0.36, 1) var(--ts-tl-stagger, 0ms) both;
  }
  .ts-tl-detail {
    animation: ts-tl-item-in 150ms cubic-bezier(0.22, 1, 0.36, 1) both;
  }
}

@keyframes ts-tl-drawer-in {
  from { opacity: 0; transform: translateX(18px); }
  to { opacity: 1; transform: translateX(0); }
}

@keyframes ts-tl-item-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}

.ts-tl-head {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-elevated);
}

.ts-tl-title-wrap {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.ts-tl-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ts-ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-tl-count {
  font-size: 11px;
  color: var(--ts-ink-muted);
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--ts-rule-subtle);
  background-color: transparent;
}

.ts-tl-close {
  width: 26px;
  height: 24px;
  padding: 0;
}

.ts-tl-controls {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-canvas);
}

.ts-tl-ctrl-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.ts-tl-scope-group,
.ts-tl-filter-row {
  width: fit-content;
  max-width: 100%;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: none;
}

.ts-tl-scope-group::-webkit-scrollbar,
.ts-tl-filter-row::-webkit-scrollbar {
  display: none;
}

.ts-tl-filter-row .ts-home-filter {
  gap: 4px;
  padding: 0 8px;
}

.ts-tl-filter-count {
  font-size: 10px;
  color: var(--ts-ink-muted);
}

.ts-home-filter.is-active .ts-tl-filter-count {
  color: var(--ts-ink-secondary);
}

.ts-home-filter.is-err-filter.has-errors {
  color: var(--ts-state-err);
}

.ts-home-filter.is-err-filter.has-errors .ts-tl-filter-count {
  color: var(--ts-state-err);
  font-weight: 600;
}

.ts-tl-group-toggle,
.ts-tl-jump-top {
  height: 24px;
  padding: 0 8px;
  font-size: 11px;
  border-radius: 4px;
  flex: 0 0 auto;
}

.ts-tl-group-toggle.is-active {
  background-color: var(--ts-btn-primary-bg);
  border-color: color-mix(in srgb, var(--ts-state-run) 48%, var(--ts-rule));
  color: var(--ts-state-run);
}

.ts-tl-group-toggle:disabled {
  opacity: 0.45;
  cursor: default;
}

.ts-tl-close .ts-svg svg,
.ts-tl-jump-top .ts-svg svg {
  width: 12px;
  height: 12px;
}

.ts-approval-meta .ts-svg svg {
  width: 12.5px;
  height: 12.5px;
}

.ts-tl-select {
  width: 100%;
  height: 28px;
  padding: 0 8px;
  border-radius: 4px;
  border: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  box-sizing: border-box;
}

.ts-tl-search-box {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 4px 0 9px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--ts-input-border) 55%, var(--ts-rule));
  background-color: var(--ts-bg-surface);
  box-sizing: border-box;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.ts-tl-search-box:focus-within {
  border-color: var(--ts-focus);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ts-focus) 20%, transparent);
}

.ts-tl-search-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  border: none;
  background: transparent;
  color: var(--ts-ink-primary);
  font-family: var(--ts-font-sans);
  font-size: 12px;
  outline: none;
}

.ts-tl-search-input::placeholder {
  color: var(--ts-ink-muted);
}

.ts-tl-search-clear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--ts-ink-secondary);
  font-size: 14px;
  line-height: 1;
  flex: 0 0 auto;
  cursor: pointer;
}

.ts-tl-search-clear:hover {
  background-color: var(--ts-bg-elevated);
  color: var(--ts-ink-primary);
}

.ts-tl-list {
  --ts-scrollbar-thumb: color-mix(in srgb, var(--ts-ink-secondary) 62%, var(--ts-rule));
  --ts-scrollbar-track: transparent;
  flex: 1 1 0%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: var(--ts-scrollbar-thumb) var(--ts-scrollbar-track);
  padding: 0 10px 16px 12px;
  display: flex;
  flex-direction: column;
  gap: 0;
  outline: none;
}

@supports not (scrollbar-color: auto) {
  .ts-tl-list {
    scrollbar-width: auto;
  }
  .ts-tl-list::-webkit-scrollbar {
    width: 7px;
    height: 7px;
  }
  .ts-tl-list::-webkit-scrollbar-track {
    background: var(--ts-scrollbar-track);
  }
  .ts-tl-list::-webkit-scrollbar-thumb {
    background: var(--ts-scrollbar-thumb);
    border-radius: 999px;
  }
  .ts-tl-list::-webkit-scrollbar-thumb:hover {
    background: var(--ts-ink-secondary);
  }
}

.ts-tl-list:focus-visible {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ts-focus) 45%, transparent);
}

/* Never let Flexbox shrink timeline cards when overflow: hidden is set. */
.ts-tl-list > *,
.ts-tl-item,
.ts-tl-burst,
.ts-tl-date-sep,
.ts-tl-empty {
  flex: 0 0 auto;
}

.ts-tl-date-sep {
  position: sticky;
  top: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 4px 5px;
  margin-bottom: 1px;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--ts-ink-muted);
  background-color: color-mix(in srgb, var(--ts-bg-surface) 94%, var(--ts-bg-canvas));
  border-bottom: 1px solid var(--ts-rule-subtle);
}

.ts-tl-date-count {
  font-size: 10px;
  color: var(--ts-ink-muted);
  padding: 0 4px;
  border-radius: 4px;
  border: none;
  background-color: transparent;
}

.ts-tl-item,
.ts-tl-burst {
  border: none;
  border-bottom: 1px solid var(--ts-rule-subtle);
  border-radius: 0;
  background-color: transparent;
  overflow: hidden;
  transition: background-color 120ms ease;
}

.ts-tl-burst {
  background-color: color-mix(in srgb, var(--ts-bg-surface) 38%, transparent);
}

.ts-tl-item:hover,
.ts-tl-burst:hover {
  background-color: color-mix(in srgb, var(--ts-ink-primary) 3.5%, transparent);
}

.ts-tl-item.is-run {
  background-color: color-mix(in srgb, var(--ts-state-run) 5%, transparent);
}

.ts-tl-item.is-err {
  background-color: color-mix(in srgb, var(--ts-state-err) 7%, transparent);
}

.ts-tl-item.is-warn {
  background-color: color-mix(in srgb, var(--ts-state-wait) 5%, transparent);
}

.ts-tl-item.is-expanded,
.ts-tl-burst.is-expanded {
  background-color: color-mix(in srgb, var(--ts-bg-elevated) 55%, transparent);
}

.ts-tl-row,
.ts-tl-burst-head {
  width: 100%;
  min-height: 46px;
  padding: 8px 6px;
  border: none;
  background: transparent;
  color: var(--ts-ink-primary);
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
  box-sizing: border-box;
}

.ts-tl-row:hover,
.ts-tl-burst-head:hover {
  background-color: transparent;
}

.ts-tl-row-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.ts-tl-time {
  font-size: 10.5px;
  color: var(--ts-ink-muted);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-tl-kind {
  display: inline-flex;
  align-items: center;
  height: auto;
  padding: 0;
  border-radius: 0;
  border: none;
  background-color: transparent;
  color: var(--ts-ink-secondary);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-tl-kind.is-exec {
  color: var(--ts-state-run);
}

.ts-tl-kind.is-input,
.ts-tl-kind.is-signal {
  color: var(--ts-state-wait);
}

.ts-tl-spacer {
  flex: 1 1 auto;
  min-width: 0;
}

.ts-tl-dur-inline {
  font-size: 10px;
  color: var(--ts-ink-muted);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-tl-badge {
  display: inline-flex;
  align-items: center;
  height: 17px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--ts-rule-subtle);
  background-color: transparent;
  color: var(--ts-ink-secondary);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-tl-badge.is-ok { display: none; }
.ts-tl-badge.is-run { color: var(--ts-state-run); border-color: color-mix(in srgb, var(--ts-state-run) 42%, var(--ts-rule)); }
.ts-tl-badge.is-warn { color: var(--ts-state-wait); border-color: color-mix(in srgb, var(--ts-state-wait) 42%, var(--ts-rule)); }
.ts-tl-badge.is-err { color: var(--ts-state-err); border-color: color-mix(in srgb, var(--ts-state-err) 45%, var(--ts-rule)); background-color: color-mix(in srgb, var(--ts-state-err) 10%, transparent); }

.ts-tl-chevron {
  font-size: 10px;
  color: var(--ts-ink-muted);
  line-height: 1;
  flex: 0 0 auto;
}

.ts-tl-row-summary {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-family: var(--ts-font-mono);
  font-size: 12px;
  line-height: 1.38;
  color: var(--ts-ink-primary);
}

.ts-tl-row-summary.is-keycaps {
  flex-wrap: wrap;
  gap: 4px;
}

.ts-tl-prompt {
  color: var(--ts-state-run);
  font-weight: 600;
  flex: 0 0 auto;
}

.ts-tl-path-glyph {
  display: inline-flex;
  align-items: center;
  color: var(--ts-state-ok);
  flex: 0 0 auto;
}

.ts-tl-path-glyph .ts-svg svg,
.ts-hud-mode .ts-svg svg,
.ts-hud-pill-mode .ts-svg svg {
  width: 12px;
  height: 12px;
}

.ts-hud-mode,
.ts-hud-pill-mode {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.ts-tl-path-wrap {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-tl-path-dir {
  color: var(--ts-ink-muted);
}

.ts-tl-primary-text {
  color: var(--ts-ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.ts-tl-size-pill {
  font-size: 10px;
  color: var(--ts-ink-secondary);
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-surface);
  white-space: nowrap;
  flex: 0 0 auto;
}

.ts-tl-keycap {
  min-height: 19px;
  padding: 0 6px;
  font-size: 10.5px;
}

.ts-tl-row-output {
  font-size: 10.5px;
  line-height: 1.32;
  color: var(--ts-ink-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-tl-row-output.is-err {
  color: color-mix(in srgb, var(--ts-state-err) 90%, var(--ts-ink-primary));
}

.ts-tl-burst-summary {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.ts-tl-burst-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ts-ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-tl-burst-names {
  min-width: 0;
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--ts-ink-secondary);
}

.ts-tl-burst-children {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 6px 8px 8px 12px;
  border-top: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-deep);
}

.ts-tl-row-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  color: var(--ts-ink-muted);
  min-width: 0;
}

.ts-tl-meta-sep {
  flex: 0 0 auto;
  color: var(--ts-rule);
}

.ts-tl-row-meta > span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ts-tl-meta-space,
.ts-tl-meta-tool {
  margin-left: auto;
  flex: 0 0 auto;
}

.ts-tl-detail {
  padding: 8px 10px 10px;
  border-top: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-deep);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ts-tl-detail-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  gap: 8px;
  font-size: 11px;
  align-items: start;
}

.ts-tl-detail-key {
  color: var(--ts-ink-muted);
}

.ts-tl-detail-val {
  color: var(--ts-ink-primary);
  word-break: break-all;
}

.ts-tl-code-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 2px;
}

.ts-tl-code-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--ts-ink-muted);
}

.ts-tl-copy-btn {
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-surface);
  color: var(--ts-ink-secondary);
  font-size: 10px;
  cursor: pointer;
}

.ts-tl-copy-btn:hover {
  color: var(--ts-ink-primary);
  border-color: var(--ts-input-border);
}

.ts-tl-pre {
  margin: 0;
  padding: 6px 8px;
  border-radius: 4px;
  border: 1px solid var(--ts-rule-subtle);
  background-color: var(--ts-bg-canvas);
  color: var(--ts-ink-primary);
  font-size: 10.5px;
  line-height: 1.45;
  max-height: 150px;
  overflow: auto;
  overscroll-behavior: contain;
  white-space: pre-wrap;
  word-break: break-all;
}

.ts-tl-empty {
  padding: 28px 12px;
  text-align: center;
  font-size: 12px;
  color: var(--ts-ink-muted);
}

.ts-tl-footer {
  flex: 0 0 auto;
  padding: 7px 12px;
  border-top: 1px solid var(--ts-rule);
  background-color: var(--ts-bg-canvas);
  font-size: 10.5px;
  color: var(--ts-ink-muted);
}

/* Honor Tabby's own Accessibility -> Animations toggle alongside OS prefers-reduced-motion. */
body.no-animations [class*="ts-"] {
  transition-duration: 0ms !important;
}

body.no-animations .ts-agent-aurora *,
body.no-animations .ts-agent-aurora *::before,
body.no-animations .ts-agent-aurora *::after,
body.no-animations .ts-agent-bar::after,
body.no-animations .ts-agent-manip-cue::after,
body.no-animations .ts-hud-cursor,
body.no-animations .ts-hud-scan-pulse,
body.no-animations .ts-hud-radar-sweep,
body.no-animations .ts-timeline-drawer.is-open,
body.no-animations .ts-timeline-drawer.is-open .ts-tl-item,
body.no-animations .ts-timeline-drawer.is-open .ts-tl-burst,
body.no-animations .ts-tl-detail,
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
