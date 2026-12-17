import { err, ok, PICTURE_TYPES, type Note, type NoteId, type PictureType } from './note';
import type { NotesPort } from './types';

/** A notes port that keeps notes in memory, for tests and the demo page. */
export function memoryNotes(initial: readonly Note[] = []): NotesPort & { readonly notes: readonly Note[] } {
  let notes = initial;
  const pictures = new Map<NoteId, Blob>();
  const listeners = new Set<(notes: readonly Note[]) => void>();
  const change = (updated: readonly Note[]) => {
    notes = updated;
    listeners.forEach((listener) => listener(notes));
  };
  const absent = err({ reason: 'absent' as const });
  const replace = (note: Note) => change(notes.map((candidate) => (candidate.id === note.id ? note : candidate)));
  return {
    get notes() {
      return notes;
    },
    async list() {
      return ok(notes);
    },
    async create(note) {
      const held = notes.find((candidate) => candidate.id === note.id);
      if (held) return ok(held);
      change([...notes, note]);
      return ok(note);
    },
    async edit(id, text) {
      const note = notes.find((candidate) => candidate.id === id);
      if (!note) return absent;
      const edited = { ...note, text };
      replace(edited);
      return ok(edited);
    },
    async delete(id) {
      if (!notes.some((candidate) => candidate.id === id)) return absent;
      pictures.delete(id);
      change(notes.filter((candidate) => candidate.id !== id));
      return ok(undefined);
    },
    async picture(id) {
      const picture = pictures.get(id);
      return picture ? ok(picture) : absent;
    },
    async setPicture(id, picture) {
      const note = notes.find((candidate) => candidate.id === id);
      if (!note) return absent;
      if (picture && !(PICTURE_TYPES as readonly string[]).includes(picture.type)) return err({ reason: 'refused' as const });
      const { picture: _old, ...rest } = note;
      const updated: Note = picture ? { ...rest, picture: { type: picture.type as PictureType } } : rest;
      if (picture) pictures.set(id, picture);
      else pictures.delete(id);
      replace(updated);
      return ok(updated);
    },
    follow(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
