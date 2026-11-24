const SECTION = '.shell-settings__section';
const ROW = '.shell-settings__row';

export interface SettingsPage {
  scrollToSection(id: string): void;
  dispose(): void;
}

function alignment(section: HTMLElement): number {
  return parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
}

/** Drives a `.shell-settings` page, which is its own scroller. Each link in its
    `.shell-settings__nav` names its section by `aria-controls`; the current one
    carries `aria-current`. The `.shell-settings__search` field hides the rows
    that do not contain every term (a row matches on its text, its section's
    title and its `data-settings-search-text`), then the sections and links left
    empty. Sections and rows rendered later are filtered as they arrive. */
export function installSettings(root: HTMLElement): SettingsPage {
  const view = root.ownerDocument.defaultView!;
  const content = root.querySelector<HTMLElement>('.shell-settings__content')!;
  const search = root.querySelector<HTMLInputElement>('.shell-settings__search');
  const controller = new AbortController();
  const listener = { signal: controller.signal };
  let frame = 0;

  const sections = () => Array.from(content.querySelectorAll<HTMLElement>(SECTION));
  const shown = () => sections().filter(section => !section.hidden);
  const link = (section: HTMLElement) => root.querySelector<HTMLElement>(`[aria-controls="${section.id}"]`);

  // The last section needs room below it to reach the reading line the earlier ones reach.
  const fitTrailingSpace = (last: HTMLElement | undefined) => {
    const space = last ? Math.max(0, root.clientHeight
      - last.getBoundingClientRect().height
      - (parseFloat(getComputedStyle(last).marginBottom) || 0)
      - (parseFloat(getComputedStyle(root).paddingBottom) || 0)
      - alignment(last)) : 0;
    content.style.paddingBottom = `${space}px`;
  };

  const follow = () => {
    frame = 0;
    const visible = shown();
    fitTrailingSpace(visible.at(-1));
    const top = root.getBoundingClientRect().top + root.clientTop;
    let current = visible[0];
    for (const section of visible) {
      if (section.getBoundingClientRect().top - top <= alignment(section) + 1) current = section;
      else break;
    }
    for (const section of sections()) {
      const anchor = link(section);
      if (section === current) anchor?.setAttribute('aria-current', 'location');
      else anchor?.removeAttribute('aria-current');
    }
  };
  const schedule = () => {
    if (!frame) frame = view.requestAnimationFrame(follow);
  };

  const filter = () => {
    const terms = (search?.value ?? '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    for (const section of sections()) {
      const title = section.querySelector('.shell-settings__section-title')?.textContent ?? '';
      let matches = 0;
      for (const row of section.querySelectorAll<HTMLElement>(ROW)) {
        if (row.parentElement?.closest(ROW)) continue;
        const text = `${title} ${row.textContent ?? ''} ${row.dataset.settingsSearchText ?? ''}`.toLocaleLowerCase();
        const matched = terms.every(term => text.includes(term));
        if (row.hidden === matched) row.hidden = !matched;
        if (matched) matches += 1;
      }
      const hidden = terms.length > 0 && matches === 0;
      if (section.hidden !== hidden) section.hidden = hidden;
      const anchor = link(section);
      if (anchor && anchor.hidden !== hidden) anchor.hidden = hidden;
    }
    schedule();
  };

  const scrollToSection = (id: string) => {
    const section = sections().find(item => item.id === id);
    if (!section || section.hidden) return;
    fitTrailingSpace(shown().at(-1));
    const top = root.scrollTop + section.getBoundingClientRect().top
      - root.getBoundingClientRect().top - root.clientTop - alignment(section);
    const reduce = view.matchMedia('(prefers-reduced-motion: reduce)').matches;
    root.scrollTo({ top, behavior: reduce ? 'instant' : 'smooth' });
  };

  root.addEventListener('click', event => {
    const anchor = event.target instanceof Element ? event.target.closest<HTMLElement>('.shell-settings__link[aria-controls]') : null;
    if (!anchor || !root.contains(anchor)) return;
    event.preventDefault();
    scrollToSection(anchor.getAttribute('aria-controls')!);
  }, listener);
  search?.addEventListener('input', filter, listener);
  root.addEventListener('scroll', schedule, { ...listener, passive: true });
  view.addEventListener('resize', schedule, listener);
  const mutations = new MutationObserver(filter);
  mutations.observe(content, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-settings-search-text'] });
  const resizes = new ResizeObserver(schedule);
  resizes.observe(root);
  resizes.observe(content);

  filter();
  return {
    scrollToSection,
    dispose: () => {
      controller.abort();
      mutations.disconnect();
      resizes.disconnect();
      if (frame) view.cancelAnimationFrame(frame);
    },
  };
}
