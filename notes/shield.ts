/**
 * Keeps the page from seeing anything done to the notes layer. An event that belongs to the layer is delivered inside
 * the layer and nowhere else, so using the layer is never seen by the page as a press outside, a loss of focus or a
 * key press, and the page's open menus, popovers and comboboxes stay as they are. While the layer picks, a press on the
 * page is the layer's too: the page sees none of it and the element's own action does not run.
 *
 * A window capture listener per shielded type stops such an event before any page listener at the document or below
 * runs, then dispatches a non-composed copy on its innermost target, which runs the layer's own handlers and stops at
 * its shadow root; the original still performs the default action. A click is cancelled and its copy dispatched in the
 * next task, where it alone performs the activation. Focus moving from a page element into the layer is hidden from the
 * page; when the layer hands focus back to that element, the page sees nothing either. A key whose press the layer took
 * keeps its release and repeat from the page wherever focus has gone since.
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

export type ShieldHandlers = {
  /** A click on a page element while the layer picks; the page saw none of the press. */
  readonly pick: (event: MouseEvent) => void;
  /** Escape pressed on the page while the layer picks; the page did not see it. */
  readonly escape: () => void;
};

export type Shield = {
  /** Starts shielding; a press on the page is the layer's only while `picking`. */
  install(): void;
  uninstall(): void;
  readonly installed: boolean;
  picking: boolean;
  /** Moves focus out of the layer to the page element it came from, unseen by the page, or to nothing. */
  returnFocus(): void;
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

export function createShield(host: HTMLElement, handlers: ShieldHandlers): Shield {
  const own = new WeakSet<Event>();
  /** The page element focus left for the layer, whose loss of focus the page has not seen. */
  let withheld: Element | null = null;
  /** The page element focus is arriving at from the layer, and the page element the page last saw focused. */
  let arriving: { element: Element; from: Element | null } | null = null;
  /** Keys whose press the layer took, whose repeat and release the page must not see either. */
  const swallowed = new Set<string>();
  let controller: AbortController | null = null;
  /** Uninstalling waits for the release of every key whose press the layer took. */
  let closing = false;

  const inLayer = (node: EventTarget | null | undefined): boolean => {
    let current: Node | null = node instanceof Node ? node : null;
    while (current) {
      if (current === host) return true;
      current = current instanceof ShadowRoot ? current.host : current.parentNode;
    }
    return false;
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

  const onPointer = (event: Event): void => {
    const origin = event.composedPath()[0];
    if (inLayer(origin)) {
      event.stopImmediatePropagation();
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
    if (!shield.picking) return;
    event.stopImmediatePropagation();
    if (event.cancelable) event.preventDefault();
    if (event.type === 'click' && (event as MouseEvent).button === 0) handlers.pick(event as MouseEvent);
  };

  const onKey = (event: Event): void => {
    const key = event as KeyboardEvent;
    const origin = event.composedPath()[0];
    if (inLayer(origin)) {
      event.stopImmediatePropagation();
      if (event.type === 'keydown') swallowed.add(keyOf(key));
      else if (event.type === 'keyup') release(keyOf(key));
      deliver(event, origin);
      return;
    }
    if (swallowed.has(keyOf(key))) {
      event.stopImmediatePropagation();
      if (event.type === 'keyup') release(keyOf(key));
      return;
    }
    if (shield.picking && event.type === 'keydown' && key.key === 'Escape' && !key.isComposing) {
      event.stopImmediatePropagation();
      event.preventDefault();
      swallowed.add(keyOf(key));
      handlers.escape();
    }
  };

  const release = (key: string): void => {
    swallowed.delete(key);
    if (closing && swallowed.size === 0) stop();
  };

  const stop = (): void => {
    controller?.abort();
    controller = null;
    closing = false;
    withheld = null;
    arriving = null;
  };

  const onInput = (event: Event): void => {
    const origin = event.composedPath()[0];
    if (!inLayer(origin)) return;
    event.stopImmediatePropagation();
    deliver(event, origin);
  };

  /** The page sees `left` lose focus to `to`, as it would have when focus first left it for the layer. */
  const releaseWithheld = (to: Element): Element | null => {
    const left = withheld;
    withheld = null;
    if (!left?.isConnected) return null;
    const view = host.ownerDocument.defaultView;
    dispatch(left, new FocusEvent('blur', { composed: true, relatedTarget: to, view }));
    dispatch(left, new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: to, view }));
    return left;
  };

  const onFocus = (event: Event): void => {
    const origin = event.composedPath()[0];
    const related = (event as FocusEvent).relatedTarget;
    if (inLayer(origin)) {
      event.stopImmediatePropagation();
      deliver(event, origin);
      return;
    }
    if (!(origin instanceof Element)) return;
    if (event.type === 'blur' || event.type === 'focusout') {
      if (!inLayer(related)) return;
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
      if (!withheld && !inLayer(related)) return;
      arriving = { element: origin, from: releaseWithheld(origin) };
    }
    event.stopImmediatePropagation();
    const from = arriving.from;
    if (event.type === 'focusin') arriving = null;
    dispatch(origin, copyOf(event, { composed: true, relatedTarget: from }));
  };

  const shield: Shield = {
    picking: false,
    get installed() {
      return controller !== null;
    },
    install() {
      closing = false;
      if (controller) return;
      controller = new AbortController();
      const view = host.ownerDocument.defaultView!;
      const options = { capture: true, passive: false, signal: controller.signal };
      const listen = (types: readonly string[], handler: (event: Event) => void) => {
        for (const type of types) view.addEventListener(type, (event) => { if (!own.has(event)) handler(event); }, options);
      };
      listen(POINTER_TYPES, onPointer);
      listen(KEY_TYPES, onKey);
      listen(INPUT_TYPES, onInput);
      listen(FOCUS_TYPES, onFocus);
    },
    uninstall() {
      shield.picking = false;
      if (swallowed.size) closing = true;
      else stop();
    },
    returnFocus() {
      const doc = host.ownerDocument;
      if (withheld?.isConnected && withheld instanceof HTMLElement) {
        withheld.focus({ preventScroll: true });
        return;
      }
      withheld = null;
      const focused = host.shadowRoot?.activeElement;
      if (focused instanceof HTMLElement) focused.blur();
      else if (doc.activeElement === host) host.blur();
    },
  };
  return shield;
}
