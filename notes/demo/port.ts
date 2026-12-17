import { err, ok, PICTURE_TYPES, type Note, type NoteId, type NotesPort, type PictureType, type PortError, type Result } from '../types';

/**
 * The demo's notes port: notes kept in the page's local storage, so they outlast a reload and are shared by every
 * window of the origin, each told of another's change by the storage event. `window.faults` makes a method fail, or
 * with `lost` makes `create` do what was asked and then answer as if it could not be reached.
 */

export type Faults = Partial<Record<'create' | 'edit' | 'delete' | 'setPicture' | 'destinations' | 'send', PortError | 'lost'>>;

declare global {
  interface Window {
    faults: Faults;
    /** The methods called, in order, each with whether it failed by a fault. */
    portCalls: string[];
  }
}

const NOTES = 'demo-notes';
const PICTURES = 'demo-pictures';

const read = <T>(key: string, empty: T): T => JSON.parse(localStorage.getItem(key) ?? 'null') ?? empty;

const blobToDataUrl = (blob: Blob) => new Promise<string>((done) => {
  const reader = new FileReader();
  reader.onload = () => done(reader.result as string);
  reader.readAsDataURL(blob);
});

export function fault(method: keyof Faults): Result<never, PortError> | null {
  const error = window.faults[method];
  window.portCalls.push(error ? `${method}:fault` : method);
  return error && error !== 'lost' ? err(error) : null;
}

export function storageNotes(): NotesPort & { readonly notes: readonly Note[]; remove(ids: readonly NoteId[]): void } {
  window.faults = {};
  window.portCalls = [];
  const listeners = new Set<(notes: readonly Note[]) => void>();
  const notes = () => read<Note[]>(NOTES, []);
  const write = (next: readonly Note[]) => {
    localStorage.setItem(NOTES, JSON.stringify(next));
    listeners.forEach((listener) => listener(next));
  };
  const pictures = () => read<Record<NoteId, string>>(PICTURES, {});
  const absent = err({ reason: 'absent' as const });
  const replace = (note: Note) => write(notes().map((candidate) => (candidate.id === note.id ? note : candidate)));
  const onStorage = (event: StorageEvent) => {
    if (event.key === NOTES) listeners.forEach((listener) => listener(notes()));
  };
  return {
    get notes() {
      return notes();
    },
    remove(ids) {
      write(notes().filter((note) => !ids.includes(note.id)));
    },
    async list() {
      return ok(notes());
    },
    async create(note) {
      const failed = fault('create');
      if (failed) return failed;
      const held = notes().find((candidate) => candidate.id === note.id);
      if (held) return ok(held);
      write([...notes(), note]);
      return window.faults.create === 'lost' ? err({ reason: 'unavailable' }) : ok(note);
    },
    async edit(id, text) {
      const failed = fault('edit');
      if (failed) return failed;
      const note = notes().find((candidate) => candidate.id === id);
      if (!note) return absent;
      const edited = { ...note, text };
      replace(edited);
      return ok(edited);
    },
    async delete(id) {
      const failed = fault('delete');
      if (failed) return failed;
      if (!notes().some((note) => note.id === id)) return absent;
      write(notes().filter((note) => note.id !== id));
      return ok(undefined);
    },
    async picture(id) {
      const url = pictures()[id];
      return url ? ok(await (await fetch(url)).blob()) : absent;
    },
    async setPicture(id, picture) {
      const failed = fault('setPicture');
      if (failed) return failed;
      const note = notes().find((candidate) => candidate.id === id);
      if (!note) return absent;
      if (picture && !(PICTURE_TYPES as readonly string[]).includes(picture.type)) return err({ reason: 'refused' as const });
      const stored = pictures();
      if (picture) stored[id] = await blobToDataUrl(picture);
      else delete stored[id];
      localStorage.setItem(PICTURES, JSON.stringify(stored));
      const { picture: _old, ...rest } = note;
      const updated: Note = picture ? { ...rest, picture: { type: picture.type as PictureType } } : rest;
      replace(updated);
      return ok(updated);
    },
    follow(listener) {
      if (!listeners.size) window.addEventListener('storage', onStorage);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (!listeners.size) window.removeEventListener('storage', onStorage);
      };
    },
  };
}
