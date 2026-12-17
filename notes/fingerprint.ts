import { FINGERPRINT_TEXT, NOTE_LIMITS, type Fingerprint, type Region } from './note';

/**
 * Fingerprints page elements and finds them again after a re-render, following web-remarq: an element is found first
 * by its id, then by its path if the element there still looks like it, then by the best-scoring element of its tag.
 */

const STABLE_ATTRIBUTES = [
  'data-testid', 'data-test', 'data-cy', 'data-qa', 'data-id', 'data-key', 'data-value', 'data-command',
  'role', 'name', 'type', 'aria-label', 'title', 'alt', 'href', 'placeholder', 'for',
];
/** Class names emitted by CSS-in-JS and CSS modules, which change between builds. */
const GENERATED_CLASS = /^(css|sc|jsx|emotion|svelte)-|^_|[_-][a-zA-Z0-9]*\d[a-zA-Z0-9]*$/;
const ACCEPT = 6;
/** What standing at the element's old path counts for. */
const AT_PATH = 4;

function textOf(element: Element): string {
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, FINGERPRINT_TEXT);
}

function pathOf(element: Element): string {
  const segments: string[] = [];
  let current: Element | null = element;
  while (current && current !== current.ownerDocument.body && current !== current.ownerDocument.documentElement) {
    if (current !== element && current.id) {
      segments.unshift(`#${CSS.escape(current.id)}`);
      return segments.join(' > ');
    }
    const tag = current.localName;
    let index = 1;
    for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.localName === tag) index += 1;
    }
    segments.unshift(`${CSS.escape(tag)}:nth-of-type(${index})`);
    current = current.parentElement;
  }
  segments.unshift('body');
  return segments.join(' > ');
}

export function fingerprint(element: Element): Fingerprint {
  const attributes: Record<string, string> = {};
  for (const name of STABLE_ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value !== null) attributes[name] = value.slice(0, NOTE_LIMITS.attributeValue);
  }
  return {
    tag: element.localName,
    id: element.id.slice(0, NOTE_LIMITS.elementId) || null,
    attributes,
    classes: [...element.classList]
      .filter((name) => !GENERATED_CLASS.test(name) && name.length <= NOTE_LIMITS.className)
      .slice(0, NOTE_LIMITS.classes),
    text: textOf(element),
    path: pathOf(element),
  };
}

/** How much `element` looks like the element `print` was taken from. */
function score(print: Fingerprint, element: Element): number {
  if (element.localName !== print.tag) return -Infinity;
  let total = 0;
  for (const [name, value] of Object.entries(print.attributes)) {
    const current = element.getAttribute(name);
    if (current === value) total += name.startsWith('data-') ? 6 : 3;
    else total -= 2;
  }
  if (print.classes.length) {
    const shared = print.classes.filter((name) => element.classList.contains(name)).length;
    total += (2 * shared) / print.classes.length;
  }
  const text = textOf(element);
  if (text === print.text) total += print.text ? 6 : 1;
  else if (print.text && text && (text.startsWith(print.text) || print.text.startsWith(text))) total += 3;
  else if (print.text) total -= 4;
  return total;
}

/** The element in `doc` that `print` was taken from, or null if none looks enough like it. */
export function resolve(print: Fingerprint, doc: Document, skip: (element: Element) => boolean): Element | null {
  if (print.tag === 'body') return doc.body;
  if (print.id) {
    const byId = doc.getElementById(print.id);
    if (byId && byId.localName === print.tag && !skip(byId)) return byId;
  }
  const atPath = doc.querySelector(print.path);
  if (atPath && !skip(atPath) && score(print, atPath) + AT_PATH >= ACCEPT) return atPath;
  let best: Element | null = null;
  let bestScore = -Infinity;
  for (const candidate of doc.getElementsByTagName(print.tag)) {
    if (skip(candidate)) continue;
    const candidateScore = score(print, candidate);
    if (candidateScore >= ACCEPT && candidateScore > bestScore) {
      best = candidate;
      bestScore = candidateScore;
    }
  }
  return best;
}

/** How far, in CSS pixels, a region may stand outside an element's box and still be inside it. */
const CONTAIN_SLACK = 0.5;

/**
 * The smallest element whose box contains `region`: from the element at its centre, up through its ancestors to the
 * first whose box contains it, ending at the body.
 */
export function containerOf(region: Region, doc: Document, skip: (element: Element) => boolean): Element {
  const x = region.x + region.width / 2;
  const y = region.y + region.height / 2;
  const start = doc.elementsFromPoint(x, y).find((element) => !skip(element)) ?? doc.body;
  for (let element: Element | null = start; element && element !== doc.body; element = element.parentElement) {
    const box = element.getBoundingClientRect();
    if (box.left - CONTAIN_SLACK <= region.x && box.top - CONTAIN_SLACK <= region.y
      && box.right + CONTAIN_SLACK >= region.x + region.width && box.bottom + CONTAIN_SLACK >= region.y + region.height) {
      return element;
    }
  }
  return doc.body;
}
