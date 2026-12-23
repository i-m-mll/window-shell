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
  const press = (key: string) => act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
  const highlighted = () => document.querySelector('[cmdk-item][aria-selected="true"]')?.getAttribute('data-value');
  /** The row a screen reader is told of. */
  const announced = () => document.getElementById(input.getAttribute('aria-activedescendant') ?? '')?.getAttribute('data-value');
  return { events, type, enter, press, shown, highlighted, announced, render, unmount: () => act(() => root.unmount()) };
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

const off = false;

test('closer matches of the shown name come first, and within a rank the commands that apply', async () => {
  const runs: string[] = [];
  const commands = [
    make('duplicate', 'Duplicate Selected Step', runs, off), make('deleteAll', 'Use Developer Notes', runs),
    make('clear', 'Undelete Value', runs), make('step', 'Cannot Delete Step', runs, off), make('note', 'Quick-Delete Note', runs),
    make('trash', 'Delete Trash', runs, off), make('remove', 'Delete Operation', runs), make('file', 'delete File', runs),
  ];
  const view = palette(commands);
  const given = commands.map(({ id }) => id);
  expect(view.shown()).toEqual(given);
  expect(view.highlighted()).toBe('deleteAll');
  await view.type('Delete');
  expect(view.shown()).toEqual(['remove', 'file', 'trash', 'note', 'step', 'deleteAll', 'clear', 'duplicate']);
  expect(view.highlighted()).toBe('remove');
  expect(view.announced()).toBe('remove');
  await view.type('');
  expect(view.shown()).toEqual(given);
  expect(view.highlighted()).toBe('deleteAll');
  await view.unmount();
});

test('Return runs no looser match than the first row until the person moves to one', async () => {
  const runs: string[] = [];
  const commands = (enabled: boolean, more: Command[] = []) =>
    [make('value', 'Remove Deleted Value', runs), make('remove', 'Delete Operation', runs, enabled), ...more];
  const view = palette(commands(true));
  await view.type('delete');
  expect(view.highlighted()).toBe('remove');
  await view.render(commands(off));
  expect(view.shown()).toEqual(['remove', 'value']);
  const nothing = async () => {
    expect(view.highlighted()).toBeUndefined();
    expect(view.announced()).toBeUndefined();
    await view.enter();
    expect(runs).toEqual([]);
  };
  await nothing();
  await view.type('');
  await view.type('delete');
  await nothing();
  await view.render(commands(off, [make('deleted', 'Show Deleted', runs)]));
  await nothing();
  await view.press('ArrowDown');
  expect(view.highlighted()).toBe('value');
  expect(view.announced()).toBe('value');
  await view.render(commands(off));
  expect(view.highlighted()).toBe('value');
  await view.type('delet');
  await nothing();
  await act(() => {
    document.querySelector('[data-value="value"]')!.dispatchEvent(new Event('pointermove', { bubbles: true }));
  });
  expect(view.highlighted()).toBe('value');
  await view.type('dele');
  await nothing();
  await view.press('ArrowDown');
  await view.enter();
  expect(runs).toEqual(['value']);
  await view.type('delete');
  await view.render(commands(true));
  expect(view.highlighted()).toBe('remove');
  expect(view.announced()).toBe('remove');
  await view.unmount();
});
