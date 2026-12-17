import { err, ok, type Note, type NoteDraft, type NotesPort } from './types';

/** A notes port that keeps notes in memory, for tests and the demo page. */
export function memoryNotes(initial: readonly Note[] = []): NotesPort & { readonly notes: readonly Note[] } {
  let notes = initial;
  let next = 1;
  const listeners = new Set<(notes: readonly Note[]) => void>();
  const change = (updated: readonly Note[]) => {
    notes = updated;
    listeners.forEach((listener) => listener(notes));
  };
  return {
    get notes() {
      return notes;
    },
    async list() {
      return ok(notes);
    },
    async create(draft: NoteDraft) {
      const note = { ...draft, id: `note-${next++}` };
      change([...notes, note]);
      return ok(note);
    },
    async edit(id, text) {
      const note = notes.find((candidate) => candidate.id === id);
      if (!note) return err({ reason: 'refused' as const });
      const edited = { ...note, text };
      change(notes.map((candidate) => (candidate.id === id ? edited : candidate)));
      return ok(edited);
    },
    async delete(id) {
      if (!notes.some((candidate) => candidate.id === id)) return err({ reason: 'refused' as const });
      change(notes.filter((candidate) => candidate.id !== id));
      return ok(undefined);
    },
    follow(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
