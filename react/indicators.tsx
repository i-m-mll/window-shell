import { useLayoutEffect, useRef, type ElementType, type ReactNode } from 'react';
import { installFade } from '../browser/fade';
import { appTip } from '../browser/tooltip';

/** The activity indicator in a 1em box; its form follows the root's `data-activity-form`. */
export function ActivityIndicator({ label }: { label?: string }) {
  return label
    ? <span className="shell-activity" role="img" aria-label={label} />
    : <span className="shell-activity" aria-hidden="true" />;
}

export type ColorToken = `--${string}`;

/** One state of an app's state table; a running state shows the activity indicator in place of an icon. */
export type StatusEntry = { label: string; color: ColorToken } & ({ icon: ReactNode } | { running: true });

export type StatusTable<State extends string> = Record<State, StatusEntry>;

/**
 * `state` shows the icon and label in a bordered pill; `icon` shows the icon with the label as its hover tip and
 * description, and adds nothing to the name of a row or control that contains it.
 */
export type StatusDisplay = 'state' | 'icon';

export function StatusIndicator({ entry, display }: { entry: StatusEntry; display: StatusDisplay }) {
  const mark = <span className="shell-status__mark" aria-hidden="true">{'running' in entry ? <ActivityIndicator /> : entry.icon}</span>;
  const style = { color: `var(${entry.color})` };
  return display === 'state'
    ? <span className="shell-status shell-status--state" style={style}>{mark}<span>{entry.label}</span></span>
    : <span className="shell-status" style={style} aria-description={entry.label} {...appTip(entry.label)}>{mark}</span>;
}

/** Single-line text that fades its trailing edge, and tips its full text, only while it overflows. */
export function FadeText({ as: Tag = 'span', className, children }: { as?: ElementType; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => installFade(ref.current!), []);
  return <Tag ref={ref} className={className ? `shell-fade ${className}` : 'shell-fade'}>{children}</Tag>;
}
