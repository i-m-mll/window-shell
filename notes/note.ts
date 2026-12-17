/**
 * A note, its validation and the text form agents read. This module has no DOM and imports only the picture limits, so
 * a daemon, a relay Worker and the layer all import it, and it is the one place the text form lives.
 */

export { PICTURE_MAX_BYTES, PICTURE_MAX_PIXELS } from './limits';

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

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
  /** The element's text, collapsed and cut to `FINGERPRINT_TEXT` characters. */
  readonly text: string;
  /** A selector from the nearest ancestor with an id, or from the body, by tag and position among siblings. */
  readonly path: string;
};

/**
 * What the host adds to a note about its element. Each key is the label its value has in the text form, which lists
 * the entries in their order.
 */
export type NoteContext = Readonly<Record<string, JsonValue>>;

export type NoteId = string;

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];

/** That a note has a picture, and its type; the picture's bytes travel beside the note. */
export type NotePicture = { readonly type: PictureType };

/** A rectangle: its left and top edges, its width and its height. */
export type Region = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

/** The decimals a note's region is rounded to. */
export const REGION_DECIMALS = 4;

/** A note on a page element, or on part of one, that has not been sent. */
export type Note = {
  /** Made by the layer once; every write of the note names it. */
  readonly id: NoteId;
  /** The host's key for where the note was made; its pin shows only there. */
  readonly page: string;
  readonly text: string;
  readonly target: Fingerprint;
  /**
   * The part of the target's box the note is about, as fractions of its width and height, each rounded to
   * `REGION_DECIMALS` decimals. Absent, the whole element.
   */
  readonly region?: Region;
  readonly context: NoteContext;
  /** Absent when the user added no picture. */
  readonly picture?: NotePicture;
};

export const FINGERPRINT_TEXT = 80;

export const NOTE_LIMITS = {
  id: 128,
  page: 2048,
  text: 10_000,
  tag: 128,
  elementId: 1024,
  attributes: 32,
  attributeValue: 1024,
  classes: 64,
  className: 256,
  path: 4096,
  contextEntries: 32,
  contextKey: 64,
  /** The context's length as JSON. */
  context: 16_384,
} as const;

/** Where a value failed to be a note, as a path of keys from the note, and how. */
export type NoteProblem = {
  readonly path: string;
  readonly problem: 'missing' | 'type' | 'empty' | 'too-long' | 'format' | 'unknown-key';
};

type Check = NoteProblem | null;

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const ID_FORMAT = /^[\x21-\x7e]+$/;
const TAG_FORMAT = /^[A-Za-z][A-Za-z0-9._-]*$/;

function string(value: unknown, path: string, limit: number, nonEmpty = false): Check {
  if (value === undefined) return { path, problem: 'missing' };
  if (typeof value !== 'string') return { path, problem: 'type' };
  if (nonEmpty && !value.trim()) return { path, problem: 'empty' };
  return value.length > limit ? { path, problem: 'too-long' } : null;
}

function keys(value: Record<string, unknown>, path: string, required: readonly string[], optional: readonly string[] = []): Check {
  for (const key of required) if (!(key in value)) return { path: `${path}.${key}`, problem: 'missing' };
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) return { path: `${path}.${key}`, problem: 'unknown-key' };
  }
  return null;
}

function isJson(value: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJson(item, depth + 1));
  return isRecord(value) && Object.values(value).every((item) => isJson(item, depth + 1));
}

function fingerprintProblem(value: unknown): Check {
  const path = 'target';
  if (!isRecord(value)) return { path, problem: 'type' };
  const shape = keys(value, path, ['tag', 'id', 'attributes', 'classes', 'text', 'path']);
  if (shape) return shape;
  const tag = string(value.tag, `${path}.tag`, NOTE_LIMITS.tag);
  if (tag) return tag;
  if (!TAG_FORMAT.test(value.tag as string)) return { path: `${path}.tag`, problem: 'format' };
  if (value.id !== null) {
    const id = string(value.id, `${path}.id`, NOTE_LIMITS.elementId);
    if (id) return id;
  }
  const attributes = value.attributes;
  if (!isRecord(attributes)) return { path: `${path}.attributes`, problem: 'type' };
  const names = Object.keys(attributes);
  if (names.length > NOTE_LIMITS.attributes) return { path: `${path}.attributes`, problem: 'too-long' };
  for (const name of names) {
    const attribute = string(attributes[name], `${path}.attributes.${name}`, NOTE_LIMITS.attributeValue);
    if (attribute) return attribute;
  }
  const classes = value.classes;
  if (!Array.isArray(classes)) return { path: `${path}.classes`, problem: 'type' };
  if (classes.length > NOTE_LIMITS.classes) return { path: `${path}.classes`, problem: 'too-long' };
  for (const [index, name] of classes.entries()) {
    const problem = string(name, `${path}.classes.${index}`, NOTE_LIMITS.className);
    if (problem) return problem;
  }
  return string(value.text, `${path}.text`, FINGERPRINT_TEXT) ?? string(value.path, `${path}.path`, NOTE_LIMITS.path);
}

