import { fingerprint, resolve } from './fingerprint';
import { shieldOf } from './shield';
import { css } from './style';
import { keepOnTop } from './topLayer';
import type { Fingerprint, Note, NoteId, NotesPorts } from './types';

/**
 * The notes layer: a rail of controls at the host's launcher, a highlight on the element under the pointer, a box for a
 * note's text at its element, and a numbered pin on the element of each note not yet sent that was made on the page now
 * shown.
 *
 * Inactive, the layer draws and runs nothing; the shield checks each press against the launchers the host named.
 * Active, it hit-tests the pointer once a frame and places pins again only on a scroll in any container, a resize, a
 * mutation, or the end of a transition or animation. The shield keeps every press, key and focus change it takes from
 * the page (see `shield.ts`).
 */

export type NotesLayer = {
  readonly active: boolean;
  activate(): void;
  deactivate(): void;
  toggle(): void;
  /** Calls `listener` with the active state each time it changes, until the returned function is called. */
  follow(listener: (active: boolean) => void): () => void;
  /**
   * Names `element`, the host's button, as a launcher: a press on it toggles the layer and is kept from the rest of the
   * page, and the rail is drawn at it. Returns the function that unnames it.
   */
  launcher(element: Element): () => void;
  unmount(): void;
};

const HOST_TAG = 'window-shell-notes';
const GAP = 8;
const EDGE = 8;

