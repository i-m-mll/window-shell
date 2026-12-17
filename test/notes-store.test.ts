import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Browser, BrowserContext, Page } from 'playwright';
import { activate, activeIs, box, engines, field, fieldHolds, LAUNCHER, LAYER, noteOn, noteTexts, pin, pinIsOn, serveDemo } from './notesDemo';

/**
 * The notes layer with its host's ports, on the demo page: notes kept through the `notes` port across reloads and
 * windows, writes the port refuses, the list, pictures through `capture`, Send, and the host declaration.
 */

const server = serveDemo();

const listControl = (page: Page) => page.locator(`${LAYER} .list-control`);
const items = (page: Page) => page.locator(`${LAYER} .panel .item`);
const sendControl = (page: Page) => page.locator(`${LAYER} .send-control`);
const sendFailure = (page: Page) => page.locator(`${LAYER} .send-failure`);
const destination = (page: Page, label: string) => page.locator(`${LAYER} .menu [role=menuitem]`, { hasText: label });
const addPicture = (page: Page) => page.locator(`${LAYER} .add-picture`);
const preview = (page: Page) => page.locator(`${LAYER} .preview`);
const stored = (page: Page) => page.evaluate(() => window.notes.notes);
const pinCount = (page: Page) => page.locator(`${LAYER} .pin:not([hidden])`).count();
const setFault = (page: Page, method: string, error: unknown) =>
  page.evaluate(([method, error]) => { (window.faults as Record<string, unknown>)[method as string] = error; }, [method, error]);

