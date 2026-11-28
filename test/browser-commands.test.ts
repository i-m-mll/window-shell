import { expect, test } from 'bun:test';
import {
  installShortcuts, matchesShortcut, shortcutConflicts, shortcutFromEvent, shortcutLabel, withOverrides, type Command,
  type ShortcutOverrides,
} from '../browser/commands';

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

function command(id: string, extra: Partial<Command> = {}, runs: string[] = []): Command {
  return { id, title: id, enabled: true, run: () => runs.push(id), ...extra } as Command;
}

test('the primary modifier is Command on macOS and Ctrl elsewhere', () => {
  const palette = { key: 'K', primary: true } as const;
  expect(matchesShortcut(key({ key: 'k', code: 'KeyK', metaKey: true }), palette, 'mac')).toBe(true);
  expect(matchesShortcut(key({ key: 'k', code: 'KeyK', ctrlKey: true }), palette, 'mac')).toBe(false);
  expect(matchesShortcut(key({ key: 'k', code: 'KeyK', ctrlKey: true }), palette, 'other')).toBe(true);
  expect(matchesShortcut(key({ key: 'k', code: 'KeyK', metaKey: true }), palette, 'other')).toBe(false);
  expect(shortcutLabel(palette, 'mac')).toBe('⌘K');
  expect(shortcutLabel(palette, 'other')).toBe('Ctrl+K');
});

test('a chord matches only with exactly its modifiers', () => {
  const undo = { key: 'Z', primary: true } as const;
  const redo = { key: 'Z', primary: true, shift: true } as const;
  const event = key({ key: 'Z', code: 'KeyZ', metaKey: true, shiftKey: true });
  expect(matchesShortcut(event, undo, 'mac')).toBe(false);
  expect(matchesShortcut(event, redo, 'mac')).toBe(true);
  const map = { key: '1', primary: true, control: true } as const;
  expect(matchesShortcut(key({ key: '1', code: 'Digit1', metaKey: true }), map, 'mac')).toBe(false);
  expect(matchesShortcut(key({ key: '1', code: 'Digit1', metaKey: true, ctrlKey: true }), map, 'mac')).toBe(true);
});

test('Option chords on digits and punctuation match by key position', () => {
  const inspector = { key: '0', primary: true, alt: true } as const;
  expect(matchesShortcut(key({ key: 'º', code: 'Digit0', metaKey: true, altKey: true }), inspector, 'mac')).toBe(true);
  const slot = { key: '\\', primary: true, alt: true } as const;
  expect(matchesShortcut(key({ key: '«', code: 'Backslash', metaKey: true, altKey: true }), slot, 'mac')).toBe(true);
});

test('a recorded shortcut matches the event that recorded it', () => {
  for (const platform of ['mac', 'other'] as const) {
    const event = key({ key: 'g', code: 'KeyG', [platform === 'mac' ? 'metaKey' : 'ctrlKey']: true, shiftKey: true });
    expect(matchesShortcut(event, shortcutFromEvent(event, platform), platform)).toBe(true);
  }
  expect(shortcutFromEvent(key({ key: 'Shift', code: 'ShiftLeft', shiftKey: true }), 'mac')).toBeUndefined();
});

test("a user's override replaces or removes a default shortcut", () => {
  const commands = [command('run', { shortcut: { key: 'R', primary: true } }), command('stop', { shortcut: { key: '.', primary: true } })];
  const overrides: ShortcutOverrides = { run: { key: 'Enter', primary: true }, stop: null };
  const [run, stop] = withOverrides(commands, overrides);
  expect(run.shortcut).toEqual({ key: 'Enter', primary: true });
  expect(stop.shortcut).toBeUndefined();
  expect(withOverrides(commands, {})[0].shortcut).toEqual({ key: 'R', primary: true });
});

