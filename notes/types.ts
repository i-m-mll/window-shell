/** The contract between the notes layer and its host: the ports the host gives the layer, and the values they carry. */

import type { Note, NoteContext, NoteId, Region, Result } from './note';

export * from './note';

/**
 * The version of this contract. A page that declares host ports for a layer it did not bundle names it, and a layer
 * uses them only when it is its own (see `host.ts`). It changes whenever a port's type changes.
 */
export const NOTES_CONTRACT_VERSION = 2;

/**
 * Why a port did not do what was asked: it could not be reached; it refused, with the host's own word for why when it
 * has one; or the host holds no such note, as when it was deleted or sent elsewhere, so the write is settled.
 */
export type PortError =
  | { readonly reason: 'unavailable' }
  | { readonly reason: 'refused'; readonly label?: string }
  | { readonly reason: 'absent' };

/**
 * The host's notes not yet sent, in the order their pins are numbered. Writes are idempotent: the layer repeats one
 * whose answer it did not get, and a `create` of a note the host already holds answers with the held note.
 */
export type NotesPort = {
  list(): Promise<Result<readonly Note[], PortError>>;
  create(note: Note): Promise<Result<Note, PortError>>;
  edit(id: NoteId, text: string): Promise<Result<Note, PortError>>;
  delete(id: NoteId): Promise<Result<void, PortError>>;
  /** The picture of a note whose `picture` is set. */
  picture(id: NoteId): Promise<Result<Blob, PortError>>;
  /** Gives a note `picture`, or with null removes its picture. */
  setPicture(id: NoteId, picture: Blob | null): Promise<Result<Note, PortError>>;
  /** Calls `listener` with the whole list each time it changes, until the returned function is called. */
  follow(listener: (notes: readonly Note[]) => void): () => void;
};

export type DestinationId = string;

/** A place the host can send notes to; its label is the host's word for it. */
export type Destination = { readonly id: DestinationId; readonly label: string };

/**
 * What the host says, in its own words, of notes it could not send after `send` answered: one word on Send, for a
 * problem with no note of its own, and one on each note a problem is about.
 */
export type SendProblems = { readonly send: string | null; readonly notes: Readonly<Record<NoteId, string>> };

/** What Send offers and what sending does. Notes sent leave the `notes` port's list. */
export type SendPort = {
  destinations(): Promise<Result<readonly Destination[], PortError>>;
  /** Sends what it can of `notes` and answers the ids it sent; a note it did not send keeps its pin. */
  send(destination: DestinationId, notes: readonly NoteId[]): Promise<Result<readonly NoteId[], PortError>>;
  /**
   * Calls `listener` with the host's problems each time they change, until the returned function is called; the layer
   * follows them while it is active. Absent, there are none.
   */
  problems?(listener: (problems: SendProblems) => void): () => void;
};

/** A picture of `region` of the viewport, given in CSS pixels. */
export type CapturePort = (region: Region) => Promise<Result<Blob, PortError>>;
export type DescribePort = (element: Element) => NoteContext;

/** The host's pages, by the keys notes carry. */
export type PagesPort = {
  /** The key of the page now shown, read when a note is made and whenever pins are placed. */
  current(): string;
  /** Shows the page `page`. */
  open(page: string): void;
};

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
  /** The name of the rail's control that takes a picture of an area dragged on the page and makes a note of it. */
  readonly takePicture: string;
  /** The name of the rail's control that shows the list of notes. */
  readonly list: string;
  /** The name of the rail's control that sends the notes. */
  readonly send: string;
  /** The name of the control that deletes a note. */
  readonly delete: string;
  /** The name of the control that adds a picture of the note's element. */
  readonly addPicture: string;
  /** The name of the control that removes a note's picture. */
  readonly removePicture: string;
  /** The text alternative of a note's picture. */
  readonly picture: string;
  /** Shown on a note whose change the host has not taken, when the host gave no word of its own. */
  readonly pending: string;
  /** Shown in the note box when no picture was taken, when the host gave no word of its own. */
  readonly pictureFailed: string;
  /** Shown on Send when the notes were not sent, when the host gave no word of its own. */
  readonly sendFailed: string;
};

export type NotesPorts = {
  readonly notes: NotesPort;
  readonly labels: Labels;
  readonly page: PagesPort;
  /** Absent, there is no Send control. */
  readonly send?: SendPort;
  /** Absent, a note's context is empty. */
  readonly describe?: DescribePort;
  /** A picture of a region of the window. Absent, there is no picture control. */
  readonly capture?: CapturePort;
};
