/**
 * The layer's stylesheet, adopted by its shadow root. It is a module rather than a CSS file so every host's bundler
 * takes it as it is. Colours and sizes read the shell's tokens, which the page's custom properties carry into the
 * shadow root, with values of their own for a page without them.
 */
export const css = String.raw`
:host {
  all: initial;
  --notes-accent: var(--accent, #3b82f6);
  --notes-surface: var(--surface-chrome, #222);
  --notes-text: var(--text-primary, #e6edf3);
  --notes-border: var(--border-default, rgba(255, 255, 255, 0.1));
  --notes-shadow: var(--shadow-lift, 0 18px 40px rgba(0, 0, 0, 0.44));
  --notes-radius: var(--radius-lg, 10px);
  font-family: var(--font-ui, system-ui, -apple-system, sans-serif);
  font-size: var(--text-md, 13px);
  color: var(--notes-text);
}

[hidden] { display: none !important; }

.highlight {
  position: fixed;
  top: 0;
  left: 0;
  pointer-events: none;
  box-sizing: border-box;
  border: 1px solid var(--notes-accent);
  background: color-mix(in srgb, var(--notes-accent) 18%, transparent);
  border-radius: 2px;
}

.pin {
  position: fixed;
  top: 0;
  left: 0;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  margin: -10px 0 0 -10px;
  box-sizing: border-box;
  border: 0;
  border-radius: 10px;
  background: var(--notes-accent);
  color: #fff;
  font: inherit;
  font-size: var(--text-xs, 11px);
  font-weight: 600;
  line-height: 20px;
  cursor: pointer;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
}

.pin[aria-current='true'] { outline: 2px solid var(--notes-text); outline-offset: 1px; }

.box {
  position: fixed;
  top: 0;
  left: 0;
  width: 260px;
  box-sizing: border-box;
  padding: var(--space-1, 4px);
  border: 1px solid var(--notes-border);
  border-radius: var(--notes-radius);
  background: var(--notes-surface);
  box-shadow: var(--notes-shadow);
}

.row { display: flex; align-items: flex-end; gap: var(--space-1, 4px); }

textarea {
  flex: 1;
  min-inline-size: 0;
  max-block-size: 12rem;
  border: 0;
  padding: var(--space-1, 4px);
  background: transparent;
  color: inherit;
  font: inherit;
  resize: none;
  field-sizing: content;
}

textarea:focus { outline: none; }

button { font: inherit; color: inherit; }

.save {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: var(--notes-accent);
  color: #fff;
  cursor: pointer;
}

.save:disabled { opacity: 0.4; cursor: default; }

.failure {
  margin: var(--space-1, 4px);
  color: var(--danger, #f87171);
  font-size: var(--text-sm, 12px);
}

.rail {
  position: fixed;
  top: 0;
  left: 0;
  display: flex;
  gap: var(--space-1, 4px);
  padding: var(--space-1, 4px);
  border: 1px solid var(--notes-border);
  border-radius: var(--notes-radius);
  background: var(--notes-surface);
  box-shadow: var(--notes-shadow);
}

.rail[data-axis='column'] { flex-direction: column; }

.close {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-md, 6px);
  background: transparent;
  cursor: pointer;
}

.close:hover { background: var(--surface-hover, rgba(255, 255, 255, 0.06)); }

svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
`;