function contextProblem(value: unknown): Check {
  const path = 'context';
  if (!isRecord(value)) return { path, problem: 'type' };
  const entries = Object.keys(value);
  if (entries.length > NOTE_LIMITS.contextEntries) return { path, problem: 'too-long' };
  for (const key of entries) {
    if (!key.trim()) return { path: `${path}.${key}`, problem: 'empty' };
    if (key.length > NOTE_LIMITS.contextKey) return { path: `${path}.${key}`, problem: 'too-long' };
    if (!isJson(value[key])) return { path: `${path}.${key}`, problem: 'type' };
  }
  return JSON.stringify(value).length > NOTE_LIMITS.context ? { path, problem: 'too-long' } : null;
}

function pictureProblem(value: unknown): Check {
  const path = 'picture';
  if (!isRecord(value)) return { path, problem: 'type' };
  const shape = keys(value, path, ['type']);
  if (shape) return shape;
  return (PICTURE_TYPES as readonly unknown[]).includes(value.type) ? null : { path: `${path}.type`, problem: 'format' };
}

const REGION_SCALE = 10 ** REGION_DECIMALS;
/** How far a sum of rounded fractions may pass 1 by the arithmetic of adding them. */
const REGION_EPSILON = 1e-9;

const isFraction = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= 1 && Math.round(value * REGION_SCALE) / REGION_SCALE === value;

function regionProblem(value: unknown): Check {
  const path = 'region';
  if (!isRecord(value)) return { path, problem: 'type' };
  const shape = keys(value, path, ['x', 'y', 'width', 'height']);
  if (shape) return shape;
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    if (typeof value[key] !== 'number') return { path: `${path}.${key}`, problem: 'type' };
    if (!isFraction(value[key])) return { path: `${path}.${key}`, problem: 'format' };
  }
  const { x, y, width, height } = value as Region;
  if (width === 0) return { path: `${path}.width`, problem: 'empty' };
  if (height === 0) return { path: `${path}.height`, problem: 'empty' };
  if (x + width > 1 + REGION_EPSILON) return { path: `${path}.width`, problem: 'format' };
  return y + height > 1 + REGION_EPSILON ? { path: `${path}.height`, problem: 'format' } : null;
}

/** `value` as a note, or the first way it is not one. A note holds no key beyond those its type declares. */
export function validateNote(value: unknown): Result<Note, NoteProblem> {
  const problem = ((): Check => {
    if (!isRecord(value)) return { path: '', problem: 'type' };
    const shape = keys(value, '', ['id', 'page', 'text', 'target', 'context'], ['region', 'picture']);
    if (shape) return { ...shape, path: shape.path.slice(1) };
    const id = string(value.id, 'id', NOTE_LIMITS.id, true);
    if (id) return id;
    if (!ID_FORMAT.test(value.id as string)) return { path: 'id', problem: 'format' };
    return string(value.page, 'page', NOTE_LIMITS.page, true)
      ?? string(value.text, 'text', NOTE_LIMITS.text, true)
      ?? fingerprintProblem(value.target)
      ?? ('region' in value ? regionProblem(value.region) : null)
      ?? contextProblem(value.context)
      ?? ('picture' in value ? pictureProblem(value.picture) : null);
  })();
  return problem ? err(problem) : ok(value as Note);
}

function elementLine(target: Fingerprint): string {
  const id = target.id ? `#${target.id}` : '';
  const classes = target.classes.map((name) => `.${name}`).join('');
  const attributes = Object.entries(target.attributes).map(([name, value]) => ` ${name}=${JSON.stringify(value)}`).join('');
  return `${target.tag}${id}${classes}${attributes}`;
}

const percent = (fraction: number) => `${Number((fraction * 100).toFixed(REGION_DECIMALS - 2))}%`;

function regionLine({ x, y, width, height }: Region): string {
  return `${percent(width)} wide and ${percent(height)} tall, ${percent(x)} from the element's left and ${percent(y)} from its top`;
}

/** The text form agents read of `note`, numbered `ordinal`: its text, then one labelled field a line. */
export function noteText(note: Note, ordinal: number): string {
  const fields: [string, string][] = [
    ['Page', note.page],
    ['Element', elementLine(note.target)],
    ['Location', note.target.path],
  ];
  if (note.region) fields.push(['Region', regionLine(note.region)]);
  if (note.target.text) fields.push(['Element text', note.target.text]);
  for (const [label, value] of Object.entries(note.context)) {
    fields.push([label, typeof value === 'string' ? value : JSON.stringify(value)]);
  }
  return [`Annotation ${ordinal}: ${note.text}`, ...fields.map(([label, value]) => `${label}: ${value}`)].join('\n');
}
