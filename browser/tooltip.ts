const DELAY_MS = 120;
const EDGE_INSET = 8;
const TOOLTIP_ID = 'app-hover-tip';

export function appTip(label: string | undefined, placement: 'bottom' | 'right' = 'bottom') {
  return { 'data-app-tip': label, 'data-app-tip-placement': placement };
}

/** Mark an element with the id of its help text, which the tip shows below its name. */
export function appHelp(id: string | undefined) {
  return { 'data-app-help': id };
}

export interface TooltipOptions {
  /** The help text of a help id, read each time a tip is shown; nothing for no help line. */
  help?: (id: string) => string | undefined;
}

type TipElement = HTMLElement | SVGElement;

interface TipContent {
  name?: string;
  help?: string;
}

interface Tip extends TipContent {
  /** The element the tip is drawn beside: the nearest named one, else the one whose help it shows. */
  anchor: TipElement;
}

function positionTip(node: HTMLElement, anchor: TipElement, width: number, height: number): void {
  const target = anchor.getBoundingClientRect();
  const bounds = node.getBoundingClientRect();
  const right = anchor.dataset.appTipPlacement === 'right';
  const gap = EDGE_INSET;
  let left = right ? target.right + gap : target.left + (target.width - bounds.width) / 2;
  let top = right ? target.top + (target.height - bounds.height) / 2 : target.bottom + gap;
  if (right && left + bounds.width > width - gap) left = target.left - bounds.width - gap;
  if (!right && top + bounds.height > height - gap) top = target.top - bounds.height - gap;
  node.style.left = `${Math.max(gap, Math.min(left, width - bounds.width - gap))}px`;
  node.style.top = `${Math.max(gap, Math.min(top, height - bounds.height - gap))}px`;
}


export function installTooltips(doc: Document = document, { help }: TooltipOptions = {}): () => void {
  const view = doc.defaultView!;
  const controller = new AbortController();
  const listener = { signal: controller.signal };
  const node = doc.createElement('div');
  node.id = TOOLTIP_ID;
  node.className = 'app-hover-tip';
  node.setAttribute('role', 'tooltip');
  let pending: number | undefined;
  let anchor: TipElement | null = null;
  let source: Element | null = null;
  let entered = '';
  let shown = '';

  /**
   * The tip for a pointer or focus on `target`: the name of the nearest named element, with the help of the nearest
   * element inside it (or of the nearest at all, when none is named) whose id has help.
   */
  const tipFor = (target: Element): Tip | undefined => {
    let named: TipElement | undefined;
    let helped: { element: TipElement; text: string } | undefined;
    for (let element: Element | null = target; element; element = element.parentElement) {
      if (!(element instanceof HTMLElement || element instanceof SVGElement)) continue;
      const id = element.dataset.appHelp;
      const text = id ? help?.(id) : undefined;
      if (!helped && text) helped = { element, text };
      if (element.dataset.appTip) {
        named = element;
        break;
      }
    }
    if (!named && !helped) return undefined;
    return { anchor: (named ?? helped?.element)!, name: named?.dataset.appTip, help: helped?.text };
  };
  const content = ({ name, help }: Tip): TipContent => ({ name, help });
  const render = (element: TipElement, tip: TipContent) => {
    shown = JSON.stringify(tip);
    node.replaceChildren(...[
      tip.name !== undefined && Object.assign(doc.createElement('div'), { className: 'app-hover-tip__name', textContent: tip.name }),
      tip.help !== undefined && Object.assign(doc.createElement('div'), { className: 'app-hover-tip__help', textContent: tip.help }),
    ].filter((part): part is HTMLDivElement => part !== false));
    positionTip(node, element, view.innerWidth, view.innerHeight);
  };

  const descriptionIds = (element: TipElement) =>
    (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  const hide = () => {
    view.clearTimeout(pending);
    pending = undefined;
    observer.disconnect();
    if (anchor && node.isConnected) {
      const remaining = descriptionIds(anchor).filter(id => id !== TOOLTIP_ID);
      if (remaining.length) anchor.setAttribute('aria-describedby', remaining.join(' '));
      else anchor.removeAttribute('aria-describedby');
    }
    node.remove();
    anchor = null;
    source = null;
    entered = '';
  };
  const observer = new MutationObserver(() => {
    if (!anchor || !source) return;
    const tip = source.isConnected ? tipFor(source) : undefined;
    if (!tip || tip.anchor !== anchor) hide();
    else if (node.isConnected && JSON.stringify(content(tip)) !== shown) render(anchor, content(tip));
  });
  const enter = (event: Event) => {
    const target = event.target instanceof Element ? event.target : null;
    const next = target ? tipFor(target) : undefined;
    if (next && next.anchor === anchor && JSON.stringify(content(next)) === entered) return;
    // A control that takes focus under the pointer, such as a menu item, keeps the tip of the label inside it.
    if (!next && event.type === 'focusin' && target && anchor && target.contains(anchor)) return;
    hide();
    if (!target || !next) return;
    entered = JSON.stringify(content(next));
    anchor = next.anchor;
    source = target;
    const shownAnchor = next.anchor;
    pending = view.setTimeout(() => {
      const tip = target.isConnected ? tipFor(target) : undefined;
      if (!tip || tip.anchor !== shownAnchor) {
        hide();
        return;
      }
      (shownAnchor.closest('dialog[open]') ?? doc.body).append(node);
      render(shownAnchor, content(tip));
      shownAnchor.setAttribute('aria-describedby', [...new Set([...descriptionIds(shownAnchor), TOOLTIP_ID])].join(' '));
      observer.observe(doc.body, { childList: true, subtree: true });
      observer.observe(shownAnchor, { attributes: true, subtree: true, attributeFilter: ['data-app-tip', 'data-app-help'] });
    }, DELAY_MS);
  };
  const related = (node: EventTarget | null) => node instanceof Node && !!anchor && (anchor.contains(node) || node.contains(anchor));
  const leave = (event: PointerEvent | FocusEvent) => {
    if (event.type === 'focusout') {
      if (related(event.target) && !related(event.relatedTarget)) hide();
    } else if (!(event.relatedTarget instanceof Node) || !anchor?.contains(event.relatedTarget)) hide();
  };
  const dismiss = { ...listener, capture: true };
  doc.addEventListener('pointerover', enter, listener);
  doc.addEventListener('pointerout', leave, listener);
  doc.addEventListener('focusin', enter, listener);
  doc.addEventListener('focusout', leave, listener);
  doc.addEventListener('pointerdown', hide, dismiss);
  doc.addEventListener('click', hide, dismiss);
  doc.addEventListener('scroll', hide, dismiss);
  doc.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); }, listener);
  view.addEventListener('resize', hide, listener);
  view.addEventListener('blur', hide, listener);
  return () => {
    controller.abort();
    hide();
  };
}
