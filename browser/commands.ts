import { appTip } from './tooltip';

/**
 * A key chord. `primary` is ⌘ on macOS and Ctrl elsewhere; `control` is the Control key itself, which only macOS
 * distinguishes from `primary`.
 */
export interface Shortcut {
  readonly key: string;
  readonly primary?: true;
  readonly control?: true;
  readonly alt?: true;
  readonly shift?: true;
}

export type Platform = 'mac' | 'other';

/**
 * One command, as the palette, its shortcut, a menu item and a keybinding editor all see it. Every string is supplied
 * by the app.
 */
export type Command<Id extends string = string, Context extends string = string> = {
  readonly id: Id;
  /** The visible name. */
  readonly title: string;
  /** The accessible name, with the command's subject when it acts on one; the title otherwise. */
  readonly label?: string;
  /**
   * Where the command applies; the app decides when a context is active. Commands of different contexts may share a
   * shortcut. A command without one applies throughout the window.
   */
  readonly context?: Context;
  /** The default shortcut, before the user's overrides. */
  readonly shortcut?: Shortcut;
  /** Whether holding its shortcut runs it again on each key repeat, as moving through a list does. */
  readonly repeats?: true;
  run(): void;
} & (
  | { readonly enabled: true; readonly reason?: never }
  /** A disabled command is still shown, dimmed; its reason says why it does not apply. */
  | { readonly enabled: false; readonly reason?: string }
);

/** The user's shortcuts by command id; null removes a command's default shortcut. */
export type ShortcutOverrides = Readonly<Record<string, Shortcut | null>>;

export function currentPlatform(): Platform {
  return /Mac|iPhone|iPad/.test(navigator.platform) ? 'mac' : 'other';
}

export function effectiveShortcut(command: Command, overrides: ShortcutOverrides): Shortcut | undefined {
  return Object.hasOwn(overrides, command.id) ? overrides[command.id] ?? undefined : command.shortcut;
}

/** The commands with the user's overrides applied to their shortcuts. */
export function withOverrides<C extends Command>(commands: readonly C[], overrides: ShortcutOverrides): C[] {
  return commands.map(command => {
    if (!Object.hasOwn(overrides, command.id)) return command;
    const { shortcut: _, ...rest } = command;
    const shortcut = overrides[command.id];
    return (shortcut ? { ...rest, shortcut } : rest) as C;
  });
}

export function sameShortcut(a: Shortcut, b: Shortcut) {
  return a.key.toLowerCase() === b.key.toLowerCase() && !a.primary === !b.primary && !a.control === !b.control &&
    !a.alt === !b.alt && !a.shift === !b.shift;
}

export interface ShortcutConflict {
  readonly shortcut: Shortcut;
  readonly ids: readonly string[];
}

/**
 * Shortcuts held by more than one command where both can apply at once: in the same context, or where either applies
 * throughout the window. Each command id appears once per conflict.
 */
export function shortcutConflicts(commands: readonly Command[]): ShortcutConflict[] {
  const conflicts: { shortcut: Shortcut; ids: Set<string> }[] = [];
  const bound = commands.filter((command): command is Command & { shortcut: Shortcut } => !!command.shortcut);
  bound.forEach((a, index) => {
    for (const b of bound.slice(index + 1)) {
      if (a.id === b.id || !sameShortcut(a.shortcut, b.shortcut)) continue;
      if (a.context !== undefined && b.context !== undefined && a.context !== b.context) continue;
      const conflict = conflicts.find(({ shortcut }) => sameShortcut(shortcut, a.shortcut));
      if (conflict) conflict.ids.add(a.id).add(b.id);
      else conflicts.push({ shortcut: a.shortcut, ids: new Set([a.id, b.id]) });
    }
  });
  return conflicts.map(({ shortcut, ids }) => ({ shortcut, ids: [...ids] }));
}

const codeKeys: Record<string, string> = {
  Backslash: '\\', Comma: ',', BracketLeft: '[', BracketRight: ']', Period: '.', Slash: '/', Semicolon: ';',
  Quote: "'", Minus: '-', Equal: '=', Backquote: '`',
};

/**
 * The key an event names, unaltered by Shift or Option: punctuation and digits by their position, since those
 * modifiers change what they type; everything else by what it types.
 */
function eventKey(event: KeyboardEvent) {
  return codeKeys[event.code] ?? (/^Digit[0-9]$/.test(event.code) ? event.code.at(-1)! : event.key);
}

function chordMatches(event: KeyboardEvent, shortcut: Shortcut, platform: Platform) {
  return platform === 'mac'
    ? event.metaKey === !!shortcut.primary && event.ctrlKey === !!shortcut.control
    : !event.metaKey && event.ctrlKey === !!(shortcut.primary || shortcut.control);
}

export function matchesShortcut(event: KeyboardEvent, shortcut: Shortcut | undefined, platform = currentPlatform()) {
  return !!shortcut && eventKey(event).toLowerCase() === shortcut.key.toLowerCase() &&
    chordMatches(event, shortcut, platform) && event.altKey === !!shortcut.alt && event.shiftKey === !!shortcut.shift;
}

