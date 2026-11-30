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

interface TipContent {
  name?: string;
  help?: string;
}

function positionTip(node: HTMLElement, anchor: HTMLElement, width: number, height: number): void {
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

const ANCHOR = '[data-app-tip], [data-app-help]';

export function installTooltips(doc: Document = document, { help }: TooltipOptions = {}): () => void {
  const view = doc.defaultView!;
  const controller = new AbortController();
  const listener = { signal: controller.signal };
  const node = doc.createElement('div');
  node.id = TOOLTIP_ID;
  node.className = 'app-hover-tip';
  node.setAttribute('role', 'tooltip');
  let pending: number | undefined;
  let anchor: HTMLElement | null = null;
  let shown = '';

  const content = (element: HTMLElement): TipContent => {
    const id = element.dataset.appHelp;
    return { name: element.dataset.appTip || undefined, help: (id && help?.(id)) || undefined };
  };
  const render = (element: HTMLElement, tip: TipContent) => {
    shown = JSON.stringify(tip);
    node.replaceChildren(...[
      tip.name !== undefined && Object.assign(doc.createElement('div'), { className: 'app-hover-tip__name', textContent: tip.name }),
      tip.help !== undefined && Object.assign(doc.createElement('div'), { className: 'app-hover-tip__help', textContent: tip.help }),
    ].filter((part): part is HTMLDivElement => part !== false));
    positionTip(node, element, view.innerWidth, view.innerHeight);
  };
  const empty = (tip: TipContent) => tip.name === undefined && tip.help === undefined;

  const descriptionIds = (element: HTMLElement) =>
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
  };
  const observer = new MutationObserver(() => {
    if (!anchor) return;
    const tip = content(anchor);
    if (!anchor.isConnected || empty(tip)) hide();
    else if (node.isConnected && JSON.stringify(tip) !== shown) render(anchor, tip);
  });
  const enter = (event: Event) => {
    const next = event.target instanceof Element ? event.target.closest<HTMLElement>(ANCHOR) : null;
    if (next === anchor) return;
    hide();
    if (!next || empty(content(next))) return;
    anchor = next;
    pending = view.setTimeout(() => {
      const tip = content(next);
      if (!next.isConnected || empty(tip)) {
        hide();
        return;
      }
      (next.closest('dialog[open]') ?? doc.body).append(node);
      render(next, tip);
      next.setAttribute('aria-describedby', [...new Set([...descriptionIds(next), TOOLTIP_ID])].join(' '));
      observer.observe(doc.body, { childList: true, subtree: true });
      observer.observe(next, { attributes: true, attributeFilter: ['data-app-tip', 'data-app-help'] });
    }, DELAY_MS);
  };
  const leave = (event: PointerEvent | FocusEvent) => {
    if (!(event.relatedTarget instanceof Node) || !anchor?.contains(event.relatedTarget)) hide();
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
