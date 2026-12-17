import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chromium, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import demo from '../notes/demo/index.html';

/** The notes layer on the demo page, in real browser engines: what the page sees, and where the pins are. */

let server: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  server = Bun.serve({ port: 0, routes: { '/': demo }, development: false });
});
afterAll(() => server.stop(true));

const LAYER = 'window-shell-notes';
const launcher = (page: Page) => page.locator(`${LAYER} .launcher`);
const highlight = (page: Page) => page.locator(`${LAYER} .highlight`);
const box = (page: Page) => page.locator(`${LAYER} .box`);
const field = (page: Page) => page.locator(`${LAYER} textarea`);
const pin = (page: Page, number: number) => page.locator(`${LAYER} .pin`, { hasText: new RegExp(`^${number}$`) });
const visiblePins = (page: Page) => page.locator(`${LAYER} .pin:visible`);
const pageEvents = (page: Page) => page.evaluate(() => window.pageEvents.length);
const noteTexts = (page: Page) => page.evaluate(() => window.notes.notes.map((note) => note.text));
/** Waits until the note box is open with `text`; a press on the layer acts in the task after the click. */
const fieldHolds = (page: Page, text: string) => page.waitForFunction((text) => {
  const node = document.querySelector('window-shell-notes')?.shadowRoot?.querySelector('textarea');
  return node?.value === text && node.checkVisibility();
}, text);
const frames = (page: Page, count: number) => page.evaluate((count) => new Promise<void>((done) => {
  let left = count;
  const step = () => (--left <= 0 ? done() : requestAnimationFrame(step));
  requestAnimationFrame(step);
}), count);

/** Whether `pin`'s centre is at the top right corner of `element`. */
async function pinIsOn(page: Page, number: number, selector: string): Promise<boolean> {
  const target = await page.locator(selector).boundingBox();
  const marker = await pin(page, number).boundingBox();
  if (!target || !marker) return false;
  const x = marker.x + marker.width / 2;
  const y = marker.y + marker.height / 2;
  return Math.abs(x - (target.x + target.width)) <= 2 && Math.abs(y - target.y) <= 2;
}

async function activate(page: Page) {
  await launcher(page).click();
  await page.locator(`${LAYER} .launcher[aria-pressed=true]`).waitFor();
}

async function noteOn(page: Page, selector: string, text: string) {
  await page.locator(selector).click();
  await field(page).fill(text);
  await field(page).press('Enter');
  await box(page).waitFor({ state: 'hidden' });
}

const engines: [string, BrowserType][] = [['chromium', chromium], ['webkit', webkit]];

