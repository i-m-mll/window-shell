import type { Note, NoteId, PictureType } from './note';
import { PICTURE_TYPES } from './note';
import type { NotesPort, PortError } from './types';

/**
 * The layer's one authority for notes: the host's list, with every change the user made that the host has not yet
 * taken laid over it. A change is recorded at once and sent behind it, so the toolbar never waits on the host.
 *
 * Each note has at most one pending write, which later changes merge into: an edit of a note whose create has not
 * been sent changes the create, and deleting such a note removes it without the host ever seeing it. A write is sent
 * a step at a time; a step that fails goes back in front of whatever was recorded meanwhile and is tried again, after
 * a delay that grows with each failure and whenever the host's list arrives. A note shows as pending only once a step
 * for it has failed. A note the host answers it does not hold is settled: its writes are dropped, so no retry brings
 * back a note deleted elsewhere; and a note whose create has appeared in the host's list is never created again.
 */

type Write =
  | { readonly kind: 'create'; readonly note: Note; readonly picture: Blob | null }
  /** `text` and `picture` are absent when unchanged. */
  | { readonly kind: 'change'; readonly text?: string; readonly picture?: Blob | null }
  | { readonly kind: 'delete' };

type Step =
  | { readonly kind: 'create'; readonly note: Note }
  | { readonly kind: 'edit'; readonly text: string }
  | { readonly kind: 'picture'; readonly picture: Blob | null }
  | { readonly kind: 'delete' };

/** A note as the toolbar shows it. */
export type StoreNote = {
  readonly note: Note;
  /** Why the host has not taken the note's latest change, once a step of it has failed; else null. */
  readonly unsaved: Exclude<PortError, { reason: 'absent' }> | null;
};

export type NotesStore = {
  /** Every unsent note, in the order their pins are numbered. */
  notes(): readonly StoreNote[];
  /** Calls `listener` after each change to `notes()`, until the returned function is called. */
  subscribe(listener: () => void): () => void;
  /** Follows the host's list until the returned function is called. */
  follow(): () => void;
  create(note: Note, picture: Blob | null): void;
  edit(id: NoteId, text: string): void;
  setPicture(id: NoteId, picture: Blob | null): void;
  delete(id: NoteId): void;
  /** The note's picture, including one not yet taken by the host, or null. */
  picture(id: NoteId): Promise<Blob | null>;
  /** How many notes have a change the host has not yet taken. */
  pending(): number;
  /** Resolves once every step now being sent has been answered. */
  settled(): Promise<void>;
  /** Takes notes the host reports sent out of the toolbar before its list says so. */
  sent(ids: readonly NoteId[]): void;
  /** Stops retrying; writes still pending are dropped. */
  close(): void;
};

/** How long the store waits before retrying: `first` after one failure, doubling with each failure in a row up to `last`, in milliseconds. */
export type RetryDelays = { readonly first: number; readonly last: number };

export const RETRY_DELAYS: RetryDelays = { first: 500, last: 15_000 };

function merge(older: Write | undefined, newer: Write | undefined): Write | undefined {
  if (!older || !newer) return older ?? newer;
  if (older.kind === 'delete') return older;
  if (newer.kind === 'delete') return older.kind === 'create' ? undefined : newer;
  if (newer.kind === 'create') return newer;
  if (older.kind === 'create') {
    return {
      kind: 'create',
      note: newer.text === undefined ? older.note : { ...older.note, text: newer.text },
      picture: newer.picture === undefined ? older.picture : newer.picture,
    };
  }
  return {
    kind: 'change',
    ...(newer.text ?? older.text) !== undefined && { text: newer.text ?? older.text },
    ...(newer.picture !== undefined ? { picture: newer.picture } : older.picture !== undefined && { picture: older.picture }),
  };
}

/** The first step of `write`, and what is left of it. */
function split(write: Write): [Step, Write | undefined] {
  if (write.kind === 'delete') return [write, undefined];
  if (write.kind === 'create') {
    return [{ kind: 'create', note: write.note }, write.picture ? { kind: 'change', picture: write.picture } : undefined];
  }
  if (write.text !== undefined) {
    return [{ kind: 'edit', text: write.text }, write.picture !== undefined ? { kind: 'change', picture: write.picture } : undefined];
  }
  return [{ kind: 'picture', picture: write.picture ?? null }, undefined];
}

function asWrite(step: Step): Write {
  if (step.kind === 'create') return { kind: 'create', note: step.note, picture: null };
  if (step.kind === 'edit') return { kind: 'change', text: step.text };
  if (step.kind === 'picture') return { kind: 'change', picture: step.picture };
  return step;
}

function withPicture(note: Note, picture: Blob | null): Note {
  const { picture: _old, ...rest } = note;
  return picture && (PICTURE_TYPES as readonly string[]).includes(picture.type)
    ? { ...rest, picture: { type: picture.type as PictureType } }
    : rest;
}

