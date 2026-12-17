import { containerOf, fingerprint, resolve } from './fingerprint';
import { shieldOf } from './shield';
import { createNotesStore, RETRY_DELAYS, type RetryDelays, type StoreNote } from './store';
import { css } from './style';
import { keepOnTop } from './topLayer';
import { REGION_DECIMALS, type Destination, type Fingerprint, type NoteId, type NotesPorts, type PortError, type Region, type SendProblems } from './types';

/**
 * The notes layer: a rail of controls at the host's launcher, a highlight on the element under the pointer, a box for a
 * note's text and picture at its area, a numbered pin on the area of each note not yet sent that was made on the page
 * now shown, the list of every note not yet sent, and the Send menu. A note's area is its element's visible rectangle,
 * narrowed by its region when it has one.
 *
 * Take Picture arms one drag: a transparent cover in the layer takes the press, so the page sees none of it and keeps
 * its open menus and popovers. On release the dragged area is pictured before the box opens at it, and the note is on
 * the smallest element containing the area, with the area as its region.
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
  /**
   * Activates the layer if needed and arms Take Picture: the next drag on the page pictures its area and opens a note
   * box there. Does nothing when the host gave no `capture`.
   */
  takePicture(): void;
  /** How many notes have a change the host has not yet taken. */
  readonly pending: number;
  unmount(): void;
};

export type NotesOptions = {
  readonly document?: Document;
  /** When writes the host did not take are tried again. */
  readonly retry?: RetryDelays;
};

const HOST_TAG = 'window-shell-notes';
const GAP = 8;
const EDGE = 8;

const ARROW_UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
const LIST = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/>'
  + '<path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/></svg>';
const SEND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>';
const CAMERA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0'
  + ' 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/></svg>';
const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/>'
  + '<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
/** How long a chosen note's element is waited for on the page just opened before its box opens without it. */
const SEEK_TIME = 1000;
/** The least width and height, in CSS pixels, of a dragged area that is pictured. */
const MIN_DRAG = 8;
const REGION_SCALE = 10 ** REGION_DECIMALS;

type Anchor = {
  readonly element: Element;
  /** The element's ancestors that clip it, found when it is resolved. */
  readonly clips: readonly Element[];
};

/**
 * The note box: a new note on an element, or an existing note. `picture` is the picture the box shows; for an
 * existing note it is undefined until the box's picture is changed.
 */
type Box =
  | {
    readonly kind: 'new';
    readonly anchor: Anchor;
    readonly target: Fingerprint;
    readonly region: Region | undefined;
    picture: Blob | null;
  }
  | { readonly kind: 'edit'; readonly id: NoteId; picture: Blob | null | undefined };

type Side = 'above' | 'below' | 'before' | 'after';

type Rect = { left: number; top: number; right: number; bottom: number };

type Point = { readonly x: number; readonly y: number };

/** A drag over the page while Take Picture is armed, from where it was pressed to where the pointer is. */
type Drag = { readonly from: Point; to: Point };

/** `box` narrowed to `region`, given as fractions of it. */
function narrow(box: Rect, region: Region | undefined): Rect {
  if (!region) return box;
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const left = box.left + region.x * width;
  const top = box.top + region.y * height;
  return { left, top, right: left + region.width * width, bottom: top + region.height * height };
}

const rectOf = (element: Element): Rect => {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
};

const roundFraction = (value: number) => Math.round(clamp(value, 0, 1) * REGION_SCALE) / REGION_SCALE;

/** `area` as fractions of `box`, or undefined when no part of it is inside `box`. */
function fractionsOf(area: Region, box: DOMRect): Region | undefined {
  if (box.width <= 0 || box.height <= 0) return undefined;
  const left = roundFraction((area.x - box.left) / box.width);
  const top = roundFraction((area.y - box.top) / box.height);
  const width = roundFraction((area.x + area.width - box.left) / box.width - left);
  const height = roundFraction((area.y + area.height - box.top) / box.height - top);
  return width > 0 && height > 0 ? { x: left, y: top, width, height } : undefined;
}

