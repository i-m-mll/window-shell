import { afterEach, beforeEach, expect, test } from 'bun:test';
import { installSettings } from '../browser/settings';

let page = { dispose() {}, scrollToSection(_: string) {} };
let root: HTMLElement;
let sectionTops: Record<string, number> = {};

beforeEach(() => {
  document.body.innerHTML = `
    <div class="shell-settings" id="root">
      <div class="shell-settings__layout">
        <nav class="shell-settings__nav">
          <input type="search" class="shell-settings__search">
          <button class="shell-settings__link" aria-controls="appearance">Appearance</button>
          <button class="shell-settings__link" aria-controls="runs">Runs</button>
          <button class="shell-settings__link" aria-controls="shortcuts">Shortcuts</button>
        </nav>
        <div class="shell-settings__content">
          <section class="shell-settings__section" id="appearance">
            <h2 class="shell-settings__section-title">Appearance</h2>
            <div class="shell-settings__rows">
              <div class="shell-settings__row" id="theme"><span>Theme</span><select><option>Dark</option></select></div>
              <div class="shell-settings__row" id="density"><span>Density</span></div>
            </div>
          </section>
          <section class="shell-settings__section" id="runs">
            <h2 class="shell-settings__section-title">Runs</h2>
            <div class="shell-settings__rows">
              <div class="shell-settings__row" id="removal" data-settings-search-text="delete"><span>Removal threshold</span></div>
            </div>
          </section>
          <section class="shell-settings__section" id="shortcuts">
            <h2 class="shell-settings__section-title">Shortcuts</h2>
            <div class="shell-settings__rows">
              <div class="shell-settings__row" id="palette"><span>Command palette</span></div>
            </div>
          </section>
        </div>
      </div>
    </div>`;
  root = document.getElementById('root')!;
  sectionTops = { appearance: 0, runs: 400, shortcuts: 800 };
  for (const id of Object.keys(sectionTops)) {
    const section = document.getElementById(id)!;
    section.getBoundingClientRect = () => ({ top: sectionTops[id] - root.scrollTop, height: 300 }) as DOMRect;
  }
  page = installSettings(root);
});

afterEach(() => page.dispose());

const hidden = (id: string) => document.getElementById(id)!.hidden;
const linkHidden = (id: string) => document.querySelector<HTMLElement>(`[aria-controls="${id}"]`)!.hidden;
const current = () => document.querySelector('[aria-current]')?.getAttribute('aria-controls');
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));

function type(query: string) {
  const search = document.querySelector<HTMLInputElement>('.shell-settings__search')!;
  search.value = query;
  search.dispatchEvent(new Event('input', { bubbles: true }));
}

test('search hides the rows that do not match, and the sections and links it empties', () => {
  type('dens');
  expect([hidden('theme'), hidden('density')]).toEqual([true, false]);
  expect([hidden('runs'), linkHidden('runs'), hidden('shortcuts'), linkHidden('shortcuts')]).toEqual([true, true, true, true]);
  expect(linkHidden('appearance')).toBe(false);

  type('');
  expect(['theme', 'density', 'runs', 'shortcuts'].map(hidden)).toEqual([false, false, false, false]);
});

test("a row matches on its section's title and its search text as well as its own text", () => {
  type('appearance');
  expect([hidden('theme'), hidden('density'), hidden('runs')]).toEqual([false, false, true]);
  type('delete');
  expect([hidden('removal'), hidden('appearance')]).toEqual([false, true]);
});

test('a section rendered while a query is typed is filtered as it arrives', async () => {
  type('keep');
  const section = document.createElement('section');
  section.className = 'shell-settings__section';
  section.id = 'project';
  section.innerHTML = `<h2 class="shell-settings__section-title">This Project</h2>
    <div class="shell-settings__row" id="keep"><span>Keep superseded runs</span></div>
    <div class="shell-settings__row" id="request"><span>Run only on request</span></div>`;
  document.querySelector('.shell-settings__content')!.append(section);
  await Promise.resolve();
  expect([hidden('keep'), hidden('request'), hidden('project')]).toEqual([false, true, false]);
});

test('the current link follows the section at the top as the page scrolls', async () => {
  await frame();
  expect(current()).toBe('appearance');
  root.scrollTop = 450;
  root.dispatchEvent(new Event('scroll'));
  await frame();
  expect(current()).toBe('runs');
  expect(document.querySelectorAll('[aria-current]').length).toBe(1);
});

test('a link scrolls its section to the reading line', () => {
  const calls: ScrollToOptions[] = [];
  root.scrollTo = ((options: ScrollToOptions) => calls.push(options)) as typeof root.scrollTo;
  root.scrollTop = 100;
  document.querySelector<HTMLElement>('[aria-controls="shortcuts"]')!.click();
  expect(calls.map(call => call.top)).toEqual([800]);
});
