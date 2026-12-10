---
'@pixi/spine-layout': minor
---

`@pixi/spine-layout/raw` loads a raw Spine export (a skeleton JSON beside loose images) without a build: `findRawSpines`, `matchRegions`, `packRawAtlas` and `loadRawSpine`, with a browser backend (`raw/browser`: `ImageBitmap`, `OffscreenCanvas`, worker-friendly) and a Node one (`raw/node`: sharp). An attachment's `sequence` now asks for each of its frames, in the AssetPack pipe too, which is built on the module and packs as before. An optional `trimCache` keeps the trim boxes between packs, so an unchanged image's pixels are not read again. An `evenSize` option rounds every page side up to even, so a mipmap that halves a page keeps its atlas `size:` line and image the same size.
