import { NOTES_CONTRACT_VERSION, type CapturePort, type DescribePort } from './types';

/**
 * The host declaration: how a page gives its launcher and its `capture` and `describe` ports to a notes layer it did
 * not bundle, such as Mandible's embed on a Studio page. The page declares them under one global, with the version of
 * the contract it was built against; a layer uses them only when that version is its own.
 */

export const HOST_GLOBAL = 'windowShellNotesHost';

export type HostDeclaration = {
  /** The page's button that opens the layer. */
  readonly launcher: Element;
  readonly capture?: CapturePort;
  readonly describe?: DescribePort;
};

type Declared = HostDeclaration & { readonly version: number };

/** What a layer finds declared on its page. */
export type DeclaredHost =
  | ({ readonly kind: 'declared' } & HostDeclaration)
  /** Nothing is declared: the layer has no place to be opened from. */
  | { readonly kind: 'none' }
  /** The page declared another version of the contract, so none of it is used. */
  | { readonly kind: 'version'; readonly version: number };

const slot = (view: Window) => view as unknown as Record<string, Declared | undefined>;

/** Declares the page's launcher and ports in `view` until the returned function is called. */
export function declareHost(declaration: HostDeclaration, view: Window = window): () => void {
  const declared: Declared = { ...declaration, version: NOTES_CONTRACT_VERSION };
  slot(view)[HOST_GLOBAL] = declared;
  return () => {
    if (slot(view)[HOST_GLOBAL] === declared) delete slot(view)[HOST_GLOBAL];
  };
}

/** What the page in `view` declared for this layer. */
export function declaredHost(view: Window = window): DeclaredHost {
  const declared = slot(view)[HOST_GLOBAL];
  if (!declared || typeof declared !== 'object') return { kind: 'none' };
  if (declared.version !== NOTES_CONTRACT_VERSION) return { kind: 'version', version: declared.version };
  if (!(declared.launcher instanceof (view as unknown as typeof globalThis).Element)) return { kind: 'none' };
  const { launcher, capture, describe } = declared;
  return { kind: 'declared', launcher, ...(capture && { capture }), ...(describe && { describe }) };
}
