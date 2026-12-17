/**
 * Keeps the page from seeing anything done to a notes layer. A host imports this entry first in its page's entry: it
 * adds its window capture listeners when it is evaluated, so they run before every listener the page adds, and the
 * rest of the layer can load later. It registers once per window however many copies load. With no layer attached it
 * passes every event.
 *
 * An event that belongs to a layer is delivered inside that layer and nowhere else, so using the layer is never seen by
 * the page as a press outside, a loss of focus or a key press, and the page's open menus, popovers and comboboxes stay
 * as they are. A primary press inside the rectangle of a launcher the host named toggles its layer and is kept from the
 * page when it lands on the launcher or on a surface that covers it, such as a menu's backdrop or a modal dialog's box;
 * a control drawn over the launcher's place keeps its press. The decision is made at the press's first event and the
 * whole press follows it. A press of any other button on a launcher reaches the page, so the host can give its
 * launcher a context menu. While a layer picks, a press on the page is the layer's too: the page sees none of it and
 * the element's own action does not run. Pointer movement and the wheel always reach the page.
 *
 * Each shielded event is stopped before any page listener runs, and a non-composed copy is dispatched on its innermost
 * target, which runs the layer's own handlers and stops at its shadow root; the original still performs the default
 * action. A click is cancelled and its copy dispatched in the next task, where it alone performs the activation. Focus
 * moving from a page element into a layer is hidden from the page; when the layer hands focus back to that element, the
 * page sees nothing either. A key whose press a layer took keeps its repeat and release from the page wherever focus
 * has gone since.
 *
 * Adapted from Mandible's `notesShield.ts`.
 */

const POINTER_TYPES = [
  'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu',
  'touchstart', 'touchend',
] as const;
const KEY_TYPES = ['keydown', 'keypress', 'keyup'] as const;
const INPUT_TYPES = [
  'beforeinput', 'input', 'compositionstart', 'compositionupdate', 'compositionend', 'paste', 'copy', 'cut', 'select',
] as const;
const FOCUS_TYPES = ['focus', 'focusin', 'blur', 'focusout'] as const;

