import { expect, test } from 'bun:test';
import { installTooltips } from '../browser/tooltip';

const settle = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('a shown tip follows its anchor when the anchor changes its tip', async () => {
  document.body.innerHTML = '<button id="anchor" data-app-tip="Run">Run</button>';
  const dispose = installTooltips(document);
  const anchor = document.getElementById('anchor')!;
  anchor.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  await settle(200);
  const tip = () => document.getElementById('app-hover-tip');
  expect(tip()?.textContent).toBe('Run');
  anchor.dataset.appTip = 'The Run is out of date';
  await settle(0);
  expect(tip()?.textContent).toBe('The Run is out of date');
  delete anchor.dataset.appTip;
  await settle(0);
  expect(tip()).toBeNull();
  dispose();
});

test('a tip for a control in an open modal dialog is shown inside that dialog, above the page', async () => {
  document.body.innerHTML = '<dialog id="modal"><button id="anchor" data-app-tip="Back · No earlier page">Back</button></dialog>';
  const modal = document.getElementById('modal') as HTMLDialogElement;
  modal.showModal();
  const dispose = installTooltips(document);
  document.getElementById('anchor')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  await settle(200);
  expect(document.getElementById('app-hover-tip')?.parentElement).toBe(modal);
  dispose();
  modal.close();
});
