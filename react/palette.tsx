import { commandAttributes, currentPlatform, shortcutLabel, type Command, type Platform } from '../browser/commands';
import { Command as Cmdk, defaultFilter } from 'cmdk';
import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

export interface CommandPaletteProps {
  readonly commands: readonly Command[];
  close(): void;
  /** The palette's accessible name. */
  readonly label: string;
  /** The search field's name and placeholder. */
  readonly placeholder: string;
  /** What the list shows when no command matches. */
  readonly empty: string;
  /** A command's tip, such as its title with its reason; its title by default. */
  tip?(command: Command): string;
  readonly platform?: Platform;
}

const shownName = (command: Command) => command.label ?? command.title;

/** How closely `name` matches `text`, both in lower case: 0 starts with it, 1 has a word that does, 2 looser, 3 not at all. */
function matchRank(name: string, text: string) {
  for (let at = name.indexOf(text); at >= 0; at = name.indexOf(text, at + 1)) {
    if (at === 0) return 0;
    if (!/[\p{L}\p{N}]/u.test(name[at - 1]!)) return 1;
  }
  return defaultFilter(name, text) > 0 ? 2 : 3;
}

/**
 * The commands `text` finds, closest match first and, among equal matches, those that apply before those that do not;
 * and the one Return runs before the person moves: the first that applies among the closest matches, if any does.
 */
function findCommands(commands: readonly Command[], text: string) {
  const query = text.trim().toLowerCase();
  if (!query) return { listed: commands, first: commands.find(command => command.enabled)?.id ?? '' };
  const matches = commands.map(command => ({ command, rank: matchRank(shownName(command).toLowerCase(), query) }))
    .filter(({ rank }) => rank < 3)
    .sort((a, b) => a.rank - b.rank || Number(b.command.enabled) - Number(a.command.enabled));
  const best = matches[0]?.command;
  return { listed: matches.map(({ command }) => command), first: best?.enabled ? best.id : '' };
}

/**
 * A modal list of commands, filtered and ordered by what is typed. Choosing one closes the palette, then runs it; a
 * disabled command is shown dimmed and cannot be chosen. Focus stays on the search field until the palette closes.
 */
export function CommandPalette({ commands, close, label, placeholder, empty, tip, platform = currentPlatform() }: CommandPaletteProps) {
  const [search, setSearch] = useState('');
  const [highlight, setHighlight] = useState({ id: '', moved: false });
  const [active, setActive] = useState<string>();
  const moving = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const { listed, first } = findCommands(commands, search);
  const kept = highlight.moved && listed.some(({ id, enabled }) => enabled && id === highlight.id);
  const highlighted = kept ? highlight.id : first;
  useLayoutEffect(() => {
    const modal = dialog.current!;
    const previous = document.activeElement;
    modal.showModal();
    modal.querySelector('input')!.focus();
    return () => {
      const restore = modal.contains(document.activeElement) || document.activeElement === document.body;
      modal.close();
      if (restore && previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  // cmdk also highlights rows by itself, always the first that applies; only the person's own moves stand.
  useLayoutEffect(() => {
    if (highlight.id !== highlighted) setHighlight({ id: highlighted, moved: false });
  }, [highlight, highlighted]);
  // cmdk leaves the field naming the row it last highlighted itself, so the field is given the one that is highlighted.
  useLayoutEffect(() => {
    const rows = [...list.current!.querySelectorAll('[cmdk-item]')];
    setActive(rows.find(row => row.getAttribute('data-value') === highlighted)?.id);
  });
  return (
    <dialog ref={dialog} className="shell-palette" aria-label={label}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      onPointerMove={() => { moving.current = false; }}
      onKeyDown={event => {
        moving.current = false;
        // The search field is the palette's one stop: Tab would leave the modal for the frame around the page.
        if (event.key !== 'Tab') return;
        event.preventDefault();
        event.currentTarget.querySelector('input')!.focus();
      }}>
      <Cmdk className="shell-palette__panel" label={label} loop shouldFilter={false}
        onKeyDownCapture={() => { moving.current = true; }} onPointerMoveCapture={() => { moving.current = true; }}
        value={highlight.id} onValueChange={id => setHighlight({ id, moved: moving.current })}>
        <Cmdk.Input asChild className="shell-palette__input" aria-label={placeholder} placeholder={placeholder}
          value={search} onValueChange={text => { setSearch(text); setHighlight(({ id }) => ({ id, moved: false })); }}>
          <input aria-activedescendant={active} />
        </Cmdk.Input>
        <Cmdk.List ref={list} className="shell-palette__list">
          <Cmdk.Empty className="shell-palette__empty">{empty}</Cmdk.Empty>
          {listed.map(command => (
            <Cmdk.Item key={command.id} value={command.id} disabled={!command.enabled} className="shell-palette__item"
              {...commandAttributes(command, { platform, tip: tip?.(command) })} aria-label={undefined}
              onSelect={() => { flushSync(close); command.run(); }}>
              {shownName(command)}
              {command.shortcut &&
                <kbd aria-hidden="true" className="shell-palette__shortcut">{shortcutLabel(command.shortcut, platform)}</kbd>}
            </Cmdk.Item>
          ))}
        </Cmdk.List>
      </Cmdk>
    </dialog>
  );
}