export function createNotesStore(port: NotesPort, delays: RetryDelays = RETRY_DELAYS): NotesStore {
  let held: readonly Note[] = [];
  /** Every note the host has been seen to hold. */
  const seen = new Set<NoteId>();
  const pending = new Map<NoteId, Write>();
  const sending = new Map<NoteId, Promise<void>>();
  /** What the user last made of each note with a write outstanding: the note, or null once deleted. */
  const desired = new Map<NoteId, Note | null>();
  /** The pictures of notes with a picture write outstanding. */
  const pictures = new Map<NoteId, Blob | null>();
  const failures = new Map<NoteId, Exclude<PortError, { reason: 'absent' }>>();
  const sentIds = new Set<NoteId>();
  const listeners = new Set<() => void>();
  let shown: readonly StoreNote[] = [];
  let failuresInARow = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const compute = (): readonly StoreNote[] => {
    const entry = (note: Note): StoreNote => ({ note, unsaved: failures.get(note.id) ?? null });
    const listed = held.flatMap((note) => {
      if (sentIds.has(note.id)) return [];
      const mine = desired.get(note.id);
      if (mine === null) return [];
      return [entry(mine ?? note)];
    });
    const added = [...desired].flatMap(([id, note]) => (note && !seen.has(id) && !sentIds.has(id) ? [entry(note)] : []));
    return [...listed, ...added];
  };

  const emit = () => {
    shown = compute();
    listeners.forEach((listener) => listener());
  };

  /** Forgets what the user made of `id` once nothing about it is left to send. */
  const settle = (id: NoteId) => {
    if (pending.has(id) || sending.has(id)) return;
    desired.delete(id);
    pictures.delete(id);
    failures.delete(id);
  };

  const replaceHeld = (note: Note) => {
    seen.add(note.id);
    const index = held.findIndex((candidate) => candidate.id === note.id);
    held = index < 0 ? [...held, note] : held.map((candidate, at) => (at === index ? note : candidate));
  };

  const scheduleRetry = () => {
    if (retry || closed || !failures.size) return;
    const delay = Math.min(delays.first * 2 ** Math.max(failuresInARow - 1, 0), delays.last);
    retry = setTimeout(() => {
      retry = null;
      flush();
    }, delay);
  };

  const perform = (id: NoteId, step: Step) => {
    switch (step.kind) {
      case 'create': return port.create(step.note);
      case 'edit': return port.edit(id, step.text);
      case 'picture': return port.setPicture(id, step.picture);
      case 'delete': return port.delete(id);
    }
  };

  const run = async (id: NoteId) => {
    for (let write = pending.get(id); write && !closed; write = pending.get(id)) {
      const [step, rest] = split(write);
      if (rest) pending.set(id, rest);
      else pending.delete(id);
      const result = await perform(id, step);
      if (closed) return;
      if (result.ok) {
        failuresInARow = 0;
        failures.delete(id);
        if (step.kind === 'delete') held = held.filter((note) => note.id !== id);
        else replaceHeld(result.value as Note);
        continue;
      }
      if (result.error.reason === 'absent') {
        pending.delete(id);
        held = held.filter((note) => note.id !== id);
        desired.delete(id);
        failures.delete(id);
        break;
      }
      // A create the host's list has shown landed even though its answer did not.
      const unfinished = step.kind === 'create' && seen.has(id) ? undefined : asWrite(step);
      const putBack = merge(unfinished, pending.get(id));
      if (putBack) pending.set(id, putBack);
      else pending.delete(id);
      failures.set(id, result.error);
      failuresInARow += 1;
      break;
    }
  };

  const send = (id: NoteId) => {
    if (sending.has(id) || !pending.has(id) || closed) return;
    const running = run(id).finally(() => {
      sending.delete(id);
      settle(id);
      emit();
      scheduleRetry();
    });
    sending.set(id, running);
  };

  function flush() {
    for (const id of [...pending.keys()]) send(id);
  }

  const record = (id: NoteId, write: Write, note: Note | null) => {
    const merged = merge(pending.get(id), write);
    if (merged) pending.set(id, merged);
    else pending.delete(id);
    desired.set(id, note);
    settle(id);
    emit();
    send(id);
  };

  /** The note as the user last left it. */
  const current = (id: NoteId): Note | undefined => {
    const mine = desired.get(id);
    if (mine === null) return undefined;
    return mine ?? held.find((note) => note.id === id);
  };

  const receive = (list: readonly Note[]) => {
    held = list;
    const listed = new Set(list.map((note) => note.id));
    for (const note of list) seen.add(note.id);
    for (const id of sentIds) if (!listed.has(id)) sentIds.delete(id);
    for (const [id, write] of pending) {
      if (write.kind !== 'create' || !listed.has(id)) continue;
      const [, rest] = split(write);
      const hostText = list.find((note) => note.id === id)!.text;
      const remaining = merge(write.note.text === hostText ? undefined : { kind: 'change', text: write.note.text }, rest);
      if (remaining) pending.set(id, remaining);
      else pending.delete(id);
      settle(id);
    }
    emit();
    if (retry) {
      clearTimeout(retry);
      retry = null;
    }
    flush();
  };

  return {
    notes: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    follow() {
      let followed = false;
      let stopped = false;
      const stop = port.follow((list) => {
        followed = true;
        receive(list);
      });
      void port.list().then((result) => {
        if (result.ok && !followed && !stopped) receive(result.value);
      });
      return () => {
        stopped = true;
        stop();
      };
    },
    create(note, picture) {
      if (picture) pictures.set(note.id, picture);
      record(note.id, { kind: 'create', note, picture }, withPicture(note, picture));
    },
    edit(id, text) {
      const note = current(id);
      if (note && note.text !== text) record(id, { kind: 'change', text }, { ...note, text });
    },
    setPicture(id, picture) {
      const note = current(id);
      if (!note) return;
      pictures.set(id, picture);
      record(id, { kind: 'change', picture }, withPicture(note, picture));
    },
    delete(id) {
      if (current(id)) record(id, { kind: 'delete' }, null);
    },
    async picture(id) {
      if (pictures.has(id)) return pictures.get(id)!;
      if (!current(id)?.picture) return null;
      const result = await port.picture(id);
      return result.ok ? result.value : null;
    },
    pending: () => new Set([...pending.keys(), ...sending.keys()]).size,
    async settled() {
      await Promise.all(sending.values());
    },
    sent(ids) {
      for (const id of ids) sentIds.add(id);
      emit();
    },
    close() {
      closed = true;
      if (retry) clearTimeout(retry);
      retry = null;
      listeners.clear();
    },
  };
}
