import { afterAll, beforeAll } from 'bun:test';
import { chromium, webkit, type BrowserType, type Page } from 'playwright';
import bare from '../notes/demo/bare.html';
import demo from '../notes/demo/index.html';

/** The demo page of the notes layer and what its tests read of it. */

/** Serves the demo pages for the tests of one file, and gives the server once it is up. */
export function serveDemo(): { readonly url: URL } {
  let server: ReturnType<typeof Bun.serve> | null = null;
  beforeAll(() => {
    server = Bun.serve({ port: 0, routes: { '/': demo, '/bare': bare }, development: false });
  });
  afterAll(() => server?.stop(true));
  return { get url() { return server!.url; } };
}

export const LAYER = 'window-shell-notes';
export const LAUNCHER = '#notes-launcher';
export const layerHost = (page: Page) => page.locator(LAYER);
export const rail = (page: Page) => page.locator(`${LAYER} .rail`);
export const highlight = (page: Page) => page.locator(`${LAYER} .highlight`);
export const box = (page: Page) => page.locator(`${LAYER} .box`);
export const field = (page: Page) => page.locator(`${LAYER} textarea`);
export const pin = (page: Page, number: number) => page.locator(`${LAYER} .pin`, { hasText: new RegExp(`^${number}$`) });
export const pageEvents = (page: Page) => page.evaluate(() => window.pageEvents.length);
export const noteTexts = (page: Page) => page.evaluate(() => window.notes.notes.map((note) => note.text));
/** Waits until the note box is open with `text`; a press on the layer acts in the task after the click. */
export const fieldHolds = (page: Page, text: string) => page.waitForFunction((text) => {
  const node = document.querySelector('window-shell-notes')?.shadowRoot?.querySelector('textarea');
  return node?.value === text && node.checkVisibility();
}, text);
export const activeIs = (page: Page, state: boolean) => page.waitForFunction((state) => window.layer.active === state, state);
export const frames = (page: Page, count: number) => page.evaluate((count) => new Promise<void>((done) => {
  let left = count;
  const step = () => (--left <= 0 ? done() : requestAnimationFrame(step));
  requestAnimationFrame(step);
}), count);

/** Whether `pin`'s centre is at the top right corner of `element`. */
export async function pinIsOn(page: Page, number: number, selector: string): Promise<boolean> {
  const target = await page.locator(selector).boundingBox();
  const marker = await pin(page, number).boundingBox();
  if (!target || !marker) return false;
  const x = marker.x + marker.width / 2;
  const y = marker.y + marker.height / 2;
  return Math.abs(x - (target.x + target.width)) <= 2 && Math.abs(y - target.y) <= 2;
}

export async function activate(page: Page) {
  await page.click(LAUNCHER);
  await activeIs(page, true);
}

export async function noteOn(page: Page, selector: string, text: string) {
  await page.locator(selector).click();
  await field(page).fill(text);
  await field(page).press('Enter');
  await box(page).waitFor({ state: 'hidden' });
}

export const engines: [string, BrowserType][] = [['chromium', chromium], ['webkit', webkit]];

