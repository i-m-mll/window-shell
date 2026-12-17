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

.cover { position: fixed; inset: 0; cursor: crosshair; }

.area {
  position: fixed;
  top: 0;
  left: 0;
  pointer-events: none;
  box-sizing: border-box;
  border: 1.5px solid var(--notes-accent);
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

.pin[data-unsaved] { background: var(--notes-surface); color: var(--notes-text); box-shadow: inset 0 0 0 1.5px var(--danger, #f87171); }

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

.add-picture, .delete {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-md, 6px);
  background: transparent;
  cursor: pointer;
}

.add-picture:hover, .delete:hover { background: var(--surface-hover, rgba(255, 255, 255, 0.06)); }

.picture { position: relative; width: fit-content; margin: var(--space-1, 4px); }

.preview { display: block; max-width: 100%; max-height: 160px; border-radius: var(--radius-md, 6px); }

.remove-picture {
  position: absolute;
  top: 4px;
  right: 4px;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: var(--notes-surface);
  cursor: pointer;
}

.remove-picture svg { width: 12px; height: 12px; }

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

.close, .take-picture, .list-control, .send-control {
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

.close:hover, .take-picture:hover, .list-control:hover, .send-control:hover { background: var(--surface-hover, rgba(255, 255, 255, 0.06)); }

.take-picture[aria-pressed='true'], .list-control[aria-expanded='true'], .send-control[aria-expanded='true'] { background: var(--surface-active, rgba(255, 255, 255, 0.1)); }

.send-control:disabled { opacity: 0.4; cursor: default; }

.send-control[data-refused] { color: var(--danger, #f87171); }

.send-failure { align-self: center; margin: 0 var(--space-1, 4px); color: var(--danger, #f87171); font-size: var(--text-sm, 12px); }

.panel, .menu {
  position: fixed;
  top: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 280px;
  max-height: 50vh;
  overflow: auto;
  padding: var(--space-1, 4px);
  border: 1px solid var(--notes-border);
  border-radius: var(--notes-radius);
  background: var(--notes-surface);
  box-shadow: var(--notes-shadow);
}

.menu { width: auto; min-width: 160px; }

.item { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1, 4px); }

.choose, .destination {
  flex: 1;
  display: flex;
  gap: var(--space-2, 8px);
  min-width: 0;
  padding: var(--space-1, 4px) var(--space-2, 8px);
  border: 0;
  border-radius: var(--radius-md, 6px);
  background: transparent;
  text-align: start;
  cursor: pointer;
}

.choose:hover, .destination:hover { background: var(--surface-hover, rgba(255, 255, 255, 0.06)); }

.number { flex: none; font-weight: 600; color: var(--notes-accent); }

.text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.unsaved { flex-basis: 100%; padding: 0 var(--space-2, 8px) var(--space-1, 4px); color: var(--danger, #f87171); font-size: var(--text-sm, 12px); }

svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
`;
