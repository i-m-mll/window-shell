import { expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { installFade } from '../browser/fade';
import { StatusIndicator, type StatusTable } from '../react/indicators';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function sized(node: HTMLElement, width: number) {
  const box = { content: 0 };
  Object.defineProperty(node, 'clientWidth', { get: () => width });
  Object.defineProperty(node, 'scrollWidth', { get: () => box.content });
  return box;
}

test('the fade masks its text only while the text overflows', async () => {
  document.body.innerHTML = '<span id="title">Short</span>';
  const node = document.getElementById('title')!;
  const box = sized(node, 100);
  box.content = 60;
  const dispose = installFade(node);
  expect(node.hasAttribute('data-overflowing')).toBe(false);

  box.content = 240;
  node.textContent = 'A title far too long for its box';
  await settle();
  expect(node.hasAttribute('data-overflowing')).toBe(true);
  expect(node.dataset.appTip).toBe('A title far too long for its box');

  box.content = 80;
  node.textContent = 'Short again';
  await settle();
  expect(node.hasAttribute('data-overflowing')).toBe(false);
  expect(node.dataset.appTip).toBeUndefined();
  dispose();
});

const STATES: StatusTable<'running' | 'done'> = {
  running: { label: 'Running', color: '--status-info-fg', running: true },
  done: { label: 'Done', color: '--status-success-fg', icon: <svg data-testid="done-icon" /> },
};

test('a running entry shows the activity indicator in place of an icon', async () => {
  document.body.innerHTML = '<div id="host"></div>';
  const root = createRoot(document.getElementById('host')!);
  const host = document.getElementById('host')!;
  for (const display of ['state', 'icon'] as const) {
    await act(() => root.render(<StatusIndicator entry={STATES.running} display={display} />));
    expect(host.querySelector('.shell-activity')).not.toBeNull();
    await act(() => root.render(<StatusIndicator entry={STATES.done} display={display} />));
    expect(host.querySelector('.shell-activity')).toBeNull();
    expect(host.querySelector('[data-testid="done-icon"]')).not.toBeNull();
  }
  act(() => root.unmount());
});

/** What an enclosing control's accessible name gathers from its content: text, and the names of named descendants. */
function contentName(node: Element): string {
  if (node.getAttribute('aria-hidden') === 'true') return '';
  const label = node.getAttribute('aria-label');
  if (label !== null) return label;
  return [...node.childNodes].map(child => child.nodeType === 3 ? child.textContent ?? ''
    : child instanceof Element ? contentName(child) : '').join('');
}

test('an icon-form status describes itself without adding to the name of the row that contains it', async () => {
  document.body.innerHTML = '<div id="host"></div>';
  const root = createRoot(document.getElementById('host')!);
  for (const entry of [STATES.running, STATES.done]) {
    await act(() => root.render(<button type="button"><StatusIndicator entry={entry} display="icon" />Fix the rail</button>));
    const indicator = document.querySelector('.shell-status')!;
    expect(contentName(document.querySelector('button')!)).toBe('Fix the rail');
    expect(indicator.getAttribute('aria-description')).toBe(entry.label);
    expect(indicator.getAttribute('data-app-tip')).toBe(entry.label);
  }
  act(() => root.unmount());
});
