export type ActivityForm = 'blinker' | 'spinner';

export const ACTIVITY_FORM: ActivityForm = 'blinker';

export function applyActivityForm(root: HTMLElement = document.documentElement, form: ActivityForm = ACTIVITY_FORM): void {
  root.dataset.activityForm = form;
}
