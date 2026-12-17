import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Browser, Page } from 'playwright';
import {
  activate, activeIs, box, engines, field, fieldHolds, frames, highlight, LAYER, noteOn, pin, rail, serveDemo,
} from './notesDemo';

/** Take Picture on the demo page, in real browser engines: the drag, the box it opens, the note it saves, and Escape. */

const server = serveDemo();

const takeControl = (page: Page) => page.locator(`${LAYER} .take-picture`);
const area = (page: Page) => page.locator(`${LAYER} .area`);
const preview = (page: Page) => page.locator(`${LAYER} .preview`);
const armedIs = (page: Page, state: boolean) =>
  page.waitForFunction((state) => document.querySelector('window-shell-notes')?.shadowRoot
    ?.querySelector('.take-picture')?.getAttribute('aria-pressed') === String(state), state);

type Box = { x: number; y: number; width: number; height: number };

async function dragOver(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
}

const near = (a: Box, b: Box, slack = 1.5) =>
  Math.abs(a.x - b.x) <= slack && Math.abs(a.y - b.y) <= slack
  && Math.abs(a.width - b.width) <= slack && Math.abs(a.height - b.height) <= slack;

/** Whether pin `number`'s centre is at the top right corner of `area`. */
async function pinAt(page: Page, number: number, area: Box): Promise<boolean> {
  const marker = await pin(page, number).boundingBox();
  if (!marker) return false;
  return Math.abs(marker.x + marker.width / 2 - (area.x + area.width)) <= 2 && Math.abs(marker.y + marker.height / 2 - area.y) <= 2;
}

for (const [name, engine] of engines) {
  describe(name, () => {
    let browser: Browser;
    beforeAll(async () => { browser = await engine.launch(); });
    afterAll(async () => { await browser.close(); });

    const open = async (query = '?capture', viewport = { width: 900, height: 700 }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      await page.goto(new URL(`/${query}`, server.url).href);
      await page.waitForFunction(() => window.layer !== undefined);
      return { page, context };
    };

    test('a drag with a menu open pictures the area as the page shows it, and the saved note\'s pin stays at the area through a scroll and a reload', async () => {
      const { page, context } = await open('?capture', { width: 900, height: 450 });
      await page.click('#menu-button');
      const before = await page.evaluate(() => window.pageEvents.length);
      await activate(page);
      await takeControl(page).click();
      await armedIs(page, true);

      const card = (await page.locator('#card').boundingBox())!;
      const from = { x: card.x + 10, y: card.y + 6 };
      const to = { x: card.x + 120, y: card.y + card.height - 6 };
      const dragged = { x: from.x, y: from.y, width: to.x - from.x, height: to.y - from.y };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 4 });
      await frames(page, 2);
      expect(near((await area(page).boundingBox())!, dragged)).toBe(true);
      expect(await highlight(page).isVisible()).toBe(false);
      await page.mouse.up();

      await preview(page).waitFor({ state: 'visible' });
      await armedIs(page, false);
      expect(await page.evaluate(() => window.capturedShown)).toEqual([['menu']]);
      expect(near((await page.evaluate(() => window.captures))[0]!, dragged)).toBe(true);
      expect(await area(page).isVisible()).toBe(true);
      await field(page).fill('Card spacing');
      await field(page).press('Enter');
      await box(page).waitFor({ state: 'hidden' });
      await page.waitForFunction(() => window.notes.notes[0]?.picture?.type === 'image/png');
      const note = await page.evaluate(() => window.notes.notes[0]!);
      expect(note.target.id).toBe('card');
      const region = note.region!;
      expect(near({
        x: card.x + region.x * card.width, y: card.y + region.y * card.height,
        width: region.width * card.width, height: region.height * card.height,
      }, dragged)).toBe(true);
      /** The note's area from the card as it is now, which grows once the pointer is over it. */
      const areaNow = async () => {
        const at = (await page.locator('#card').boundingBox())!;
        return { x: at.x + region.x * at.width, y: at.y + region.y * at.height, width: region.width * at.width, height: region.height * at.height };
      };

      expect(await page.locator('#menu').isVisible()).toBe(true);
      expect(await page.evaluate((from) => window.pageEvents.slice(from), before)).toEqual([]);
      expect(await page.evaluate(() => window.menuActions)).toEqual([]);

      await pin(page, 1).waitFor({ state: 'visible' });
      expect(await pinAt(page, 1, await areaNow())).toBe(true);
      await page.mouse.wheel(0, 120);
      await page.waitForFunction(() => scrollY > 0);
      await frames(page, 3);
      expect(await pinAt(page, 1, await areaNow())).toBe(true);

      await page.reload();
      await page.waitForFunction(() => window.layer !== undefined);
      await activate(page);
      await pin(page, 1).waitFor({ state: 'visible' });
      await frames(page, 2);
      expect(await pinAt(page, 1, await areaNow())).toBe(true);
      await pin(page, 1).click();
      await fieldHolds(page, 'Card spacing');
      await preview(page).waitFor({ state: 'visible' });
      expect(near((await area(page).boundingBox())!, await areaNow())).toBe(true);
      await context.close();
    }, 30_000);

    test('Escape undoes one level at a time: the box, the armed drag, then the layer; a short press makes nothing', async () => {
      const { page, context } = await open();
      await activate(page);
      await noteOn(page, '#node', 'node');
      await takeControl(page).click();
      await armedIs(page, true);

      const node = (await page.locator('#node').boundingBox())!;
      await dragOver(page, { x: node.x + 2, y: node.y + 2 }, { x: node.x + 6, y: node.y + 30 });
      await frames(page, 2);
      expect(await box(page).isVisible()).toBe(false);
      expect(await area(page).isVisible()).toBe(false);
      await armedIs(page, true);

      await pin(page, 1).click();
      await fieldHolds(page, 'node');
      expect(near((await area(page).boundingBox())!, node)).toBe(true);
      await field(page).press('Escape');
      await box(page).waitFor({ state: 'hidden' });
      await armedIs(page, true);
      await page.keyboard.press('Escape');
      await armedIs(page, false);
      expect(await page.evaluate(() => window.layer.active)).toBe(true);

      await takeControl(page).click();
      await armedIs(page, true);
      await dragOver(page, { x: 300, y: 300 }, { x: 420, y: 380 });
      await preview(page).waitFor({ state: 'visible' });
      await field(page).fill('discarded');
      await field(page).press('Escape');
      await box(page).waitFor({ state: 'hidden' });
      expect(await page.evaluate(() => window.notes.notes.map((note) => note.text))).toEqual(['node']);
      await page.keyboard.press('Escape');
      await activeIs(page, false);

      await page.evaluate(() => window.layer.takePicture());
      await activeIs(page, true);
      await armedIs(page, true);
      await takeControl(page).click();
      await armedIs(page, false);
      await context.close();
    }, 30_000);

    test('with no capture port the rail has no Take Picture and the layer\'s method does nothing', async () => {
      const { page, context } = await open('');
      await activate(page);
      await rail(page).waitFor({ state: 'visible' });
      expect(await takeControl(page).count()).toBe(0);
      await page.keyboard.press('Escape');
      await activeIs(page, false);
      await page.evaluate(() => window.layer.takePicture());
      await frames(page, 2);
      expect(await page.evaluate(() => window.layer.active)).toBe(false);
      await context.close();
    }, 30_000);
  });
}
