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

test('a tip shows the help its lookup holds when it is shown, below the name, and nothing for an id without help', async () => {
  document.body.innerHTML = '<button id="named" data-app-tip="Run" data-app-help="run">Run</button><span id="label" data-app-help="gain">Gain</span>';
  const help = new Map([['run', 'Start the step.']]);
  const dispose = installTooltips(document, { help: id => help.get(id) });
  const tip = () => document.getElementById('app-hover-tip');
  const hover = async (id: string) => {
    document.body.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    document.getElementById(id)!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    await settle(200);
  };
  await hover('named');
  expect([...tip()!.children].map(part => part.textContent)).toEqual(['Run', 'Start the step.']);
  await hover('label');
  expect(tip()).toBeNull();
  help.set('gain', 'Multiplies the input.');
  await hover('label');
  expect(tip()?.textContent).toBe('Multiplies the input.');
  help.clear();
  await hover('named');
  expect(tip()?.textContent).toBe('Run');
  dispose();
});
