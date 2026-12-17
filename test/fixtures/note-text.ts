/**
 * Prints the text form of a note read from argv, computed here and in a Worker, each importing the note module alone,
 * with whether each had a DOM.
 */
import { noteText, validateNote } from '../../notes/note';

const note = validateNote(JSON.parse(process.argv[2]!));
if (!note.ok) throw new Error(JSON.stringify(note.error));

const worker = new Worker(new URL('./note-text-worker.ts', import.meta.url).href);
const fromWorker = await new Promise<{ text: string; dom: boolean }>((done) => {
  worker.onmessage = (event) => done(event.data);
  worker.postMessage(note.value);
});
worker.terminate();
console.log(JSON.stringify({ main: { text: noteText(note.value, 3), dom: typeof document !== 'undefined' }, worker: fromWorker }));
