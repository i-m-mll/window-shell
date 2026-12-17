import '../shield';
import './page';
import { declareHost, HOST_GLOBAL } from '../host';
import type { CapturePort, Region, SendPort, SendProblems } from '../types';
import { fault, storageNotes } from './port';

/**
 * The demo page as a host: the shield first, then the page, then the layer, loaded later. Query parameters give the
 * layer more ports: `send` a Send port with two destinations (one with `one`) (which sends only `window.sendOnly` when that is set, and
 * states the problems `window.problems` gives), `capture` a picture port; `retry` sets the store's retry
 * delay, in milliseconds, for every failure. With `declare`, the page
 * declares its launcher and picture port under the host declaration, at the contract's version or at `version`, and
 * the layer, as one the page did not bundle, takes them from there.
 */

const options = new URLSearchParams(location.search);
const launcher = document.getElementById('notes-launcher')!;

declare global {
  interface Window {
    notes: ReturnType<typeof storageNotes>;
    layer: import('../layer').NotesLayer;
    captures: Region[];
    /** For each capture, the ids of the page's menus, options and hover actions shown when it was taken. */
    capturedShown: string[][];
    sent: { destination: string; notes: readonly string[] }[];
    /** When set, Send sends only these of the notes it is given. */
    sendOnly?: readonly string[];
    /** States the host's problems with sending. */
    problems: (problems: SendProblems) => void;
    declared: string;
  }
}

window.captures = [];
window.capturedShown = [];
window.sent = [];

const capture: CapturePort = async (region) => {
  window.captures.push(region);
  window.capturedShown.push([...document.querySelectorAll('[role=menu], [role=listbox], #card-action')]
    .filter((node) => node.checkVisibility()).map((node) => node.id));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(region.width)), Math.max(1, Math.round(region.height)));
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#3b82f6';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { ok: true, value: await canvas.convertToBlob({ type: 'image/png' }) };
};

if (options.has('declare')) {
  declareHost({ launcher, capture });
  const version = options.get('version');
  if (version) (window as unknown as Record<string, { version: number }>)[HOST_GLOBAL]!.version = Number(version);
}

const { declaredHost, mountNotes } = await import('../index');

window.notes = storageNotes();

const problemListeners = new Set<(problems: SendProblems) => void>();
window.problems = (problems) => problemListeners.forEach((listener) => listener(problems));

const send: SendPort = {
  async destinations() {
    const all = [{ id: 'inbox', label: 'Inbox' }, { id: 'archive', label: 'Archive' }];
    return fault('destinations') ?? { ok: true, value: options.has('one') ? all.slice(0, 1) : all };
  },
  async send(destination, notes) {
    window.sent.push({ destination, notes });
    const failed = fault('send');
    if (failed) return failed;
    const sent = window.sendOnly ? notes.filter((id) => window.sendOnly!.includes(id)) : notes;
    window.notes.remove(sent);
    return { ok: true, value: sent };
  },
  problems(listener) {
    problemListeners.add(listener);
    return () => { problemListeners.delete(listener); };
  },
};

const host = options.has('declare') ? declaredHost() : null;
window.declared = host?.kind ?? 'bundled';

window.layer = mountNotes({
  notes: window.notes,
  page: {
    current: () => location.hash || '#home',
    open: (page) => { location.hash = page === '#home' ? '' : page; },
  },
  labels: {
    note: 'Note',
    save: 'Save',
    close: 'Close',
    pin: (number) => `Note ${number}`,
    list: 'Notes',
    send: 'Send',
    delete: 'Delete',
    takePicture: 'Take Picture',
    addPicture: 'Add Picture',
    removePicture: 'Remove Picture',
    picture: 'Picture',
    pending: 'Not saved',
    pictureFailed: 'No picture',
    sendFailed: 'Not sent',
  },
  ...(options.has('send') && { send }),
  ...(options.has('capture') && { capture }),
  ...(host?.kind === 'declared' && host.capture && { capture: host.capture }),
}, options.has('retry') ? { retry: { first: Number(options.get('retry')), last: Number(options.get('retry')) } } : {});
if (!host || host.kind === 'declared') window.layer.launcher(host?.kind === 'declared' ? host.launcher : launcher);
window.layer.follow((active) => launcher.setAttribute('aria-pressed', String(active)));
