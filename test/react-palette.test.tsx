import { expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Command } from '../browser/commands';
import { CommandPalette } from '../react/palette';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function palette(commands: Command[]) {
  const events: string[] = [];
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const root = createRoot(host);
  const render = (list: Command[]) => act(() => root.render(
    <CommandPalette commands={list} close={() => events.push('close')} label="Commands" placeholder="Find" empty="None"
      platform="mac" />));
  render(commands);
  const input = document.querySelector('input')!;
  const type = (text: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const enter = () => act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  const shown = () => [...document.querySelectorAll('[cmdk-item]')].map(item => item.getAttribute('data-value'));
  return { events, type, enter, shown, render, unmount: () => act(() => root.unmount()) };
}

const make = (id: string, title: string, events: string[], enabled = true) =>
  ({ id, title, enabled, run: () => events.push(id) }) as Command;

test('the palette filters by what is typed and runs the chosen command after closing', async () => {
  const runs: string[] = [];
  const view = palette([make('run', 'Run', runs), make('stop', 'Stop', runs), make('settings', 'Settings', runs)]);
  await view.type('sett');
  expect(view.shown()).toEqual(['settings']);
  await view.enter();
  expect(view.events).toEqual(['close']);
  expect(runs).toEqual(['settings']);
  await view.unmount();
});

test('the palette skips disabled commands and runs one once it is enabled', async () => {
  const runs: string[] = [];
  const commands = (enabled: boolean) => [make('stop', 'Stop', runs, enabled), make('run', 'Run', runs)];
  const view = palette(commands(false));
  await view.enter();
  expect(runs).toEqual(['run']);
  runs.length = 0;
  await view.type('stop');
  await view.enter();
  expect(runs).toEqual([]);
  await view.render(commands(true));
  await view.enter();
  expect(runs).toEqual(['stop']);
  await view.unmount();
});