for (const [name, engine] of engines) {
  describe(name, () => {
    let browser: Browser;
    let context: BrowserContext;
    beforeAll(async () => { browser = await engine.launch(); });
    afterAll(async () => { await browser.close(); });

    /** A window on the demo page in the test's one context, whose windows share their notes. */
    const open = async (query = '') => {
      const page = await context.newPage();
      await page.goto(new URL(`/${query}`, server.url).href);
      await page.waitForFunction(() => window.layer !== undefined);
      return page;
    };
    const fresh = async () => {
      context = await browser.newContext({ viewport: { width: 900, height: 700 } });
    };

    test('notes outlast a reload and are shared by a second window, which sees a change without a reload', async () => {
      await fresh();
      const first = await open();
      const second = await open();
      await activate(first);
      await noteOn(first, '#node', 'one');
      await activate(second);
      await pin(second, 1).waitFor({ state: 'visible' });
      expect(await pinIsOn(second, 1, '#node')).toBe(true);

      await noteOn(first, '#card', 'two');
      await pin(second, 2).waitFor({ state: 'visible' });
      expect(await pinIsOn(second, 2, '#card')).toBe(true);

      await first.reload();
      await first.waitForFunction(() => window.layer !== undefined);
      await activate(first);
      await pin(first, 2).waitFor({ state: 'visible' });
      expect(await pinIsOn(first, 1, '#node')).toBe(true);
      expect(await noteTexts(first)).toEqual(['one', 'two']);
      await context.close();
    }, 30_000);

    test('a refused write stays, shown as pending, and is retried; a retry never brings back a note deleted elsewhere', async () => {
      await fresh();
      const first = await open('?retry=5');
      await activate(first);
      await setFault(first, 'create', { reason: 'refused', label: 'Disk full' });
      await noteOn(first, '#node', 'one');
      await first.locator(`${LAYER} .pin[data-unsaved][title="Disk full"]`).waitFor({ state: 'visible' });
      expect(await stored(first)).toEqual([]);
      await listControl(first).click();
      await items(first).first().locator('.unsaved').waitFor();
      expect(await items(first).first().locator('.unsaved').textContent()).toBe('Disk full');

      await setFault(first, 'create', null);
      await first.locator(`${LAYER} .pin:not([data-unsaved])`).waitFor({ state: 'visible' });
      expect(await noteTexts(first)).toEqual(['one']);
      expect(await items(first).first().locator('.unsaved').count()).toBe(0);

      const second = await open();
      await activate(second);
      await setFault(first, 'create', 'lost');
      await noteOn(first, '#card', 'lost answer');
      await second.waitForFunction(() => window.notes.notes.length === 2);
      await listControl(second).click();
      await items(second).nth(1).locator('.delete').click();
      await second.waitForFunction(() => window.notes.notes.length === 1);
      await setFault(first, 'create', null);
      await first.waitForFunction(() => window.layer.pending === 0);
      expect(await noteTexts(first)).toEqual(['one']);
      expect(await pinCount(first)).toBe(1);

      await setFault(first, 'edit', { reason: 'unavailable' });
      await pin(first, 1).click();
      await fieldHolds(first, 'one');
      await field(first).pressSequentially(' two');
      await field(first).press('Enter');
      await first.locator(`${LAYER} .pin[data-unsaved][title="Not saved"]`).waitFor({ state: 'visible' });

      await items(second).first().locator('.delete').click();
      await second.waitForFunction(() => window.notes.notes.length === 0);

      await setFault(first, 'edit', null);
      await first.waitForFunction(() => window.portCalls.at(-1) === 'edit', undefined, { timeout: 20_000 });
      expect(await stored(first)).toEqual([]);
      expect(await items(first).count()).toBe(0);
      expect(await pinCount(second)).toBe(0);
      await context.close();
    }, 30_000);

    test('the list shows every unsent note, and choosing one goes to its page and opens it at its pin', async () => {
      await fresh();
      const page = await open();
      await activate(page);
      await noteOn(page, '#node', 'on home');
      await page.evaluate(() => { location.hash = '#other'; });
      await noteOn(page, '#card', 'on other');
      await listControl(page).click();
      await items(page).nth(1).waitFor();
      expect(await items(page).locator('.text').allTextContents()).toEqual(['on home', 'on other']);

      await items(page).first().locator('.choose').click();
      await fieldHolds(page, 'on home');
      expect(await page.evaluate(() => location.hash)).toBe('');
      expect(await page.locator(`${LAYER} .pin[aria-current=true]`).textContent()).toBe('1');
      expect(await pinIsOn(page, 1, '#node')).toBe(true);
      const node = (await page.locator('#node').boundingBox())!;
      const drawn = (await box(page).boundingBox())!;
      expect(Math.abs(drawn.y - (node.y + node.height)) < 16 || Math.abs(drawn.y + drawn.height - node.y) < 16).toBe(true);
      await context.close();
    }, 30_000);

    test('a picture is taken of the note\'s element only when the user adds one, shown on the note, and removable', async () => {
      await fresh();
      const without = await open();
      await activate(without);
      await without.locator('#node').click();
      await box(without).waitFor({ state: 'visible' });
      expect(await addPicture(without).count()).toBe(0);
      await without.close();

      const page = await open('?capture');
      expect(await page.locator(LAYER).count()).toBe(0);
      await activate(page);
      expect(await page.locator(LAYER).getAttribute('data-window-shell-capture')).toBe('exclude');
      await noteOn(page, '#card', 'no picture');
      expect((await stored(page))[0]!.picture).toBeUndefined();

      await page.locator('#node').click();
      await box(page).waitFor({ state: 'visible' });
      expect(await preview(page).isVisible()).toBe(false);
      await addPicture(page).click();
      await preview(page).waitFor({ state: 'visible' });
      const node = (await page.locator('#node').boundingBox())!;
      const region = (await page.evaluate(() => window.captures))[0]!;
      expect([region.x, region.y, region.width, region.height].map(Math.round))
        .toEqual([node.x, node.y, node.width, node.height].map(Math.round));
      await field(page).fill('with picture');
      await field(page).press('Enter');
      await page.waitForFunction(() => window.notes.notes[1]?.picture?.type === 'image/png');

      await pin(page, 2).click();
      await fieldHolds(page, 'with picture');
      await preview(page).waitFor({ state: 'visible' });
      await page.locator(`${LAYER} .remove-picture`).click();
      await preview(page).waitFor({ state: 'hidden' });
      await field(page).press('Enter');
      await page.waitForFunction(() => window.notes.notes[1] && !window.notes.notes[1].picture);
      expect(await page.evaluate(() => window.captures.length)).toBe(1);
      await context.close();
    }, 30_000);

    test('a note Send did not send keeps its pin', async () => {
      await fresh();
      const page = await open('?send');
      await activate(page);
      await noteOn(page, '#node', 'one');
      await noteOn(page, '#card', 'two');
      const [first, second] = (await stored(page)).map((note) => note.id);
      await page.evaluate((id) => { window.sendOnly = [id]; }, second);
      await sendControl(page).click();
      await destination(page, 'Inbox').click();
      await page.waitForFunction(() => window.sent.length === 1);
      await page.waitForFunction(() => document.querySelector('window-shell-notes')?.shadowRoot?.querySelectorAll('.pin:not([hidden])').length === 1);
      expect((await stored(page)).map((note) => note.id)).toEqual([first]);
      expect(await pinIsOn(page, 1, '#node')).toBe(true);
      await context.close();
    }, 30_000);

    test('Send with one destination sends at once, without a menu', async () => {
      await fresh();
      const page = await open('?send&one');
      await activate(page);
      await noteOn(page, '#node', 'one');
      await sendControl(page).click();
      await page.waitForFunction(() => window.sent.length === 1);
      expect(await page.evaluate(() => window.sent[0]?.destination)).toBe('inbox');
      expect(await page.locator(`${LAYER} .menu [role=menuitem]`).count()).toBe(0);
      await context.close();
    }, 30_000);

    test('Send lists the destinations and sends the unsent notes once; a refusal keeps them and is stated on Send', async () => {
      await fresh();
      const without = await open();
      await activate(without);
      expect(await sendControl(without).count()).toBe(0);
      await without.close();

      const page = await open('?send');
      await activate(page);
      await noteOn(page, '#node', 'one');
      await noteOn(page, '#card', 'two');
      const ids = (await stored(page)).map((note) => note.id);

      await setFault(page, 'send', { reason: 'refused', label: 'Offline' });
      await sendControl(page).click();
      await destination(page, 'Archive').waitFor();
      expect(await page.locator(`${LAYER} .menu [role=menuitem]`).allTextContents()).toEqual(['Inbox', 'Archive']);
      await destination(page, 'Inbox').click();
      await sendFailure(page).waitFor({ state: 'visible' });
      expect(await sendFailure(page).textContent()).toBe('Offline');
      expect(await page.evaluate(() => window.sent)).toEqual([{ destination: 'inbox', notes: ids }]);
      expect(await pinCount(page)).toBe(2);

      await setFault(page, 'send', null);
      await sendControl(page).click();
      await destination(page, 'Archive').click();
      await page.waitForFunction(() => window.sent.length === 2);
      await sendFailure(page).waitFor({ state: 'hidden' });
      expect((await page.evaluate(() => window.sent))[1]).toEqual({ destination: 'archive', notes: ids });
      await page.waitForFunction(() => !document.querySelector('window-shell-notes')?.shadowRoot?.querySelector('.pin:not([hidden])'));
      await listControl(page).click();
      await page.locator(`${LAYER} .panel`).waitFor({ state: 'visible' });
      expect(await items(page).count()).toBe(0);
      expect(await stored(page)).toEqual([]);
      await context.close();
    }, 30_000);

    test("the host's problem with a note is stated on its pin and list row, and one with no note on Send", async () => {
      await fresh();
      const page = await open('?send');
      await activate(page);
      await noteOn(page, '#node', 'one');
      await noteOn(page, '#card', 'two');
      const [, second] = (await stored(page)).map((note) => note.id);
      await page.evaluate((id) => window.problems({ send: 'Not accepted', notes: { [id]: 'Too large' } }), second);
      await sendFailure(page).waitFor({ state: 'visible' });
      expect(await sendFailure(page).textContent()).toBe('Not accepted');
      expect(await page.locator(`${LAYER} .pin[data-unsaved]`).count()).toBe(1);
      expect(await pin(page, 2).getAttribute('title')).toBe('Too large');
      await listControl(page).click();
      expect(await items(page).nth(1).locator('.unsaved').textContent()).toBe('Too large');
      expect(await items(page).nth(0).locator('.unsaved').count()).toBe(0);

      await page.evaluate(() => window.problems({ send: null, notes: {} }));
      await sendFailure(page).waitFor({ state: 'hidden' });
      expect(await page.locator(`${LAYER} .pin[data-unsaved]`).count()).toBe(0);
      await context.close();
    }, 30_000);

    test('a layer the page did not bundle uses its declared launcher and picture port only at its own version', async () => {
      await fresh();
      const same = await open('?declare');
      expect(await same.evaluate(() => window.declared)).toBe('declared');
      await activate(same);
      await same.locator('#node').click();
      await box(same).waitFor({ state: 'visible' });
      expect(await addPicture(same).count()).toBe(1);
      await same.close();

      const other = await open('?declare&version=0');
      expect(await other.evaluate(() => window.declared)).toBe('version');
      await other.click(LAUNCHER);
      await other.waitForTimeout(100);
      expect(await other.evaluate(() => window.layer.active)).toBe(false);
      await other.evaluate(() => window.layer.activate());
      await activeIs(other, true);
      await other.locator('#node').click();
      await box(other).waitFor({ state: 'visible' });
      expect(await addPicture(other).count()).toBe(0);
      await context.close();
    }, 30_000);
  });
}