const ARROW_UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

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

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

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
  const button = (className: string, label: string, icon: string): HTMLButtonElement => {
    const node = element('button', className);
    node.type = 'button';
    node.setAttribute('aria-label', label);
    node.title = label;
    node.innerHTML = icon;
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
  const save = button('save', labels.save, ARROW_UP);
  const failure = element('p', 'failure');
  failure.setAttribute('role', 'alert');
  failure.hidden = true;
  failure.textContent = labels.saveFailed;
  row.append(field, save);
  box.append(row, failure);
  const rail = element('div', 'rail');
  rail.setAttribute('role', 'toolbar');
  const close = button('close', labels.close, CROSS);
  rail.append(close);
  root.append(highlight, pins, box, rail);

  const launchers = new Set<Element>();
  const followers = new Set<(active: boolean) => void>();
  let pressed: Element | null = null;
  let active = false;
  let notes: readonly Note[] = [];
  const anchors = new Map<NoteId, Anchor | null>();
  const pinOf = new Map<NoteId, HTMLButtonElement>();
  let open: Box | null = null;
  let saving = false;
  let pointer: { x: number; y: number } | null = null;
  let hoverFrame = 0;
  let layoutFrame = 0;
  let session: { controller: AbortController; mutations: MutationObserver; resizes: ResizeObserver; stop: () => void } | null = null;

  const shield = shieldOf(view);
  const detach = shield.attach({
    host: () => (active ? host : null),
    launchers,
    picking: () => active,
    pick: (event) => pick(event.clientX, event.clientY),
    escape: () => deactivate(),
    toggle: (launcher) => {
      pressed = launcher;
      toggle();
    },
  });

  const inLayer = (node: Element) => node === host;

  const hitTest = (x: number, y: number): Element | null => {
    const hit = doc.elementFromPoint(x, y);
    return hit && !inLayer(hit) && hit !== doc.documentElement && hit !== doc.body ? hit : null;
  };

  const anchorElement = (target: Element): Anchor => {
    session?.resizes.observe(target);
    return { element: target, clips: clipsOf(target) };
  };

  /** The notes made on the page now shown. */
  const shown = (): readonly Note[] => {
    const page = ports.page();
    return notes.filter((note) => note.page === page);
  };

  /** Finds again the element of each shown note whose element is unknown or gone. */
  const resolveAnchors = (current: readonly Note[]) => {
    for (const note of current) {
      const anchor = anchors.get(note.id);
      if (anchor?.element.isConnected) continue;
      if (anchor) session?.resizes.unobserve(anchor.element);
      const found = resolve(note.target, doc, inLayer);
      anchors.set(note.id, found ? anchorElement(found) : null);
    }
  };

  const placeBox = () => {
    if (!open) return;
    const anchor = open.kind === 'new' ? open.element : anchors.get(open.id)?.element;
    const rect = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    const left = rect ? rect.left : (view.innerWidth - width) / 2;
    const below = rect ? rect.bottom + GAP : (view.innerHeight - height) / 2;
    const top = rect && below + height > view.innerHeight - EDGE ? rect.top - GAP - height : below;
    place(box, clamp(left, EDGE, view.innerWidth - width - EDGE), clamp(top, EDGE, view.innerHeight - height - EDGE));
  };

  /** The launcher the rail is drawn at: the one last pressed, else the first one shown. */
  const railLauncher = (): Element | null => {
    if (pressed?.isConnected && launchers.has(pressed)) return pressed;
    for (const launcher of launchers) if (launcher.isConnected && launcher.getClientRects().length) return launcher;
    return null;
  };

  /**
   * Draws the rail beside its launcher, away from the window edge the launcher is nearest: below a launcher in a title
   * bar, above one in a bottom bar, beside one in a side bar.
   */
  const placeRail = () => {
    const launcher = railLauncher();
    const at = launcher?.getBoundingClientRect() ?? new DOMRect(view.innerWidth - EDGE, view.innerHeight - EDGE, 0, 0);
    const room = { below: at.top, above: view.innerHeight - at.bottom, after: at.left, before: view.innerWidth - at.right };
    const side = (Object.keys(room) as (keyof typeof room)[]).reduce((best, next) => (room[next] < room[best] ? next : best));
    rail.dataset.axis = side === 'above' || side === 'below' ? 'row' : 'column';
    const width = rail.offsetWidth;
    const height = rail.offsetHeight;
    const x = side === 'before' ? at.left - GAP - width : side === 'after' ? at.right + GAP : at.left;
    const y = side === 'above' ? at.top - GAP - height : side === 'below' ? at.bottom + GAP : at.top;
    place(rail, clamp(x, EDGE, view.innerWidth - width - EDGE), clamp(y, EDGE, view.innerHeight - height - EDGE));
  };

  const placePins = () => {
    const current = shown();
    resolveAnchors(current);
    const visible = new Set<NoteId>();
    for (const note of current) {
      const anchor = anchors.get(note.id);
      const rect = anchor ? visibleRect(anchor, view) : null;
      if (!rect) continue;
      const pin = pinOf.get(note.id)!;
      place(pin, rect.right, rect.top);
      pin.setAttribute('aria-current', String(open?.kind === 'edit' && open.id === note.id));
      visible.add(note.id);
    }
    for (const [id, pin] of pinOf) pin.hidden = !visible.has(id);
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

  const layout = () => {
    layoutFrame = 0;
    if (!active) return;
    placePins();
    placeBox();
    placeRail();
    hover();
  };
  const scheduleLayout = () => {
    if (active && !layoutFrame) layoutFrame = view.requestAnimationFrame(layout);
  };

  /** Numbers each note by its place among all the notes not yet sent. */
  const renderPins = () => {
    const ids = new Set(notes.map((note) => note.id));
    for (const [id, pin] of pinOf) {
      if (ids.has(id)) continue;
      pin.remove();
      pinOf.delete(id);
      const anchor = anchors.get(id);
      if (anchor) session?.resizes.unobserve(anchor.element);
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
    shield.returnFocus(host);
    placePins();
  };

  const pick = (x: number, y: number) => {
    const target = hitTest(x, y);
    if (target) showBox({ kind: 'new', element: target, target: fingerprint(target) }, '');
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
        page: ports.page(), text, target: current.target, context: ports.describe?.(current.element) ?? {},
      })
      : await ports.notes.edit(current.id, text);
    if (open !== current) return;
    if (result.ok) {
      if (current.kind === 'new' && current.element.isConnected && !anchors.get(result.value.id)) {
        anchors.set(result.value.id, anchorElement(current.element));
      }
      closeBox();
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
  close.addEventListener('click', () => deactivate());
  /** A press on the layer takes no focus, except in the note's field. */
  root.addEventListener('mousedown', (event) => {
    if (event.target !== field) event.preventDefault();
  });

  const announce = () => followers.forEach((listener) => listener(active));

  function activate() {
    if (active) return;
    active = true;
    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    view.addEventListener('pointermove', (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      if (!hoverFrame) hoverFrame = view.requestAnimationFrame(hover);
    }, options);
    for (const type of ['scroll', 'transitionend', 'transitioncancel', 'animationend']) {
      doc.addEventListener(type, scheduleLayout, { ...options, capture: true });
    }
    view.addEventListener('resize', scheduleLayout, options);
    const mutations = new MutationObserver(scheduleLayout);
    mutations.observe(doc.body, { subtree: true, childList: true, attributes: true, characterData: true });
    const resizes = new ResizeObserver(scheduleLayout);
    resizes.observe(doc.documentElement);
    let followed = false;
    const stopFollowing = ports.notes.follow((next) => {
      followed = true;
      receive(next);
    });
    const stopTop = keepOnTop(host);
    session = {
      controller, mutations, resizes,
      stop: () => {
        stopFollowing();
        stopTop();
      },
    };
    for (const launcher of launchers) resizes.observe(launcher);
    placeRail();
    void ports.notes.list().then((result) => {
      if (result.ok && !followed && !controller.signal.aborted) receive(result.value);
    });
    announce();
  }

  function deactivate() {
    if (!active) return;
    closeBox();
    active = false;
    if (session) {
      session.controller.abort();
      session.mutations.disconnect();
      session.resizes.disconnect();
      session.stop();
      session = null;
    }
    view.cancelAnimationFrame(hoverFrame);
    view.cancelAnimationFrame(layoutFrame);
    hoverFrame = 0;
    layoutFrame = 0;
    pointer = null;
    pressed = null;
    highlight.hidden = true;
    anchors.clear();
    announce();
  }

  function toggle() {
    if (active) deactivate();
    else activate();
  }

  return {
    get active() {
      return active;
    },
    activate,
    deactivate,
    toggle,
    follow(listener) {
      followers.add(listener);
      return () => { followers.delete(listener); };
    },
    launcher(target) {
      launchers.add(target);
      session?.resizes.observe(target);
      scheduleLayout();
      return () => {
        launchers.delete(target);
        session?.resizes.unobserve(target);
        if (pressed === target) pressed = null;
        scheduleLayout();
      };
    },
    unmount() {
      deactivate();
      detach();
      followers.clear();
      launchers.clear();
    },
  };
}
