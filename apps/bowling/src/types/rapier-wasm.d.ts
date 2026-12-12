/**
 * Rapier ships its wasm glue as an untyped ESM file. The app itself imports the
 * typed `rapier.js` entry; only the physics tests need the glue directly, so a
 * narrow declaration is enough.
 */
declare module "@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js" {
  export function __wbg_set_wasm(wasm: WebAssembly.Exports): void;
}
