import { fingerprint, resolve } from './fingerprint';
import { createShield } from './shield';
import { css } from './style';
import { keepOnTop } from './topLayer';
import type { Fingerprint, Note, NoteId, NotesPorts } from './types';

/**
 * The notes layer: a launcher over the page that turns on picking, a highlight on the element under the pointer, a box
 * for a note's text at its element, and a numbered pin on the element of each note not yet sent.
 *
 * Inactive, the layer shows only its launcher and listens only on it. Active, it hit-tests the pointer once a frame,
 * places pins again only when the page's layout may have changed, and keeps every press, key and focus change it
 * takes from the page (see `shield.ts`).
 */

export type NotesLayer = {
  readonly active: boolean;
  activate(): void;
  deactivate(): void;
  /** Shows or hides the launcher; hiding it deactivates the layer. */
  setLauncherShown(shown: boolean): void;
  unmount(): void;
};

const HOST_TAG = 'window-shell-notes';
const GAP = 8;
const EDGE = 8;

const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const ARROW_UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';

type Anchor = {
  readonly element: Element;
  /** The element's ancestors that clip it, found when it is resolved. */
  readonly clips: readonly Element[];
};

/** The note box: a new note on an element, or an existing note. */
type Box =
  | { readonly kind: 'new'; readonly element: Element; readonly target: Fingerprint }
  | { readonly kind: 'edit'; readonly id: NoteId };

type Rect = { left: number; top: number; right: number; bottom: number };

function clipsOf(element: Element): Element[] {
  const view = element.ownerDocument.defaultView!;
  const clips: Element[] = [];
  for (let parent = element.parentElement; parent && parent !== element.ownerDocument.documentElement; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent);
    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') clips.push(parent);
  }
  return clips;
}