test('shortcuts conflict where both commands can apply at once', () => {
  const f2 = { key: 'F2' };
  expect(shortcutConflicts([
    command('renameStep', { shortcut: f2, context: 'map' }), command('renameElement', { shortcut: f2, context: 'canvas' }),
  ])).toEqual([]);
  expect(shortcutConflicts([
    command('renameStep', { shortcut: f2, context: 'map' }), command('rename', { shortcut: f2 }),
    command('modelRename', { shortcut: f2, context: 'map' }),
  ]).map(({ ids }) => [...ids].sort())).toEqual([['modelRename', 'rename', 'renameStep']]);
  const defaults = [command('run', { shortcut: { key: 'R', primary: true } }), command('stop', { shortcut: { key: '.', primary: true } })];
  expect(shortcutConflicts(defaults)).toEqual([]);
  expect(shortcutConflicts(withOverrides(defaults, { stop: { key: 'r', primary: true } }))[0]?.ids).toEqual(['run', 'stop']);
});

test('the dispatcher runs the first applicable command and honours overrides', () => {
  const runs: string[] = [];
  let overrides: ShortcutOverrides = {};
  const commands = [
    command('canvasRun', { shortcut: { key: 'R', primary: true }, context: 'canvas' }, runs),
    command('run', { shortcut: { key: 'R', primary: true } }, runs),
  ];
  const dispose = installShortcuts(document, {
    commands: () => commands, overrides: () => overrides, platform: 'mac',
    applies: target => target.context !== 'canvas',
  });
  const press = (init: KeyboardEventInit) => {
    const event = key(init);
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(press({ key: 'r', code: 'KeyR', metaKey: true })).toBe(true);
  expect(runs).toEqual(['run']);
  overrides = { run: { key: 'Enter', primary: true } };
  expect(press({ key: 'r', code: 'KeyR', metaKey: true })).toBe(false);
  press({ key: 'Enter', code: 'Enter', metaKey: true });
  expect(runs).toEqual(['run', 'run']);
  dispose();
  press({ key: 'Enter', code: 'Enter', metaKey: true });
  expect(runs).toEqual(['run', 'run']);
});

test('a disabled command takes its key without running, and a text field keeps its editing chords', () => {
  const runs: string[] = [];
  const commands = [
    command('stop', { shortcut: { key: '.', primary: true }, enabled: false, reason: 'Nothing is running' }, runs),
    command('undo', { shortcut: { key: 'Z', primary: true } }, runs),
    command('palette', { shortcut: { key: 'K', primary: true } }, runs),
  ];
  const dispose = installShortcuts(document, { commands: () => commands, platform: 'mac' });
  document.body.innerHTML = '<input id="field">';
  const field = document.getElementById('field')!;
  const stop = key({ key: '.', code: 'Period', metaKey: true });
  document.body.dispatchEvent(stop);
  expect(stop.defaultPrevented).toBe(true);
  field.dispatchEvent(key({ key: 'z', code: 'KeyZ', metaKey: true }));
  field.dispatchEvent(key({ key: 'k', code: 'KeyK', metaKey: true }));
  document.body.dispatchEvent(key({ key: 'z', code: 'KeyZ', metaKey: true }));
  expect(runs).toEqual(['palette', 'undo']);
  dispose();
});

test('a held key runs only a command that repeats, and the other still takes the key', () => {
  const runs: string[] = [];
  const commands = [
    command('next', { shortcut: { key: 'ArrowDown' }, repeats: true }, runs),
    command('back', { shortcut: { key: '[', primary: true } }, runs),
  ];
  const dispose = installShortcuts(document, { commands: () => commands, platform: 'mac' });
  for (const repeat of [false, true, true]) {
    document.body.dispatchEvent(key({ key: 'ArrowDown', code: 'ArrowDown', repeat }));
  }
  const held = key({ key: '[', code: 'BracketLeft', metaKey: true, repeat: true });
  document.body.dispatchEvent(key({ key: '[', code: 'BracketLeft', metaKey: true }));
  document.body.dispatchEvent(held);
  expect(runs).toEqual(['next', 'next', 'next', 'back']);
  expect(held.defaultPrevented).toBe(true);
  dispose();
});
