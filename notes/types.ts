/** The contract between the notes layer and its host: the ports the host gives the layer, and the values they carry. */

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

/** Why a port could not do what was asked: it could not be reached, or it refused. */
export type PortError = { readonly reason: 'unavailable' | 'refused' };

/**
 * What identifies a page element across re-renders, after web-remarq's fingerprint: its stable attributes, its leading
 * text and its path from the nearest ancestor with an id.
 */
export type Fingerprint = {
  readonly tag: string;
  readonly id: string | null;
  /** Stable attributes: test ids, role, name, label, href and the like. */
  readonly attributes: Readonly<Record<string, string>>;
  /** Class names that do not look generated. */
  readonly classes: readonly string[];
  /** The element's text, collapsed and cut to a prefix. */
  readonly text: string;
  /** A selector from the nearest ancestor with an id, or from the body, by tag and position among siblings. */
  readonly path: string;
};

export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** What the host adds to a note about its element. */
export type NoteContext = Readonly<Record<string, JsonValue>>;

export type NoteId = string;

/** A note on a page element that has not been sent. */
export type Note = {
  readonly id: NoteId;
  /** The host's key for where the note was made; its pin shows only there. */
  readonly page: string;
  readonly text: string;
  readonly target: Fingerprint;
  readonly context: NoteContext;
};

export type NoteDraft = Omit<Note, 'id'>;

/** The host's notes not yet sent, in the order their pins are numbered. */
export type NotesPort = {
  list(): Promise<Result<readonly Note[], PortError>>;
  create(draft: NoteDraft): Promise<Result<Note, PortError>>;
  edit(id: NoteId, text: string): Promise<Result<Note, PortError>>;
  delete(id: NoteId): Promise<Result<void, PortError>>;
  /** Calls `listener` with the whole list each time it changes, until the returned function is called. */
  follow(listener: (notes: readonly Note[]) => void): () => void;
};

export type DestinationId = string;

/** A place the host can send notes to; its label is the host's word for it. */
export type Destination = { readonly id: DestinationId; readonly label: string };

/** What Send offers and what sending does. */
export type SendPort = {
  destinations(): Promise<Result<readonly Destination[], PortError>>;
  send(destination: DestinationId, notes: readonly NoteId[]): Promise<Result<void, PortError>>;
};

/** A region of the viewport, in CSS pixels. */
export type Region = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** Every word the layer shows. The layer has no text of its own. */
export type Labels = {
  /** The name of the rail's control that turns the layer off. */
  readonly close: string;
  /** The name and placeholder of a note's text field. */
  readonly note: string;
  /** The name of the control that saves a note. */
  readonly save: string;
  /** The name of the pin of the note numbered `number`. */
  readonly pin: (number: number) => string;
  /** Shown in the note box when the host did not save the note. */
  readonly saveFailed: string;
};

export type NotesPorts = {
  readonly notes: NotesPort;
  readonly labels: Labels;
  /** The key of the page now shown, read when a note is made and whenever pins are placed. */
  readonly page: () => string;
  /** Absent, there is no Send control. */
  readonly send?: SendPort;
  /** Absent, a note's context is empty. */
  readonly describe?: (element: Element) => NoteContext;
  /** A picture of a region of the window. Absent, there is no picture control. */
  readonly capture?: (region: Region) => Promise<Result<Blob, PortError>>;
};
