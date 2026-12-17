import { memoryNotes, mountNotes, type NotesLayer } from '../index';

/**
 * A page with transient state for trying the notes layer: a menu that closes on an outside press, a combobox that
 * closes when its input loses focus, and a scrolling list that can re-render. Every event the page sees is logged in
 * `window.pageEvents`. `?layer=off` loads the page without the layer.
 */

declare global {
  interface Window {
    pageEvents: string[];
    notes: ReturnType<typeof memoryNotes>;
    layer: NotesLayer | null;
    renderList(count: number): void;
    menuActions: string[];
  }
}

const LOGGED = [
  'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
  'keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'focusin', 'focusout', 'focus', 'blur',
];

function describe(target: EventTarget | null): string {
  if (!(target instanceof Element)) return target === document ? 'document' : target === window ? 'window' : String(target);
  return target.id ? `#${target.id}` : target.getAttribute('data-testid') ?? target.localName;
}

window.pageEvents = [];
window.menuActions = [];
for (const type of LOGGED) {
  document.addEventListener(type, (event) => window.pageEvents.push(`${type}@${describe(event.target)}`), true);
}

const menuButton = document.getElementById('menu-button')!;
const menu = document.getElementById('menu')!;
menuButton.addEventListener('click', () => { menu.hidden = !menu.hidden; });
document.addEventListener('pointerdown', (event) => {
  if (!menu.hidden && !menu.contains(event.target as Node) && event.target !== menuButton) menu.hidden = true;
}, true);
for (const item of menu.querySelectorAll<HTMLButtonElement>('[role=menuitem]')) {
  item.addEventListener('click', () => {
    window.menuActions.push(item.dataset.testid!);
    menu.hidden = true;
  });
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') menu.hidden = true;
});

const combo = document.getElementById('combo') as HTMLInputElement;
const options = document.getElementById('combo-options')!;
const setOpen = (open: boolean) => {
  options.hidden = !open;
  combo.setAttribute('aria-expanded', String(open));
};
combo.addEventListener('focus', () => setOpen(true));
combo.addEventListener('blur', () => setOpen(false));
combo.addEventListener('keydown', (event) => { if (event.key === 'Escape') setOpen(false); });
options.addEventListener('mousedown', (event) => event.preventDefault());
options.addEventListener('click', (event) => {
  combo.value = (event.target as HTMLElement).textContent ?? '';
  setOpen(false);
});

const list = document.getElementById('list')!;
window.renderList = (count) => {
  list.replaceChildren(...Array.from({ length: count }, (_, index) => {
    const item = document.createElement('li');
    item.textContent = `Item ${index + 1}`;
    return item;
  }));
};
window.renderList(40);

window.notes = memoryNotes();
window.layer = new URLSearchParams(location.search).get('layer') === 'off' ? null : mountNotes({
  notes: window.notes,
  labels: {
    launcher: 'Interface notes',
    note: 'Note',
    save: 'Save',
    pin: (number) => `Note ${number}`,
    saveFailed: 'Not saved',
  },
});