for (const [name, engine] of engines) {
  describe(name, () => {
    let browser: Browser;
    let page: Page;
    beforeAll(async () => { browser = await engine.launch(); });
    afterAll(async () => { await browser.close(); });

    const open = async (query = '') => {
      page = await browser.newPage({ viewport: { width: 900, height: 700 } });
      await page.goto(`${server.url}${query}`);
      if (!query) await launcher(page).waitFor();
    };
    const close = () => page.close();

    test('annotating an open menu leaves it open, unseen by the page; Escape cancels and then deactivates', async () => {
      await open();
      await page.click('#menu-button');
      const before = await pageEvents(page);

      await activate(page);
      await page.hover('[data-testid=rename]');
      await highlight(page).waitFor({ state: 'visible' });
      const item = await page.locator('[data-testid=rename]').boundingBox();
      const lit = await highlight(page).boundingBox();
      expect(lit).toEqual(item);

      await noteOn(page, '[data-testid=rename]', 'Rename is unclear');
      await pin(page, 1).waitFor({ state: 'visible' });
      expect(await pinIsOn(page, 1, '[data-testid=rename]')).toBe(true);

      await page.click('[data-testid=archive]');
      await box(page).waitFor({ state: 'visible' });
      await field(page).fill('discarded');
      await field(page).press('Escape');
      expect(await box(page).isVisible()).toBe(false);
      expect(await noteTexts(page)).toEqual(['Rename is unclear']);

      await pin(page, 1).click();
      await fieldHolds(page, 'Rename is unclear');
      await field(page).pressSequentially(' at all');
      await field(page).press('Escape');
      expect(await noteTexts(page)).toEqual(['Rename is unclear']);
      await pin(page, 1).click();
      await fieldHolds(page, 'Rename is unclear');
      await field(page).pressSequentially(' at all');
      await field(page).press('Enter');
      await box(page).waitFor({ state: 'hidden' });
      expect(await noteTexts(page)).toEqual(['Rename is unclear at all']);

      await page.keyboard.press('Escape');
      await page.locator(`${LAYER} .launcher[aria-pressed=false]`).waitFor();
      expect(await visiblePins(page).count()).toBe(0);

      expect(await page.locator('#menu').isVisible()).toBe(true);
      expect(await page.evaluate(() => window.menuActions)).toEqual([]);
      expect(await pageEvents(page)).toBe(before);

      await page.hover('#menu-button');
      await frames(page, 2);
      expect(await highlight(page).isVisible()).toBe(false);
      await close();
    }, 30_000);

    test('annotating an open combobox option keeps its input focused and the list open', async () => {
      await open();
      await page.click('#combo');
      await page.locator('#combo-options').waitFor({ state: 'visible' });
      const before = await pageEvents(page);

      await activate(page);
      await noteOn(page, '#combo-options li:nth-child(2)', 'Banana should come first');
      await pin(page, 1).waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await page.locator(`${LAYER} .launcher[aria-pressed=false]`).waitFor();

      await page.locator('#combo-options').waitFor({ state: 'visible' });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('combo');
      expect(await page.locator('#combo').inputValue()).toBe('');
      expect(await pageEvents(page)).toBe(before);

      await page.keyboard.type('a');
      expect(await page.locator('#combo').inputValue()).toBe('a');
      await close();
    }, 30_000);

    test('pins follow their elements through re-render, scroll and resize; a note whose element is gone keeps no pin', async () => {
      await open();
      await activate(page);
      await noteOn(page, '#list li:nth-child(2)', 'second');
      await noteOn(page, '#list li:nth-child(5)', 'fifth');
      expect(await pinIsOn(page, 1, '#list li:nth-child(2)')).toBe(true);
      expect(await pinIsOn(page, 2, '#list li:nth-child(5)')).toBe(true);

      await page.evaluate(() => window.renderList(40));
      await frames(page, 2);
      expect(await pinIsOn(page, 1, '#list li:nth-child(2)')).toBe(true);
      expect(await pinIsOn(page, 2, '#list li:nth-child(5)')).toBe(true);

      await page.evaluate(() => { document.getElementById('list')!.scrollTop = 60; });
      await frames(page, 2);
      expect(await pinIsOn(page, 2, '#list li:nth-child(5)')).toBe(true);
      expect(await pin(page, 1).isVisible()).toBe(false);

      await page.evaluate(() => { document.getElementById('list')!.scrollTop = 0; });
      await page.setViewportSize({ width: 700, height: 600 });
      await page.evaluate(() => { document.body.style.marginLeft = '120px'; });
      await frames(page, 3);
      expect(await pinIsOn(page, 1, '#list li:nth-child(2)')).toBe(true);
      expect(await pinIsOn(page, 2, '#list li:nth-child(5)')).toBe(true);

      await page.evaluate(() => window.renderList(3));
      await frames(page, 2);
      expect(await pinIsOn(page, 1, '#list li:nth-child(2)')).toBe(true);
      expect(await pin(page, 2).isVisible()).toBe(false);
      expect(await noteTexts(page)).toEqual(['second', 'fifth']);
      await close();
    }, 30_000);

    test('with the layer never activated, the page sees the same events in the same order', async () => {
      const script = async () => {
        await page.click('#menu-button');
        await page.click('[data-testid=rename]');
        await page.click('#combo');
        await page.keyboard.type('ap');
        await page.keyboard.press('Escape');
        await page.click('#list li:nth-child(3)');
        return page.evaluate(() => [window.pageEvents, window.menuActions]);
      };
      await open('?layer=off');
      const without = await script();
      await close();
      await open();
      const withLayer = await script();
      await close();
      expect(withLayer).toEqual(without);
    }, 30_000);

    test('inactive, the layer has no page listeners; active, a hover is one hit test a frame and still pins are not placed again', async () => {
      const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
      await context.addInitScript(() => {
        const calls = { listeners: [] as string[], hits: 0, rects: 0 };
        (window as unknown as { calls: typeof calls }).calls = calls;
        const add = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, ...rest: never[]) {
          if (this === window || this === document) calls.listeners.push(type);
          return add.call(this, type, ...rest);
        } as typeof add;
        const hit = Document.prototype.elementFromPoint;
        Document.prototype.elementFromPoint = function (this: Document, x: number, y: number) {
          calls.hits += 1;
          return hit.call(this, x, y);
        };
        const rect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function (this: Element) {
          calls.rects += 1;
          return rect.call(this);
        };
      });
      page = await context.newPage();
      const calls = () => page.evaluate(() => (window as unknown as { calls: { listeners: string[]; hits: number; rects: number } }).calls);

      await page.goto(`${server.url}?layer=off`);
      const pageOwn = (await calls()).listeners;
      await page.goto(`${server.url}`);
      await launcher(page).waitFor();
      const added = (await calls()).listeners.slice(pageOwn.length).filter((type) => !pageOwn.includes(type));
      expect(added.filter((type) => /pointer|mouse|click|key|focus|blur|touch|scroll|resize|input/.test(type))).toEqual([]);

      await activate(page);
      await noteOn(page, '#list li:nth-child(2)', 'second');
      await frames(page, 3);
      const idle = await calls();
      await frames(page, 10);
      expect((await calls()).rects).toBe(idle.rects);

      const start = await calls();
      const frameCount = await page.evaluate(() => new Promise<number>((done) => {
        let count = 0;
        const tick = () => { count += 1; requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        let moves = 0;
        const move = () => {
          const target = document.getElementById('list')!;
          target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 60 + moves, clientY: 400 }));
          if (++moves < 200) queueMicrotask(move);
          else setTimeout(() => done(count), 100);
        };
        move();
      }));
      const hits = (await calls()).hits - start.hits;
      expect(hits).toBeGreaterThan(0);
      expect(hits).toBeLessThanOrEqual(frameCount + 1);
      await context.close();
    }, 30_000);
  });
}
