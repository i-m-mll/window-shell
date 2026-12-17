import { describe, expect, test } from 'bun:test';
import { NOTE_LIMITS, validateNote, type Note } from '../notes/note';

/** The note module: the one text form, the same wherever it is imported, and what it refuses. */

const NOTE: Note = {
  id: 'f3b9c1d2-0000-4000-8000-000000000001',
  page: '/projects/demo',
  text: 'Rename is unclear\nand too small',
  target: {
    tag: 'button',
    id: 'rename',
    attributes: { role: 'menuitem', 'data-testid': 'rename' },
    classes: ['item', 'primary'],
    text: 'Rename',
    path: '#menu > button:nth-of-type(1)',
  },
  context: { Source: 'web/src/Menu.tsx:42', Command: { id: 'step.rename' } },
};

const EXPECTED = [
  'Annotation 3: Rename is unclear',
  'and too small',
  'Page: /projects/demo',
  'Element: button#rename.item.primary role="menuitem" data-testid="rename"',
  'Location: #menu > button:nth-of-type(1)',
  'Element text: Rename',
  'Source: web/src/Menu.tsx:42',
  'Command: {"id":"step.rename"}',
].join('\n');

describe('note module', () => {
  test('a fixed note has the same text form from a daemon-side and a Worker-side import, neither with a DOM', async () => {
    const child = Bun.spawn(['bun', `${import.meta.dir}/fixtures/note-text.ts`, JSON.stringify(NOTE)], { stdout: 'pipe', stderr: 'pipe' });
    const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    expect(code).toBe(0);
    const { main, worker } = JSON.parse(out);
    expect(main).toEqual({ text: EXPECTED, dom: false });
    expect(worker).toEqual({ text: EXPECTED, dom: false });
  }, 10_000);

  test('a value that is not a note is refused, naming where', () => {
    const cases: [unknown, string, string][] = [
      [{ ...NOTE, extra: 1 }, 'extra', 'unknown-key'],
      [{ ...NOTE, text: '   ' }, 'text', 'empty'],
      [{ ...NOTE, text: 'x'.repeat(NOTE_LIMITS.text + 1) }, 'text', 'too-long'],
      [{ ...NOTE, id: 'has space' }, 'id', 'format'],
      [{ ...NOTE, target: { ...NOTE.target, attributes: { role: 3 } } }, 'target.attributes.role', 'type'],
      [{ ...NOTE, context: { Source: Number.NaN } }, 'context.Source', 'type'],
      [{ ...NOTE, picture: { type: 'image/gif' } }, 'picture.type', 'format'],
      [(({ page: _page, ...rest }) => rest)(NOTE), 'page', 'missing'],
    ];
    for (const [value, path, problem] of cases) expect(validateNote(value)).toEqual({ ok: false, error: { path, problem } });
    expect(validateNote({ ...NOTE, picture: { type: 'image/png' } }).ok).toBe(true);
  });
});