const modifierKeys = new Set(['Meta', 'Control', 'Alt', 'Shift']);

/** The shortcut a key event makes, for a keybinding editor to record; undefined for a bare modifier. */
export function shortcutFromEvent(event: KeyboardEvent, platform = currentPlatform()): Shortcut | undefined {
  if (modifierKeys.has(event.key)) return undefined;
  const key = eventKey(event);
  const mac = platform === 'mac';
  return {
    key: key.length === 1 ? key.toUpperCase() : key,
    ...(mac ? event.metaKey : event.ctrlKey) && { primary: true },
    ...mac && event.ctrlKey && { control: true },
    ...event.altKey && { alt: true },
    ...event.shiftKey && { shift: true },
  };
}

const macKeys: Record<string, string> = {
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backspace: '⌫', Escape: 'Esc', Enter: '↩', Tab: '⇥',
};

const otherKeys: Record<string, string> = {
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc',
};

export function shortcutLabel(shortcut: Shortcut, platform = currentPlatform()) {
  if (platform === 'mac') {
    return [
      shortcut.control && '⌃', shortcut.alt && '⌥', shortcut.shift && '⇧', shortcut.primary && '⌘',
      macKeys[shortcut.key] ?? shortcut.key,
    ].filter(Boolean).join('');
  }
  return [
    (shortcut.primary || shortcut.control) && 'Ctrl', shortcut.alt && 'Alt', shortcut.shift && 'Shift',
    otherKeys[shortcut.key] ?? shortcut.key,
  ].filter(Boolean).join('+');
}

/** The shortcut as `aria-keyshortcuts` writes it. */
export function ariaShortcut(shortcut: Shortcut, platform = currentPlatform()) {
  const mac = platform === 'mac';
  return [
    (mac ? shortcut.control : shortcut.primary || shortcut.control) && 'Control', shortcut.alt && 'Alt',
    shortcut.shift && 'Shift', mac && shortcut.primary && 'Meta', shortcut.key,
  ].filter(Boolean).join('+');
}

export interface CommandAttributeOptions {
  readonly platform?: Platform;
  readonly placement?: 'bottom' | 'right';
  /** The tip's name; the title by default. An app passes its own wording of the title with the reason. */
  readonly tip?: string;
}

/** The attributes of a control that invokes `command`: its name, shortcut, reason and tip. */
export function commandAttributes(command: Command, options: CommandAttributeOptions = {}) {
  const { platform = currentPlatform(), placement, tip = command.title } = options;
  return {
    'data-command-id': command.id,
    'aria-label': command.label ?? command.title,
    'aria-keyshortcuts': command.shortcut && ariaShortcut(command.shortcut, platform),
    'aria-description': command.reason,
    ...appTip(command.shortcut ? `${tip} · ${shortcutLabel(command.shortcut, platform)}` : tip, placement),
  };
}

/** ⌘Z, ⇧⌘Z, ⌘A, ⌘C, ⌘V, ⌘X and ⌘-arrows edit or move within text. */
export function editsText(shortcut: Shortcut) {
  return !!shortcut.primary && !shortcut.control && !shortcut.alt &&
    (['z', 'a', 'c', 'v', 'x'].includes(shortcut.key.toLowerCase()) || shortcut.key.startsWith('Arrow'));
}

export function isEditable(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"]');
}

export interface ShortcutOptions<C extends Command> {
  /** The commands as they are now, in priority order: the first that matches and applies takes the key. */
  commands(): readonly C[];
  overrides?(): ShortcutOverrides;
  /** Whether `command` applies to this event, such as whether its context is active; true by default. */
  applies?(command: C, event: KeyboardEvent): boolean;
  /** Whether something on the page already took the key; by default, whether it cancelled the event. */
  handled?(event: KeyboardEvent): boolean;
  platform?: Platform;
}

/**
 * The window's one keydown dispatcher. The first command whose shortcut matches and that applies takes the key, and
 * runs if it is enabled, once per press unless it repeats; a focused text field keeps its text-editing chords. Returns
 * a function that removes it.
 */
export function installShortcuts<C extends Command>(target: EventTarget, options: ShortcutOptions<C>): () => void {
  const {
    overrides = () => ({}), applies = () => true, handled = event => event.defaultPrevented,
    platform = currentPlatform(),
  } = options;
  const listener = (event: Event) => {
    if (!(event instanceof KeyboardEvent) || handled(event) || event.isComposing) return;
    const editable = isEditable(event.target);
    const command = withOverrides(options.commands(), overrides()).find(command =>
      matchesShortcut(event, command.shortcut, platform) && !(editable && editsText(command.shortcut!)) &&
      applies(command, event));
    if (!command) return;
    event.preventDefault();
    if (command.enabled && (command.repeats || !event.repeat)) command.run();
  };
  target.addEventListener('keydown', listener);
  return () => target.removeEventListener('keydown', listener);
}
