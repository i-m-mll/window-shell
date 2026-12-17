/**
 * The limits of a picture of a window, stated once. The note module exports them, and the `window-shell-capture`
 * crate's build script reads this file, so each line here is `export const NAME = <integer>;` and nothing else.
 */

/** The most pixels a picture has: a whole 2560x1600 window on a 2x display is scaled to about 0.64 of its width. */
export const PICTURE_MAX_PIXELS = 4_194_304;

/** The largest PNG a picture may be: 6 MiB. */
export const PICTURE_MAX_BYTES = 6_291_456;
