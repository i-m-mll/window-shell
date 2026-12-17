import { noteText, validateNote, type Note } from '../../notes/note';

declare const self: { onmessage: (event: { data: unknown }) => void; postMessage(message: unknown): void };

self.onmessage = (event) => {
  const note = validateNote(event.data);
  self.postMessage({ text: note.ok ? noteText(note.value as Note, 3) : '', dom: typeof document !== 'undefined' });
};
