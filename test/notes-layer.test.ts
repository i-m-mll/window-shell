import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Browser, Page } from 'playwright';
import {
  activate, activeIs, box, engines, field, fieldHolds, frames, highlight, LAUNCHER, LAYER, layerHost, noteOn, noteTexts,
  pageEvents, pin, pinIsOn, rail, serveDemo,
} from './notesDemo';

/** The notes layer on the demo page, in real browser engines: what the page sees, and where the pins are. */

const server = serveDemo();

for (const [name, engine] of engines) {
  describe(name, () => {
    let browser: Browser;
    let page: Page;
    beforeAll(async () => { browser = await engine.launch(); });
    afterAll(async () => { await browser.close(); });

    const open = async (path = '/') => {
      page = await browser.newPage({ viewport: { width: 900, height: 700 } });
      await page.goto(new URL(path, server.url).href);
      if (path === '/') await page.waitForFunction(() => window.layer !== undefined);
    };
    const close = () => page.close();

    test('the launcher and the layer leave an open menu open and unseen; Escape cancels, then deactivates', async () => {
      await open();
      expect(await layerHost(page).count()).toBe(0);
      await page.click('#menu-button');
      const before = await pageEvents(page);
      const focused = await page.evaluate(() => document.activeElement?.id);

      await activate(page);
      await rail(page).waitFor({ state: 'visible' });
      const at = (await page.locator(LAUNCHER).boundingBox())!;
      const drawn = (await rail(page).boundingBox())!;
      expect(drawn.y).toBeGreaterThanOrEqual(at.y + at.height);
      expect(drawn.y - (at.y + at.height)).toBeLessThan(16);

      await page.hover('[data-testid=rename]');
      await highlight(page).waitFor({ state: 'visible' });
      expect(await highlight(page).boundingBox()).toEqual(await page.locator('[data-testid=rename]').boundingBox());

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
      await activeIs(page, false);
      expect(await layerHost(page).count()).toBe(0);

      await activate(page);
      await page.click(`${LAYER} .close`);
      await activeIs(page, false);
      await activate(page);
      await page.click(LAUNCHER);
      await activeIs(page, false);

      expect(await page.locator('#menu').isVisible()).toBe(true);
      expect(await page.evaluate(() => window.menuActions)).toEqual([]);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe(focused);
      expect(await page.evaluate((from) => window.pageEvents.slice(from), before)).toEqual([]);

      await page.hover('#menu-button');
      await frames(page, 2);
      expect(await layerHost(page).count()).toBe(0);
      await close();
    }, 30_000);

    test('a press of another button on the launcher reaches the page and leaves the layer as it is', async () => {
      await open();
      // The host's own context menu replaces the browser's.
      await page.evaluate(() => document.getElementById('notes-launcher')!.addEventListener('contextmenu', (event) => event.preventDefault()));
      for (const state of [false, true]) {
        if (state) await activate(page);
        const before = await pageEvents(page);
        await page.click(LAUNCHER, { button: 'right' });
        await frames(page, 2);
        const seen = await page.evaluate((from) => window.pageEvents.slice(from), before);
        expect(seen).toContain('contextmenu@#notes-launcher');
        expect(seen).toContain('mousedown@#notes-launcher');
        expect(await page.evaluate(() => window.layer.active)).toBe(state);
      }
      await close();
    }, 30_000);

    test('a press at the launcher through a menu backdrop or a modal dialog toggles the layer; a dialog control over it keeps its press', async () => {
      await open();
      const at = (await page.locator(LAUNCHER).boundingBox())!;
      const pressLauncher = () => page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      const isActive = () => page.evaluate(() => window.layer.active);
      const seenSince = (from: number) => page.evaluate((from) => window.pageEvents.slice(from), from);

      await page.click('#modal-menu-button');
      await page.locator('#modal-menu').waitFor({ state: 'visible' });
      let before = await pageEvents(page);
      await pressLauncher();
      expect(await isActive()).toBe(true);
      await pressLauncher();
      expect(await isActive()).toBe(false);
      expect(await page.locator('#modal-menu').isVisible()).toBe(true);
      expect(await seenSince(before)).toEqual([]);

      await page.mouse.click(at.x + at.width / 2, 400);
      await page.locator('#modal-menu').waitFor({ state: 'hidden' });

      await page.evaluate(() => (document.getElementById('cover') as HTMLDialogElement).showModal());
      before = await pageEvents(page);
      await pressLauncher();
      expect(await isActive()).toBe(true);
      await pressLauncher();
      expect(await isActive()).toBe(false);
      expect(await page.evaluate(() => (document.getElementById('cover') as HTMLDialogElement).open)).toBe(true);
      expect(await seenSince(before)).toEqual([]);

      await page.evaluate((at) => {
        const button = document.getElementById('cover-button')!;
        Object.assign(button.style, { left: `${at.x}px`, top: `${at.y}px`, width: `${at.width}px`, height: `${at.height}px` });
      }, at);
      before = await pageEvents(page);
      await pressLauncher();
      await frames(page, 2);
      expect(await seenSince(before)).toContain('click@#cover-button');
      expect(await isActive()).toBe(false);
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
      await activeIs(page, false);

      expect(await page.locator('#combo-options').isVisible()).toBe(true);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('combo');
      expect(await page.locator('#combo').inputValue()).toBe('');
      expect(await page.evaluate((from) => window.pageEvents.slice(from), before)).toEqual([]);

      await page.keyboard.type('a');
      expect(await page.locator('#combo').inputValue()).toBe('a');
      await close();
    }, 30_000);

    test('pins follow their elements through re-render, scroll, resize, pan, zoom and transition; a gone element keeps no pin', async () => {
      await open();
      await activate(page);
      await noteOn(page, '#list li:nth-child(2)', 'second');
      await noteOn(page, '#list li:nth-child(5)', 'fifth');
      await noteOn(page, '#node', 'node');
      await noteOn(page, '#mover', 'mover');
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

      await page.evaluate(() => { document.getElementById('canvas')!.style.transform = 'translate(30px, 20px) scale(1.5)'; });
      await frames(page, 2);
      expect(await pinIsOn(page, 3, '#node')).toBe(true);

      await page.evaluate(() => new Promise<void>((done) => {
        const mover = document.getElementById('mover')!;
        mover.addEventListener('transitionend', () => done(), { once: true });
        mover.classList.add('moved');
      }));
      await frames(page, 2);
      expect(await pinIsOn(page, 4, '#mover')).toBe(true);

      await page.setViewportSize({ width: 920, height: 600 });
      await page.evaluate(() => { document.querySelector('main')!.style.paddingLeft = '40px'; });
      await frames(page, 3);
      expect(await pinIsOn(page, 1, '#list li:nth-child(2)')).toBe(true);
      expect(await pinIsOn(page, 3, '#node')).toBe(true);

      await page.evaluate(() => window.renderList(3));
      await frames(page, 2);
      expect(await pinIsOn(page, 1, '#list li:nth-child(2)')).toBe(true);
      expect(await pin(page, 2).isVisible()).toBe(false);
      expect(await noteTexts(page)).toEqual(['second', 'fifth', 'node', 'mover']);
      await close();
    }, 30_000);

    test('a gone element\'s pin is not drawn on another element that only shares its text', async () => {
      await open();
      await page.evaluate(() => {
        const item = Object.assign(document.createElement('div'), { id: 'gone', className: 'palette-item', textContent: 'New Step' });
        item.setAttribute('role', 'option');
        item.setAttribute('data-value', 'newStep');
        document.querySelector('main')!.append(item);
      });
      await activate(page);
      await noteOn(page, '#gone', 'palette item');
      expect(await pinIsOn(page, 1, '#gone')).toBe(true);
      await page.evaluate(() => {
        document.getElementById('gone')!.remove();
        document.querySelector('section')!.prepend(Object.assign(document.createElement('div'), { textContent: 'New Step' }));
      });
      await frames(page, 3);
      expect(await pin(page, 1).isVisible()).toBe(false);
      await close();
    }, 30_000);

    test('an element shown only while the pointer is over its parent can be annotated', async () => {
      await open();
      await activate(page);
      await page.hover('#card');
      await page.locator('#card-action').waitFor({ state: 'visible' });
      await noteOn(page, '#card-action', 'Edit is hidden');
      expect(await pinIsOn(page, 1, '#card-action')).toBe(true);
      expect(await page.evaluate(() => window.pageEvents.filter((entry) => entry.includes('card-action')))).toEqual([]);
      await close();
    }, 30_000);

    test('in an open modal dialog the picker, box and pins work and the dialog stays open', async () => {
      await open();
      await activate(page);
      await page.evaluate(() => (document.getElementById('modal') as HTMLDialogElement).showModal());
      const before = await pageEvents(page);
      await page.hover('#modal-text');
      await highlight(page).waitFor({ state: 'visible' });
      await noteOn(page, '#modal-text', 'Dialog text');
      await pin(page, 1).waitFor({ state: 'visible' });
      expect(await pinIsOn(page, 1, '#modal-text')).toBe(true);
      await page.keyboard.press('Escape');
      await activeIs(page, false);
      expect(await page.evaluate(() => (document.getElementById('modal') as HTMLDialogElement).open)).toBe(true);
      expect(await page.evaluate((from) => window.pageEvents.slice(from), before)).toEqual([]);
      await close();
    }, 30_000);

    test('a pin or a list row pressed while the notes are read again still opens its note', async () => {
      await open();
      await activate(page);
      await noteOn(page, '#node', 'on node');
      /** Presses `target`, has the host send the notes again while the button is down, then releases it. */
      const pressAcrossRead = async (target: ReturnType<typeof pin>) => {
        const at = (await target.boundingBox())!;
        await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
        await page.mouse.down();
        await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage', { key: 'demo-notes' })));
        await frames(page, 2);
        await page.mouse.up();
      };
      await pressAcrossRead(pin(page, 1));
      await fieldHolds(page, 'on node');
      await field(page).press('Escape');
      await page.click(`${LAYER} .list-control`);
      await pressAcrossRead(page.locator(`${LAYER} .panel .choose`, { hasText: 'on node' }));
      await fieldHolds(page, 'on node');
      await close();
    }, 30_000);

    test('a note\'s pin shows only on the page it was made on', async () => {
      await open();
      await activate(page);
      await noteOn(page, '#node', 'home');
      await page.evaluate(() => { location.hash = '#other'; });
      await frames(page, 3);
      expect(await pin(page, 1).isVisible()).toBe(false);
      await page.evaluate(() => { location.hash = ''; });
      await frames(page, 3);
      expect(await pinIsOn(page, 1, '#node')).toBe(true);
      expect(await page.evaluate(() => window.notes.notes.map((note) => note.page))).toEqual(['#home']);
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
      await open('/bare');
      const without = await script();
      await close();
      await open();
      const withLayer = await script();
      await close();
      expect(withLayer).toEqual(without);
    }, 30_000);

    test('inactive, the layer adds no listener and no element; active, a hover is one hit test a frame and still pins are not placed again', async () => {
      const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
      await context.addInitScript(() => {
        const calls = { listeners: [] as string[], hits: 0, rects: 0 };
        (window as unknown as { calls: typeof calls }).calls = calls;
        const add = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (this: EventTarget, ...args: Parameters<typeof add>) {
          const type = args[0];
          if (this === window || this === document) calls.listeners.push(`${this === window ? 'window' : 'document'}:${type}`);
          return add.apply(this, args);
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
      type Calls = { listeners: string[]; hits: number; rects: number };
      const calls = () => page.evaluate(() => (window as unknown as { calls: Calls }).calls);

      await page.goto(new URL('/bare', server.url).href);
      /** The listeners added before Playwright adds its own. */
      const added = async () => {
        const listeners = (await calls()).listeners;
        const playwright = listeners.indexOf('window:__playwright_global_listeners_check__');
        return playwright < 0 ? listeners : listeners.slice(0, playwright);
      };
      const pageOwn = await added();
      await page.goto(server.url.href);
      await page.waitForFunction(() => window.layer !== undefined);
      const withLayer = await added();
      const shieldOwn = withLayer.slice(0, withLayer.length - pageOwn.length);
      expect(withLayer.slice(shieldOwn.length)).toEqual(pageOwn);
      expect(shieldOwn.every((entry) => entry.startsWith('window:'))).toBe(true);
      expect(await layerHost(page).count()).toBe(0);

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