function clipsOf(element: Element): Element[] {
  const view = element.ownerDocument.defaultView!;
  const clips: Element[] = [];
  for (let parent = element.parentElement; parent && parent !== element.ownerDocument.documentElement; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent);
    if (style.overflowX !== 'visible' || style.overflowY !== 'visible') clips.push(parent);
  }
  return clips;
}

/** The part of `anchor`'s element, narrowed to `region`, that its clipping ancestors and the viewport leave visible, or null. */
function visibleRect(anchor: Anchor, view: Window, region?: Region): Rect | null {
  const box = anchor.element.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return null;
  const rect = narrow({ left: box.left, top: box.top, right: box.right, bottom: box.bottom }, region);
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

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

function place(node: HTMLElement, x: number, y: number): void {
  node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}


/** Sets `node`'s text, keeping its text node when the text is unchanged: a node replaced during a press loses its click. */
function setText(node: Node, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

/**
 * Makes `nodes` the children of `parent`, in order, moving only those out of place: a node moved during a press loses
 * the press's click.
 */
function arrange(parent: Element, nodes: readonly Element[]): void {
  nodes.forEach((node, index) => {
    const at = parent.children[index];
    if (at !== node) parent.insertBefore(node, at ?? null);
  });
  while (parent.children.length > nodes.length) parent.lastElementChild!.remove();
}

const refusalLabel = (error: PortError | null, fallback: string): string =>
  error?.reason === 'refused' && error.label ? error.label : fallback;

export function mountNotes(ports: NotesPorts, options: NotesOptions = {}): NotesLayer {
  const doc = options.document ?? document;
  const view = doc.defaultView!;
  const { labels } = ports;
  const host = doc.createElement(HOST_TAG);
  host.setAttribute('data-window-shell-capture', 'exclude');
  const root = host.attachShadow({ mode: 'open' });
  const store = createNotesStore(ports.notes, options.retry ?? RETRY_DELAYS);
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
  const cover = element('div', 'cover');
  cover.hidden = true;
  const area = element('div', 'area');
  area.hidden = true;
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
  const addPicture = ports.capture ? button('add-picture', labels.addPicture, CAMERA) : null;
  const failure = element('p', 'failure');
  failure.setAttribute('role', 'alert');
  failure.hidden = true;
  const figure = element('figure', 'picture');
  figure.hidden = true;
  const image = element('img', 'preview');
  image.alt = labels.picture;
  const removePicture = button('remove-picture', labels.removePicture, CROSS);
  figure.append(image, removePicture);
  row.append(field, ...(addPicture ? [addPicture] : []), save);
  box.append(row, figure, failure);
  const rail = element('div', 'rail');
  rail.setAttribute('role', 'toolbar');
  const close = button('close', labels.close, CROSS);
  const takeControl = ports.capture ? button('take-picture', labels.takePicture, CAMERA) : null;
  takeControl?.setAttribute('aria-pressed', 'false');
  const listControl = button('list-control', labels.list, LIST);
  listControl.setAttribute('aria-expanded', 'false');
  const sendControl = ports.send ? button('send-control', labels.send, SEND) : null;
  sendControl?.setAttribute('aria-haspopup', 'menu');
  sendControl?.setAttribute('aria-expanded', 'false');
  const sendFailure = element('p', 'send-failure');
  sendFailure.setAttribute('role', 'alert');
  sendFailure.hidden = true;
  rail.append(close, ...(takeControl ? [takeControl] : []), listControl, ...(sendControl ? [sendControl, sendFailure] : []));
  const panel = element('div', 'panel');
  panel.hidden = true;
  panel.setAttribute('role', 'list');
  panel.setAttribute('aria-label', labels.list);
  const menu = element('div', 'menu');
  menu.hidden = true;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', labels.send);
  root.append(highlight, cover, area, pins, box, rail, panel, menu);

  const launchers = new Set<Element>();
  const followers = new Set<(active: boolean) => void>();
  let pressed: Element | null = null;
  let active = false;
  let notes: readonly StoreNote[] = [];
  const anchors = new Map<NoteId, Anchor | null>();
  const pinOf = new Map<NoteId, HTMLButtonElement>();
  const rowOf = new Map<NoteId, { item: HTMLElement; number: HTMLElement; text: HTMLElement; mark: HTMLElement | null }>();
  let open: Box | null = null;
  /** Whether the next drag on the page is pictured. */
  let armed = false;
  let drag: Drag | null = null;
  /** The dragged area whose picture is awaited before its box opens. */
  let taking: Region | null = null;
  let previewUrl: string | null = null;
  let railSide: Side = 'above';
  /** The note chosen in the list, whose box opens once its page shows its element or the time is up. */
  let seek: { id: NoteId; until: number } | null = null;
  let sendBusy = false;
  /** Why the last send through this layer failed, which is shown on Send before the host's own problem. */
  let sendError: PortError | null = null;
  let problems: SendProblems = { send: null, notes: {} };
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
    escape: () => escape(),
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
  const shown = () => {
    const page = ports.page.current();
    return notes.flatMap(({ note }) => (note.page === page ? [note] : []));
  };

  const entryOf = (id: NoteId) => notes.find((entry) => entry.note.id === id);
  /** Why a note is marked: its write that failed, or else the host's problem with it. */
  const markOf = ({ note, unsaved }: StoreNote): PortError | null => {
    if (unsaved) return unsaved;
    const problem = problems.notes[note.id];
    return problem === undefined ? null : { reason: 'refused', label: problem };
  };

  /** Finds again the element of each shown note whose element is unknown or gone. */
  const resolveAnchors = (current: readonly { id: NoteId; target: Fingerprint }[]) => {
    for (const note of current) {
      const anchor = anchors.get(note.id);
      if (anchor?.element.isConnected) continue;
      if (anchor) session?.resizes.unobserve(anchor.element);
      const found = resolve(note.target, doc, inLayer);
      anchors.set(note.id, found ? anchorElement(found) : null);
    }
  };

  /** The open box's anchor and region. */
  const openTarget = (): { anchor: Anchor | null; region: Region | undefined } | null => {
    if (!open) return null;
    if (open.kind === 'new') return { anchor: open.anchor, region: open.region };
    const anchor = anchors.get(open.id) ?? null;
    return { anchor: anchor?.element.isConnected ? anchor : null, region: entryOf(open.id)?.note.region };
  };

  /** The area being dragged or pictured, else the visible area of the open box's note. */
  const outlined = (): Rect | null => {
    const dragged = drag ? dragArea(drag) : taking;
    if (dragged) return { left: dragged.x, top: dragged.y, right: dragged.x + dragged.width, bottom: dragged.y + dragged.height };
    const target = openTarget();
    return target?.anchor?.element.isConnected ? visibleRect(target.anchor, view, target.region) : null;
  };

  const placeArea = () => {
    const rect = active ? outlined() : null;
    area.hidden = rect === null;
    if (!rect) return;
    area.style.width = `${rect.right - rect.left}px`;
    area.style.height = `${rect.bottom - rect.top}px`;
    place(area, rect.left, rect.top);
  };

  const placeBox = () => {
    const target = openTarget();
    if (!target) return;
    const anchor = target.anchor?.element;
    const rect = anchor?.isConnected ? narrow(rectOf(anchor), target.region) : null;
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
    const side = (Object.keys(room) as Side[]).reduce((best, next) => (room[next] < room[best] ? next : best));
    railSide = side;
    rail.dataset.axis = side === 'above' || side === 'below' ? 'row' : 'column';
    const width = rail.offsetWidth;
    const height = rail.offsetHeight;
    const x = side === 'before' ? at.left - GAP - width : side === 'after' ? at.right + GAP : at.left;
    const y = side === 'above' ? at.top - GAP - height : side === 'below' ? at.bottom + GAP : at.top;
    place(rail, clamp(x, EDGE, view.innerWidth - width - EDGE), clamp(y, EDGE, view.innerHeight - height - EDGE));
    for (const node of [panel, menu]) if (!node.hidden) placeOutward(node);
  };

  /** Draws `node` beside the rail, on the side away from the launcher. */
  const placeOutward = (node: HTMLElement) => {
    const at = rail.getBoundingClientRect();
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    const x = railSide === 'before' ? at.left - GAP - width : railSide === 'after' ? at.right + GAP : at.left;
    const y = railSide === 'above' ? at.top - GAP - height : railSide === 'below' ? at.bottom + GAP : at.top;
    place(node, clamp(x, EDGE, view.innerWidth - width - EDGE), clamp(y, EDGE, view.innerHeight - height - EDGE));
  };

  const placePins = () => {
    const current = shown();
    resolveAnchors(current);
    const visible = new Set<NoteId>();
    for (const note of current) {
      const anchor = anchors.get(note.id);
      const rect = anchor ? visibleRect(anchor, view, note.region) : null;
      if (!rect) continue;
      const pin = pinOf.get(note.id);
      if (!pin) continue;
      place(pin, rect.right, rect.top);
      pin.setAttribute('aria-current', String(open?.kind === 'edit' && open.id === note.id));
      visible.add(note.id);
    }
    for (const [id, pin] of pinOf) pin.hidden = !visible.has(id);
  };

  const hover = () => {
    hoverFrame = 0;
    if (drag) {
      placeArea();
      return;
    }
    const target = active && pointer ? hitTest(pointer.x, pointer.y) : null;
    highlight.hidden = target === null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    highlight.style.width = `${rect.width}px`;
    highlight.style.height = `${rect.height}px`;
    place(highlight, rect.left, rect.top);
  };

  /** Opens the box of the note chosen in the list once its page is shown and its element found, or its time is up. */
  const seekNote = () => {
    if (!seek) return;
    const entry = entryOf(seek.id);
    if (!entry) {
      seek = null;
      return;
    }
    if (entry.note.page !== ports.page.current()) return;
    resolveAnchors([entry.note]);
    const anchor = anchors.get(entry.note.id);
    if (!anchor && Date.now() < seek.until) return;
    seek = null;
    anchor?.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    openEdit(entry.note.id);
  };

  const layout = () => {
    layoutFrame = 0;
    if (!active) return;
    seekNote();
    placePins();
    placeBox();
    placeArea();
    placeRail();
    hover();
  };
  const scheduleLayout = () => {
    if (active && !layoutFrame) layoutFrame = view.requestAnimationFrame(layout);
  };

  /** Numbers each note by its place among all the notes not yet sent. */
  const renderPins = () => {
    const ids = new Set(notes.map(({ note }) => note.id));
    for (const id of pinOf.keys()) {
      if (ids.has(id)) continue;
      pinOf.delete(id);
      const anchor = anchors.get(id);
      if (anchor) session?.resizes.unobserve(anchor.element);
      anchors.delete(id);
    }
    arrange(pins, notes.map((entry, index) => {
      const { note } = entry;
      const unsaved = markOf(entry);
      let pin = pinOf.get(note.id);
      if (!pin) {
        pin = element('button', 'pin');
        pin.type = 'button';
        pin.hidden = true;
        pin.addEventListener('click', () => openEdit(note.id));
        pinOf.set(note.id, pin);
      }
      setText(pin, String(index + 1));
      pin.setAttribute('aria-label', labels.pin(index + 1));
      if (unsaved) {
        pin.dataset.unsaved = '';
        pin.title = refusalLabel(unsaved, labels.pending);
      } else {
        delete pin.dataset.unsaved;
        pin.removeAttribute('title');
      }
      return pin;
    }));
    if (open?.kind === 'edit' && !ids.has(open.id)) closeBox();
  };

  /** The list of every note not yet sent: each chosen to go to its page and pin, or deleted. */
  const renderList = () => {
    if (sendControl) sendControl.disabled = sendBusy || notes.length === 0;
    if (panel.hidden) return;
    const ids = new Set(notes.map(({ note }) => note.id));
    for (const id of rowOf.keys()) if (!ids.has(id)) rowOf.delete(id);
    arrange(panel, notes.map((entry, index) => {
      const { note } = entry;
      const unsaved = markOf(entry);
      let row = rowOf.get(note.id);
      if (!row) {
        const item = element('div', 'item');
        item.setAttribute('role', 'listitem');
        item.dataset.note = note.id;
        const choose = element('button', 'choose');
        choose.type = 'button';
        const number = element('span', 'number');
        const text = element('span', 'text');
        choose.append(number, text);
        choose.addEventListener('click', () => chooseNote(note.id));
        const remove = button('delete', labels.delete, TRASH);
        remove.addEventListener('click', () => store.delete(note.id));
        item.append(choose, remove);
        row = { item, number, text, mark: null };
        rowOf.set(note.id, row);
      }
      setText(row.number, String(index + 1));
      setText(row.text, note.text);
      if (unsaved) {
        row.mark ??= row.item.appendChild(element('span', 'unsaved'));
        setText(row.mark, refusalLabel(unsaved, labels.pending));
      } else {
        row.mark?.remove();
        row.mark = null;
      }
      return row.item;
    }));
    placeOutward(panel);
  };

  const receive = () => {
    notes = store.notes();
    if (!active) return;
    renderPins();
    renderList();
    if (open?.kind === 'edit') showUnsaved(open.id);
    placePins();
    seekNote();
  };

  const showFailure = (text: string | null) => {
    failure.hidden = text === null;
    failure.textContent = text ?? '';
  };

  const showUnsaved = (id: NoteId) => {
    const entry = entryOf(id);
    const unsaved = entry ? markOf(entry) : null;
    showFailure(unsaved ? refusalLabel(unsaved, labels.pending) : null);
  };

  const showPicture = (picture: Blob | null) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = picture ? URL.createObjectURL(picture) : null;
    figure.hidden = !previewUrl;
    if (previewUrl) image.src = previewUrl;
    else image.removeAttribute('src');
    placeBox();
  };

  const showBox = (next: Box, text: string) => {
    open = next;
    field.value = text;
    save.disabled = !text.trim();
    box.hidden = false;
    showPicture(next.picture ?? null);
    if (next.kind === 'edit') {
      showUnsaved(next.id);
      void store.picture(next.id).then((picture) => {
        if (open === next && next.picture === undefined) showPicture(picture);
      });
    } else showFailure(null);
    placeBox();
    placeArea();
    placePins();
    field.focus({ preventScroll: true });
    field.setSelectionRange(text.length, text.length);
  };

  const closeBox = () => {
    if (!open) return;
    open = null;
    box.hidden = true;
    showPicture(null);
    shield.returnFocus(host);
    placeArea();
    placePins();
  };

  const pick = (x: number, y: number) => {
    closeMenu();
    const target = hitTest(x, y);
    if (target) showBox({ kind: 'new', anchor: anchorElement(target), target: fingerprint(target), region: undefined, picture: null }, '');
  };

  const openEdit = (id: NoteId) => {
    const entry = entryOf(id);
    if (active && entry) showBox({ kind: 'edit', id, picture: undefined }, entry.note.text);
  };

  const chooseNote = (id: NoteId) => {
    const entry = entryOf(id);
    if (!entry) return;
    panel.hidden = true;
    listControl.setAttribute('aria-expanded', 'false');
    seek = { id, until: Date.now() + SEEK_TIME };
    view.setTimeout(scheduleLayout, SEEK_TIME);
    if (entry.note.page !== ports.page.current()) ports.page.open(entry.note.page);
    seekNote();
  };

  const commit = () => {
    const current = open;
    const text = field.value.trim();
    if (!current || !text) return;
    if (current.kind === 'new') {
      const id = crypto.randomUUID();
      const { element: target } = current.anchor;
      if (target.isConnected) anchors.set(id, current.anchor);
      store.create({
        id,
        page: ports.page.current(),
        text,
        target: current.target,
        ...(current.region && { region: current.region }),
        context: ports.describe?.(target) ?? {},
      }, current.picture);
    } else {
      store.edit(current.id, text);
      if (current.picture !== undefined) store.setPicture(current.id, current.picture);
    }
    closeBox();
  };

  /** The visible area of the open box's note, or null. */
  const boxRegion = (): Region | null => {
    const target = openTarget();
    const rect = target?.anchor?.element.isConnected ? visibleRect(target.anchor, view, target.region) : null;
    return rect && { x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top };
  };

  const addPictureToBox = async () => {
    const current = open;
    const region = boxRegion();
    if (!current || !ports.capture) return;
    if (!region) {
      showFailure(labels.pictureFailed);
      return;
    }
    addPicture!.disabled = true;
    const result = await ports.capture(region);
    addPicture!.disabled = false;
    if (open !== current) return;
    if (!result.ok) {
      showFailure(refusalLabel(result.error, labels.pictureFailed));
      return;
    }
    current.picture = result.value;
    showFailure(null);
    showPicture(result.value);
  };

  /** The cover stays while a picture is awaited, so the page does not answer the pointer until it is taken. */
  const showArmed = () => {
    cover.hidden = !armed && !taking;
    takeControl?.setAttribute('aria-pressed', String(armed));
    placeArea();
  };

  const arm = () => {
    if (!ports.capture) return;
    activate();
    closeMenu();
    closeBox();
    taking = null;
    armed = true;
    showArmed();
  };

  const disarm = () => {
    armed = false;
    drag = null;
    showArmed();
  };

  /** Escape on the page undoes one level: the open box, the area being pictured, the armed drag, then the layer. */
  const escape = () => {
    if (open) closeBox();
    else if (taking) {
      taking = null;
      showArmed();
    } else if (armed) disarm();
    else deactivate();
  };

  const pointIn = (event: MouseEvent): Point => ({
    x: clamp(event.clientX, 0, view.innerWidth),
    y: clamp(event.clientY, 0, view.innerHeight),
  });

  function dragArea({ from, to }: Drag): Region {
    return { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
  }

  /** Pictures `dragged` as the page shows it now, then opens a note box on it with the picture. */
  const pictureArea = async (dragged: Region) => {
    const capture = ports.capture!;
    const container = containerOf(dragged, doc, inLayer);
    const region = fractionsOf(dragged, container.getBoundingClientRect());
    taking = dragged;
    showArmed();
    const result = await capture(dragged);
    if (taking !== dragged || !active) return;
    taking = null;
    showArmed();
    showBox({
      kind: 'new', anchor: anchorElement(container), target: fingerprint(container), region, picture: result.ok ? result.value : null,
    }, '');
    if (!result.ok) showFailure(refusalLabel(result.error, labels.pictureFailed));
  };

  const release = () => {
    const current = drag;
    if (!current) return;
    drag = null;
    const dragged = dragArea(current);
    if (dragged.width < MIN_DRAG || dragged.height < MIN_DRAG) {
      placeArea();
      return;
    }
    armed = false;
    void pictureArea(dragged);
  };

  const togglePanel = () => {
    closeMenu();
    panel.hidden = !panel.hidden;
    listControl.setAttribute('aria-expanded', String(!panel.hidden));
    renderList();
  };

  const closeMenu = () => {
    if (menu.hidden) return;
    menu.hidden = true;
    sendControl?.setAttribute('aria-expanded', 'false');
  };

  const showSendFailure = (error: PortError | null) => {
    sendError = error;
    renderSendFailure();
  };

  const renderSendFailure = () => {
    const error: PortError | null = sendError ?? (problems.send === null ? null : { reason: 'refused', label: problems.send });
    sendFailure.hidden = error === null;
    sendFailure.textContent = error ? refusalLabel(error, labels.sendFailed) : '';
    if (sendControl) {
      if (error) sendControl.dataset.refused = '';
      else delete sendControl.dataset.refused;
    }
    placeRail();
  };

  const openMenu = async () => {
    const send = ports.send;
    if (!send || !sendControl) return;
    if (!menu.hidden) {
      closeMenu();
      return;
    }
    panel.hidden = true;
    listControl.setAttribute('aria-expanded', 'false');
    menu.replaceChildren();
    menu.hidden = false;
    sendControl.setAttribute('aria-expanded', 'true');
    placeOutward(menu);
    const result = await send.destinations();
    if (menu.hidden) return;
    if (!result.ok) {
      closeMenu();
      showSendFailure(result.error);
      return;
    }
    if (result.value.length === 1) {
      void sendTo(result.value[0]!);
      return;
    }
    menu.replaceChildren(...result.value.map((destination) => {
      const item = element('button', 'destination');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.textContent = destination.label;
      item.addEventListener('click', () => void sendTo(destination));
      return item;
    }));
    placeOutward(menu);
  };

  const sendTo = async (destination: Destination) => {
    const send = ports.send;
    if (!send || sendBusy) return;
    closeMenu();
    sendBusy = true;
    renderList();
    await store.settled();
    const ids = store.notes().map(({ note }) => note.id);
    const result = ids.length ? await send.send(destination.id, ids) : null;
    sendBusy = false;
    if (result?.ok) store.sent(result.value);
    showSendFailure(result && !result.ok ? result.error : null);
    renderList();
  };

  field.addEventListener('input', () => { save.disabled = !field.value.trim(); });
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
  save.addEventListener('click', () => commit());
  addPicture?.addEventListener('click', () => void addPictureToBox());
  removePicture.addEventListener('click', () => {
    if (!open) return;
    open.picture = null;
    showPicture(null);
  });
  close.addEventListener('click', () => deactivate());
  takeControl?.addEventListener('click', () => (armed ? disarm() : arm()));
  cover.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !armed) return;
    const at = pointIn(event);
    drag = { from: at, to: at };
    cover.setPointerCapture(event.pointerId);
  });
  cover.addEventListener('pointerup', () => release());
  listControl.addEventListener('click', () => togglePanel());
  sendControl?.addEventListener('click', () => void openMenu());
  const stopStore = store.subscribe(receive);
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
      if (drag) drag.to = pointIn(event);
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
    const stopFollowing = store.follow();
    const stopProblems = ports.send?.problems?.((next) => {
      problems = next;
      receive();
      renderSendFailure();
    }) ?? (() => {});
    const stopTop = keepOnTop(host);
    session = {
      controller, mutations, resizes,
      stop: () => {
        stopFollowing();
        stopProblems();
        stopTop();
      },
    };
    for (const launcher of launchers) resizes.observe(launcher);
    receive();
    placeRail();
    announce();
  }

  function deactivate() {
    if (!active) return;
    closeBox();
    closeMenu();
    panel.hidden = true;
    listControl.setAttribute('aria-expanded', 'false');
    seek = null;
    armed = false;
    drag = null;
    taking = null;
    cover.hidden = true;
    area.hidden = true;
    takeControl?.setAttribute('aria-pressed', 'false');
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
    get pending() {
      return store.pending();
    },
    activate,
    deactivate,
    toggle,
    takePicture: arm,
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
      stopStore();
      store.close();
      detach();
      followers.clear();
      launchers.clear();
    },
  };
}
