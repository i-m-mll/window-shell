import '../shield';
import './page';

/** The demo page as a host: the shield first, then the page, then the layer, loaded later, with an in-memory port. */

const { memoryNotes, mountNotes } = await import('../index');

declare global {
  interface Window {
    notes: ReturnType<typeof memoryNotes>;
    layer: ReturnType<typeof mountNotes>;
  }
}

window.notes = memoryNotes();
window.layer = mountNotes({
  notes: window.notes,
  page: () => location.hash || '#home',
  labels: {
    note: 'Note',
    save: 'Save',
    close: 'Close',
    pin: (number) => `Note ${number}`,
    saveFailed: 'Not saved',
  },
});
const launcher = document.getElementById('notes-launcher')!;
window.layer.launcher(launcher);
window.layer.follow((active) => launcher.setAttribute('aria-pressed', String(active)));