/** What a press over a launcher's place may land on and keep: a control drawn there, rather than a surface covering it. */
const CONTROL = [
  'button', 'a[href]', 'input', 'select', 'textarea', 'summary', '[contenteditable]:not([contenteditable=false])',
  ...['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'slider', 'spinbutton', 'textbox', 'combobox', 'searchbox', 'treeitem', 'gridcell'].map((role) => `[role=${role}]`),
].join(', ');

/** The window's shield, shared by every copy of this module that loads into it. */
const KEY = Symbol.for('window-shell.notes.shield/1');

/** What a layer tells the shield. */
export type ShieldClient = {
  /** The layer's shadow host while the layer is drawn, else null. */
  readonly host: () => HTMLElement | null;
  /** The host's buttons that toggle the layer. */
  readonly launchers: ReadonlySet<Element>;
  /** Whether a press on the page is the layer's. */
  readonly picking: () => boolean;
  /** A click on a page element while the layer picks; the page saw none of the press. */
  readonly pick: (event: MouseEvent) => void;
  /** Escape pressed on the page while the layer picks; the page did not see it. */
  readonly escape: () => void;
  /** A click on `launcher`, one of the launchers; the page saw none of the press. */
  readonly toggle: (launcher: Element) => void;
};

type Launched = { readonly client: ShieldClient; readonly launcher: Element };

export type Shield = {
  /** Shields `client` until the returned function is called. */
  attach(client: ShieldClient): () => void;
  /** Moves focus out of `host` to the page element it came from, unseen by the page, or to nothing. */
  returnFocus(host: HTMLElement): void;
};

/** A copy of `event` with every field it carries, overridden by `init`. */
function copyOf(event: Event, init: EventInit & { relatedTarget?: EventTarget | null }): Event {
  const fields: Record<string, unknown> = {};
  for (const key in event) fields[key] = (event as unknown as Record<string, unknown>)[key];
  const Copy = event.constructor as new (type: string, init: EventInit) => Event;
  return new Copy(event.type, { ...fields, ...init });
}

function keyOf(event: KeyboardEvent): string {
  return event.code || event.key;
}

function createShield(view: Window): Shield {
  const clients = new Set<ShieldClient>();
  const own = new WeakSet<Event>();
  /** The page element focus left for a layer, whose loss of focus the page has not seen. */
  let withheld: Element | null = null;
  /** The page element focus is arriving at from a layer, and the page element the page last saw focused. */
  let arriving: { element: Element; from: Element | null } | null = null;
  /** Keys whose press a layer took, whose repeat and release the page must not see either. */
  const swallowed = new Set<string>();
  /** The press in progress, from its `pointerdown`: the launcher it is for, and whether it is of the primary button. */
  let press: { launched: Launched | null; primary: boolean } | null = null;

  const layerOf = (node: EventTarget | null | undefined): ShieldClient | null => {
    if (!clients.size) return null;
    let current: Node | null = node instanceof Node ? node : null;
    while (current) {
      for (const client of clients) if (current === client.host()) return client;
      current = current instanceof ShadowRoot ? current.host : current.parentNode;
    }
    return null;
  };

  /** The launcher on the event path `path`. */
  const launcherOn = (path: readonly EventTarget[]): Launched | null => {
    for (const client of clients) {
      if (!client.launchers.size) continue;
      for (const node of path) {
        if (node instanceof Element && client.launchers.has(node)) return { client, launcher: node };
      }
    }
    return null;
  };

  /** The launcher a press at `event`'s point is for: the one it landed on, or one it is inside while landing on a cover. */
  const launcherAt = (event: MouseEvent): Launched | null => {
    const path = event.composedPath();
    const on = launcherOn(path);
    if (on) return on;
    if (path.some((node) => node instanceof Element && node.matches(CONTROL))) return null;
    for (const client of clients) {
      for (const launcher of client.launchers) {
        const rect = launcher.getBoundingClientRect();
        if (event.clientX >= rect.left && event.clientX < rect.right && event.clientY >= rect.top && event.clientY < rect.bottom) {
          return { client, launcher };
        }
      }
    }
    return null;
  };

  const picker = (): ShieldClient | null => {
    for (const client of clients) if (client.picking()) return client;
    return null;
  };

  const dispatch = (target: EventTarget, event: Event): void => {
    own.add(event);
    target.dispatchEvent(event);
  };

  /**
   * Runs the layer's handlers for `event` on `origin`; the copy stops at the layer's shadow root. The original alone
   * performs the default action: WebKit performs one for a dispatched event too, and goes back in history for a copied
   * Backspace, which edits no text. So the copy is cancelled from the start, and what its handlers read and set as
   * `defaultPrevented` is the original's.
   */
  const deliver = (event: Event, origin: EventTarget | undefined): void => {
    if (!(origin instanceof Node) || !(origin.getRootNode() instanceof ShadowRoot)) return;
    const copy = copyOf(event, { composed: false });
    copy.preventDefault();
    Object.defineProperties(copy, {
      defaultPrevented: { get: () => event.defaultPrevented },
      preventDefault: { value: () => event.preventDefault() },
    });
    dispatch(origin, copy);
  };

  /** Keeps a press from the page. A touch is not cancelled, so that it still makes the click the layer acts on. */
  const take = (event: Event): void => {
    event.stopImmediatePropagation();
    if (event.cancelable && !event.type.startsWith('touch')) event.preventDefault();
  };

  /** A press of the primary button, or a touch. Other buttons on a launcher are the host's, such as its context menu. */
  const primary = (event: Event): boolean =>
    event.type.startsWith('touch') || (event.type !== 'contextmenu' && event.type !== 'auxclick' && (event as MouseEvent).button === 0);

  const onPointer = (event: Event): void => {
    if (!clients.size) return;
    const origin = event.composedPath()[0];
    if (layerOf(origin)) {
      event.stopImmediatePropagation();
      if (event.type === 'pointerdown') press = null;
      if (event.type !== 'click') {
        deliver(event, origin);
        return;
      }
      // A dispatched click performs its activation, so only the copy may; it runs once the original is done.
      event.preventDefault();
      if (!(origin instanceof Node) || !(origin.getRootNode() instanceof ShadowRoot)) return;
      const copy = copyOf(event, { composed: false });
      setTimeout(() => dispatch(origin, copy));
      return;
    }
    if (event.type === 'pointerdown' && event.isTrusted) {
      press = primary(event)
        ? { launched: launcherAt(event as PointerEvent), primary: true }
        : { launched: launcherOn(event.composedPath()), primary: false };
    }
    // A click from the keyboard, or an event the page dispatched, is a press of its own on what it targets.
    const alone = !event.isTrusted || (event.type === 'click' && (event as MouseEvent).detail === 0);
    const current = alone || !press ? { launched: launcherOn(event.composedPath()), primary: primary(event) } : press;
    const launched = current.launched;
    if (launched) {
      if (!current.primary) return;
      take(event);
      if (event.type === 'click') launched.client.toggle(launched.launcher);
      return;
    }
    const picking = picker();
    if (!picking) return;
    take(event);
    if (event.type === 'click' && (event as MouseEvent).button === 0) picking.pick(event as MouseEvent);
  };

  const onKey = (event: Event): void => {
    const key = event as KeyboardEvent;
    const origin = event.composedPath()[0];
    if (layerOf(origin)) {
      event.stopImmediatePropagation();
      if (event.type === 'keydown') swallowed.add(keyOf(key));
      else if (event.type === 'keyup') swallowed.delete(keyOf(key));
      deliver(event, origin);
      return;
    }
    if (swallowed.has(keyOf(key))) {
      event.stopImmediatePropagation();
      if (event.type === 'keyup') swallowed.delete(keyOf(key));
      return;
    }
    if (event.type !== 'keydown' || key.key !== 'Escape' || key.isComposing) return;
    const picking = picker();
    if (!picking) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    swallowed.add(keyOf(key));
    picking.escape();
  };

  const onInput = (event: Event): void => {
    const origin = event.composedPath()[0];
    if (!layerOf(origin)) return;
    event.stopImmediatePropagation();
    deliver(event, origin);
  };

  /** The page sees `left` lose focus to `to`, as it would have when focus first left it for a layer. */
  const releaseWithheld = (to: Element): Element | null => {
    const left = withheld;
    withheld = null;
    if (!left?.isConnected) return null;
    dispatch(left, new FocusEvent('blur', { composed: true, relatedTarget: to, view }));
    dispatch(left, new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: to, view }));
    return left;
  };

  const onFocus = (event: Event): void => {
    if (!clients.size && !withheld && !arriving) return;
    const origin = event.composedPath()[0];
    const related = (event as FocusEvent).relatedTarget;
    if (layerOf(origin)) {
      event.stopImmediatePropagation();
      deliver(event, origin);
      return;
    }
    if (!(origin instanceof Element)) return;
    if (event.type === 'blur' || event.type === 'focusout') {
      if (!layerOf(related)) return;
      event.stopImmediatePropagation();
      withheld = origin;
      return;
    }
    if (withheld === origin) {
      event.stopImmediatePropagation();
      if (event.type === 'focusin') withheld = null;
      return;
    }
    if (arriving?.element !== origin) {
      if (!withheld && !layerOf(related)) return;
      arriving = { element: origin, from: releaseWithheld(origin) };
    }
    event.stopImmediatePropagation();
    const from = arriving.from;
    if (event.type === 'focusin') arriving = null;
    dispatch(origin, copyOf(event, { composed: true, relatedTarget: from }));
  };

  const listen = (types: readonly string[], handler: (event: Event) => void) => {
    for (const type of types) {
      view.addEventListener(type, (event) => { if (!own.has(event)) handler(event); }, { capture: true, passive: false });
    }
  };
  listen(POINTER_TYPES, onPointer);
  listen(KEY_TYPES, onKey);
  listen(INPUT_TYPES, onInput);
  listen(FOCUS_TYPES, onFocus);

  return {
    attach(client) {
      clients.add(client);
      return () => { clients.delete(client); };
    },
    returnFocus(host) {
      if (withheld?.isConnected && withheld instanceof HTMLElement) {
        withheld.focus({ preventScroll: true });
        return;
      }
      withheld = null;
      const focused = host.shadowRoot?.activeElement;
      if (focused instanceof HTMLElement) focused.blur();
    },
  };
}

/** The shield of `view`, added on first use. */
export function shieldOf(view: Window): Shield {
  const slot = view as unknown as Record<symbol, Shield | undefined>;
  return (slot[KEY] ??= createShield(view));
}

if (typeof window !== 'undefined') shieldOf(window);
