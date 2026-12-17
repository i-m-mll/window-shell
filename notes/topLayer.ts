/**
 * Keeps a notes layer, or a launcher a host draws for one, above everything the page draws. The host element is a
 * manual popover, so it is in the top layer, above any z-index. A modal dialog makes everything outside itself inert,
 * so while the page has one open the host lives inside the newest one. A page element that enters the top layer after the host (a popover, a dialog, a
 * fullscreen element) is answered by showing the host again, which puts it last. Hosts kept this way leave each other
 * where they are; each answering the other's showing would never end.
 *
 * Adapted from Mandible's `topLayer.ts`.
 */

const LAYER_STYLE = 'position:fixed;inset:0 auto auto 0;margin:0;padding:0;border:0;background:transparent;'
  + 'width:0;height:0;overflow:visible;color-scheme:inherit';

function deepActiveElement(doc: Document): HTMLElement | null {
  let focused = doc.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  return focused instanceof HTMLElement ? focused : null;
}

/** Shows `host` last in the top layer, inside `into`; hiding it to show it again would lose its focus, so it is restored. */
function raise(host: HTMLElement, into: HTMLElement): void {
  const doc = host.ownerDocument;
  const focused = deepActiveElement(doc);
  const restore = focused && doc.activeElement === host ? focused : null;
  if (host.parentNode !== into) into.appendChild(host);
  if (host.matches(':popover-open')) host.hidePopover();
  host.showPopover();
  restore?.focus({ preventScroll: true });
}

const kept = new WeakSet<Element>();

/** Mounts `host` in the top layer and keeps it last there; returns the function that stops. */
export function keepOnTop(host: HTMLElement): () => void {
  const doc = host.ownerDocument;
  kept.add(host);
  host.setAttribute('popover', 'manual');
  host.style.cssText = LAYER_STYLE;
  let modals: HTMLDialogElement[] = [];
  const container = () => modals.at(-1) ?? doc.body;
  const place = () => raise(host, container());

  const trackModals = () => {
    const open = [...doc.querySelectorAll<HTMLDialogElement>('dialog:modal')];
    const next = [...modals.filter((dialog) => open.includes(dialog)), ...open.filter((dialog) => !modals.includes(dialog))];
    if (next.length === modals.length && next.every((dialog, index) => dialog === modals[index])) return;
    modals = next;
    watch();
    place();
  };
  const onToggle = (event: Event) => {
    if (!kept.has(event.target as Element) && (event as ToggleEvent).newState === 'open') place();
  };

  const observer = new MutationObserver(trackModals);
  /** Removing an open modal dialog changes no attribute, so the tree is watched while one is open. */
  const watch = () => observer.observe(doc, {
    subtree: true, attributes: true, attributeFilter: ['open'], childList: modals.length > 0,
  });
  watch();
  doc.addEventListener('toggle', onToggle, true);
  doc.addEventListener('fullscreenchange', place);
  trackModals();
  place();
  return () => {
    observer.disconnect();
    doc.removeEventListener('toggle', onToggle, true);
    doc.removeEventListener('fullscreenchange', place);
    if (host.matches(':popover-open')) host.hidePopover();
    host.remove();
    kept.delete(host);
  };
}
