/**
 * A page with transient state for trying the notes layer: a launcher in the page's own chrome, a menu that closes on
 * an outside press, a combobox that closes when its input loses focus, a scrolling list that can re-render, an action
 * shown only while the pointer is over its card, a panned and zoomed canvas, an element moved by a CSS transition, a
 * modal dialog, a modal menu whose full-window backdrop closes it on a press, and a modal dialog whose box covers the
 * window. Every press, key and focus event the page sees is logged in `window.pageEvents`, from listeners on
 * the document and, in the capture phase, on the window.
 */

declare global {
  interface Window {
    pageEvents: string[];
    menuActions: string[];
    renderList(count: number): void;
  }
}

const LOGGED = [
  'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'touchstart', 'touchend',
  'keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'focusin', 'focusout', 'focus', 'blur',
];

document.body.innerHTML = `
  <header id="chrome"><span>Demo</span><button id="notes-launcher" aria-pressed="false">Notes</button></header>
  <main>
    <section>
      <button id="menu-button" aria-haspopup="menu">Actions</button>
      <div id="menu" class="menu" role="menu" hidden>
        <button role="menuitem" data-testid="rename">Rename</button>
        <button role="menuitem" data-testid="archive">Archive</button>
      </div>
    </section>
    <section>
      <input id="combo" role="combobox" aria-controls="combo-options" aria-expanded="false" placeholder="Fruit">
      <ul id="combo-options" class="options" role="listbox" hidden>
        <li role="option">Apple</li>
        <li role="option">Banana</li>
        <li role="option">Cherry</li>
      </ul>
    </section>
    <section><ul id="list" class="scroller"></ul></section>
    <section><div id="card" class="card">Card <button id="card-action" hidden>Edit</button></div></section>
    <section><div id="viewport" class="viewport"><div id="canvas" class="canvas"><div id="node" class="node">Node</div></div></div></section>
    <section><div id="mover" class="mover">Mover</div></section>
    <section>
      <button id="modal-menu-button" aria-haspopup="menu">More</button>
      <div id="modal-menu" class="menu" role="menu" hidden><button role="menuitem" data-testid="duplicate">Duplicate</button></div>
    </section>
  </main>
  <div id="backdrop" class="backdrop" role="presentation" hidden></div>
  <dialog id="modal"><p id="modal-text">Dialog</p><button id="modal-ok">OK</button></dialog>
  <dialog id="cover" class="cover"><button id="cover-button">Cover</button></dialog>
`;

const describe = (target: EventTarget | null): string => {
  if (!(target instanceof Element)) return target === document ? 'document' : target === window ? 'window' : String(target);
  return target.id ? `#${target.id}` : target.getAttribute('data-testid') ?? target.localName;
};

window.pageEvents = [];
window.menuActions = [];
for (const type of LOGGED) {
  window.addEventListener(type, (event) => window.pageEvents.push(`window:${type}@${describe(event.target)}`), true);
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

const modalMenu = document.getElementById('modal-menu')!;
const backdrop = document.getElementById('backdrop')!;
document.getElementById('modal-menu-button')!.addEventListener('click', () => {
  modalMenu.hidden = false;
  backdrop.hidden = false;
});
backdrop.addEventListener('pointerdown', () => {
  modalMenu.hidden = true;
  backdrop.hidden = true;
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

const card = document.getElementById('card')!;
const cardAction = document.getElementById('card-action')!;
card.addEventListener('pointerenter', () => { cardAction.hidden = false; });
card.addEventListener('pointerleave', () => { cardAction.hidden = true; });

const showPage = () => { document.body.dataset.page = location.hash || '#home'; };
window.addEventListener('hashchange', showPage);
showPage();

export {};
