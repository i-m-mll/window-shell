import { commandAttributes, currentPlatform, shortcutLabel, type Command, type Platform } from '../browser/commands';
import { Command as Cmdk } from 'cmdk';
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

/**
 * A modal list of commands, filtered by what is typed. Choosing one closes the palette, then runs it; a disabled
 * command is shown dimmed and cannot be chosen. Focus stays on the search field until the palette closes.
 */
export function CommandPalette({ commands, close, label, placeholder, empty, tip, platform = currentPlatform() }: CommandPaletteProps) {
  const [value, setValue] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const enabled = commands.filter(command => command.enabled).map(({ id }) => id).join();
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
  useLayoutEffect(() => {
    if (list.current?.querySelector('[cmdk-item][aria-selected="true"]:not([aria-disabled="true"])')) return;
    const first = list.current?.querySelector('[cmdk-item]:not([aria-disabled="true"])')?.getAttribute('data-value');
    if (first) setValue(first);
  }, [enabled]);
  return (
    <dialog ref={dialog} className="shell-palette" aria-label={label}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      onKeyDown={event => {
        // The search field is the palette's one stop: Tab would leave the modal for the frame around the page.
        if (event.key !== 'Tab') return;
        event.preventDefault();
        event.currentTarget.querySelector('input')!.focus();
      }}>
      <Cmdk className="shell-palette__panel" label={label} loop value={value} onValueChange={setValue}>
        <Cmdk.Input className="shell-palette__input" aria-label={placeholder} placeholder={placeholder} />
        <Cmdk.List ref={list} className="shell-palette__list">
          <Cmdk.Empty className="shell-palette__empty">{empty}</Cmdk.Empty>
          {commands.map(command => (
            <Cmdk.Item key={command.id} value={command.id} keywords={[command.label ?? command.title]}
              disabled={!command.enabled} className="shell-palette__item"
              {...commandAttributes(command, { platform, tip: tip?.(command) })} aria-label={undefined}
              onSelect={() => { flushSync(close); command.run(); }}>
              {command.label ?? command.title}
              {command.shortcut &&
                <kbd aria-hidden="true" className="shell-palette__shortcut">{shortcutLabel(command.shortcut, platform)}</kbd>}
            </Cmdk.Item>
          ))}
        </Cmdk.List>
      </Cmdk>
    </dialog>
  );
}
