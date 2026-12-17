import { err, ok } from './note';
import type { CapturePort, Region } from './types';

/** Why a shell's capture gave no picture, as the shell sends it. */
export const CAPTURE_REFUSAL_CODES = ['region_not_visible', 'picture_too_large', 'capture_failed'] as const;
export type CaptureRefusalCode = (typeof CAPTURE_REFUSAL_CODES)[number];
export type CaptureRefusal = { readonly code: CaptureRefusalCode };

/** A shell's capture: the PNG of `region` of the viewport, or a promise rejected with a `CaptureRefusal`. */
export type ShellCapture = (region: Region) => Promise<ArrayBuffer>;

const isRefusal = (value: unknown): value is CaptureRefusal =>
  typeof value === 'object' && value !== null
  && (CAPTURE_REFUSAL_CODES as readonly unknown[]).includes((value as { code?: unknown }).code);

/**
 * The `capture` port over a shell's capture. A refusal is the port's `refused` error, with the host's word for its code
 * from `labels` when it has one; a rejection that is not a refusal is a defect and is thrown.
 */
export function shellCapturePort(
  capture: ShellCapture,
  labels: Readonly<Partial<Record<CaptureRefusalCode, string>>> = {},
): CapturePort {
  return async ({ x, y, width, height }) => {
    try {
      return ok(new Blob([await capture({ x, y, width, height })], { type: 'image/png' }));
    } catch (thrown) {
      if (!isRefusal(thrown)) throw thrown;
      const label = labels[thrown.code];
      return err({ reason: 'refused', ...(label !== undefined && { label }) });
    }
  };
}