/** The part of `anchor`'s element that its clipping ancestors and the viewport leave visible, or null. */
function visibleRect(anchor: Anchor, view: Window): Rect | null {
  const box = anchor.element.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return null;
  const rect: Rect = { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
  const clip = (other: Rect) => {
    rect.left = Math.max(rect.left, other.left);
    rect.top = Math.max(rect.top, other.top);
    rect.right = Math.min(rect.right, other.right);
    rect.bottom = Math.min(rect.bottom, other.bottom);
  };
  for (const parent of anchor.clips) clip(parent.getBoundingClientRect());
  clip({ left: 0, top: 0, right: view.innerWidth, bottom: view.innerHeight });
  return rect.right > rect.left && rect.bottom > rect.top ? rect : null;
}

function place(node: HTMLElement, x: number, y: number): void {
  node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

export function mountNotes(ports: NotesPorts, doc: Document = document): NotesLayer {
  const view = doc.defaultView!;
  const { labels } = ports;
  const host = doc.createElement(HOST_TAG);
  const root = host.attachShadow({ mode: 'open' });
  const sheet = new view.CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets = [sheet];

  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    return node;
  };
  const highlight = element('div', 'highlight');
  highlight.hidden = true;
  const pins = element('div', 'pins');
  const box = element('div', 'box');
  box.hidden = true;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', labels.note);
  const row = element('div', 'row');
  const field = element('textarea', 'field');
  field.rows = 1;
  field.setAttribute('aria-label', labels.note);
  field.placeholder = labels.note;
  const save = element('button', 'save');
  save.type = 'button';
  save.setAttribute('aria-label', labels.save);
  save.title = labels.save;
  save.innerHTML = ARROW_UP;
  const failure = element('p', 'failure');
  failure.setAttribute('role', 'alert');
  failure.hidden = true;
  failure.textContent = labels.saveFailed;
  row.append(field, save);
  box.append(row, failure);
  const launcher = element('button', 'launcher');
  launcher.type = 'button';
  launcher.setAttribute('aria-label', labels.launcher);
  launcher.setAttribute('aria-pressed', 'false');
  launcher.title = labels.launcher;
  launcher.innerHTML = PENCIL;
  pins.hidden = true;
  root.append(highlight, pins, box, launcher);

  let active = false;
  let overLauncher = false;
  let notes: readonly Note[] = [];
  const anchors = new Map<NoteId, Anchor | null>();
  const pinOf = new Map<NoteId, HTMLButtonElement>();
  let open: Box | null = null;
  let saving = false;
  let pointer: { x: number; y: number } | null = null;
  let hoverFrame = 0;
  let layoutFrame = 0;
  let stopFollowing: (() => void) | null = null;
  let session: AbortController | null = null;
  let mutations: MutationObserver | null = null;
  let resizes: ResizeObserver | null = null;

  const shield = createShield(host, { pick: (event) => pick(event.clientX, event.clientY), escape: () => deactivate() });
  const stopTop = keepOnTop(host);

  const inLayer = (node: Element) => node === host || host.contains(node);

  const hitTest = (x: number, y: number): Element | null => {
    const hit = doc.elementFromPoint(x, y);
    return hit && !inLayer(hit) && hit !== doc.documentElement && hit !== doc.body ? hit : null;
  };

  const anchorOf = (id: NoteId): Anchor | null => anchors.get(id) ?? null;

  const anchorElement = (target: Element): Anchor => {
    const anchor = { element: target, clips: clipsOf(target) };
    resizes?.observe(target);
    return anchor;
  };

  /** Finds again the element of each note whose element is unknown or gone. */
  const resolveAnchors = () => {
    for (const note of notes) {
      const anchor = anchors.get(note.id);
      if (anchor?.element.isConnected) continue;
      if (anchor) resizes?.unobserve(anchor.element);
      const found = resolve(note.target, doc, inLayer);
      anchors.set(note.id, found ? anchorElement(found) : null);
    }
  };

  const placeBox = () => {
    if (!open) return;
    const anchor = open.kind === 'new' ? { element: open.element, clips: [] } : anchorOf(open.id);
    const rect = anchor && anchor.element.isConnected ? anchor.element.getBoundingClientRect() : null;
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    const left = rect ? rect.left : (view.innerWidth - width) / 2;
    const below = rect ? rect.bottom + GAP : (view.innerHeight - height) / 2;
    const top = rect && below + height > view.innerHeight - EDGE ? rect.top - GAP - height : below;
    place(box,
      Math.max(EDGE, Math.min(left, view.innerWidth - width - EDGE)),
      Math.max(EDGE, Math.min(top, view.innerHeight - height - EDGE)));
  };

  const placePins = () => {
    for (const note of notes) {
      const pin = pinOf.get(note.id)!;
      const anchor = anchorOf(note.id);
      const rect = anchor ? visibleRect(anchor, view) : null;
      pin.hidden = rect === null;
      if (rect) place(pin, rect.right, rect.top);
      pin.setAttribute('aria-current', String(open?.kind === 'edit' && open.id === note.id));
    }
  };

  const layout = () => {
    layoutFrame = 0;
    if (!active) return;
    resolveAnchors();
    placePins();
    placeBox();
    hover();
  };
  const scheduleLayout = () => {
    if (active && !layoutFrame) layoutFrame = view.requestAnimationFrame(layout);
  };

  const hover = () => {
    hoverFrame = 0;
    const target = active && pointer ? hitTest(pointer.x, pointer.y) : null;
    highlight.hidden = target === null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    highlight.style.width = `${rect.width}px`;
    highlight.style.height = `${rect.height}px`;
    place(highlight, rect.left, rect.top);
  };

  const renderPins = () => {
    const ids = new Set(notes.map((note) => note.id));
    for (const [id, pin] of pinOf) {
      if (ids.has(id)) continue;
      pin.remove();
      pinOf.delete(id);
      const anchor = anchors.get(id);
      if (anchor) resizes?.unobserve(anchor.element);
      anchors.delete(id);
    }
    notes.forEach((note, index) => {
      let pin = pinOf.get(note.id);
      if (!pin) {
        pin = element('button', 'pin');
        pin.type = 'button';
        pin.hidden = true;
        pin.addEventListener('click', () => openEdit(note.id));
        pinOf.set(note.id, pin);
      }
      pin.textContent = String(index + 1);
      pin.setAttribute('aria-label', labels.pin(index + 1));
      pins.append(pin);
    });
    if (open?.kind === 'edit' && !ids.has(open.id)) closeBox();
  };

  const receive = (next: readonly Note[]) => {
    notes = next;
    renderPins();
    resolveAnchors();
    placePins();
  };

  const showBox = (next: Box, text: string) => {
    open = next;
    saving = false;
    field.disabled = false;
    field.value = text;
    failure.hidden = true;
    save.disabled = !text.trim();
    box.hidden = false;
    placeBox();
    placePins();
    field.focus({ preventScroll: true });
    field.setSelectionRange(text.length, text.length);
  };

  const closeBox = () => {
    if (!open) return;
    open = null;
    saving = false;
    box.hidden = true;
    shield.returnFocus();
    placePins();
  };

  const pick = (x: number, y: number) => {
    const target = hitTest(x, y);
    if (!target) return;
    showBox({ kind: 'new', element: target, target: fingerprint(target) }, '');
  };

  const openEdit = (id: NoteId) => {
    const note = notes.find((candidate) => candidate.id === id);
    if (active && note) showBox({ kind: 'edit', id }, note.text);
  };

  const commit = async () => {
    const current = open;
    const text = field.value.trim();
    if (!current || saving || !text) return;
    saving = true;
    field.disabled = true;
    save.disabled = true;
    failure.hidden = true;
    const result = current.kind === 'new'
      ? await ports.notes.create({
        text, target: current.target, context: ports.describe?.(current.element) ?? {},
      })
      : await ports.notes.edit(current.id, text);
    if (open !== current) return;
    if (result.ok) {
      if (current.kind === 'new' && current.element.isConnected && !anchors.get(result.value.id)) {
        anchors.set(result.value.id, anchorElement(current.element));
      }
      closeBox();
      placePins();
      return;
    }
    saving = false;
    field.disabled = false;
    save.disabled = false;
    failure.hidden = false;
    field.focus({ preventScroll: true });
  };

  field.addEventListener('input', () => { save.disabled = saving || !field.value.trim(); });
  field.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeBox();
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void commit();
    }
  });
  save.addEventListener('click', () => void commit());
  /** A press on the layer takes no focus, except in the note's field. */
  root.addEventListener('mousedown', (event) => {
    if (event.target !== field) event.preventDefault();
  });
  launcher.addEventListener('click', () => (active ? deactivate() : activate()));
  launcher.addEventListener('pointerenter', () => {
    overLauncher = true;
    shield.install();
  });
  launcher.addEventListener('pointerleave', () => {
    overLauncher = false;
    if (!active) shield.uninstall();
  });

  function activate() {
    if (active || launcher.hidden) return;
    active = true;
    launcher.setAttribute('aria-pressed', 'true');
    shield.install();
    shield.picking = true;
    pins.hidden = false;
    session = new AbortController();
    const options = { passive: true, signal: session.signal };
    view.addEventListener('pointermove', (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (!hoverFrame) hoverFrame = view.requestAnimationFrame(hover);
    }, options);
    doc.addEventListener('scroll', scheduleLayout, { ...options, capture: true });
    view.addEventListener('resize', scheduleLayout, options);
    mutations = new MutationObserver(scheduleLayout);
    mutations.observe(doc.body, { subtree: true, childList: true, attributes: true, characterData: true });
    resizes = new ResizeObserver(scheduleLayout);
    resizes.observe(doc.documentElement);
    let followed = false;
    stopFollowing = ports.notes.follow((next) => {
      followed = true;
      receive(next);
    });
    const listing = session.signal;
    void ports.notes.list().then((result) => {
      if (result.ok && !followed && !listing.aborted) receive(result.value);
    });
  }

  function deactivate() {
    if (!active) return;
    closeBox();
    active = false;
    launcher.setAttribute('aria-pressed', 'false');
    if (overLauncher) shield.picking = false;
    else shield.uninstall();
    session?.abort();
    session = null;
    mutations?.disconnect();
    mutations = null;
    resizes?.disconnect();
    resizes = null;
    stopFollowing?.();
    stopFollowing = null;
    view.cancelAnimationFrame(hoverFrame);
    view.cancelAnimationFrame(layoutFrame);
    hoverFrame = 0;
    layoutFrame = 0;
    pointer = null;
    highlight.hidden = true;
    pins.hidden = true;
    anchors.clear();
  }

  return {
    get active() {
      return active;
    },
    activate,
    deactivate,
    setLauncherShown(shown) {
      if (!shown) deactivate();
      launcher.hidden = !shown;
      if (!shown) {
        overLauncher = false;
        shield.uninstall();
      }
    },
    unmount() {
      deactivate();
      shield.uninstall();
      stopTop();
    },
  };
}
