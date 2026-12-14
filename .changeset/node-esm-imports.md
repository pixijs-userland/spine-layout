---
'@pixi/spine-layout': patch
---

The built package loads in plain Node ESM: every relative import in `dist` now names its `.js` file, so Node, and Vitest without inlining the package, no longer fail with `ERR_MODULE_NOT_FOUND`. Bundlers loaded it before and still do.
