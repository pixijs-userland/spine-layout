---
'@pixi/spine-layout': minor
---

`@pixi/spine-layout/raw` loads a raw Spine export (a skeleton JSON beside loose images, no packed `.atlas`) without a build: it matches images to the skeleton's regions and packs the atlas pages as it loads, the same way in the browser, a worker and Node.

- Entry points: `@pixi/spine-layout/raw` (`findRawSpines`, `matchRegions`, `packRawAtlas`, `loadRawSpine`, and `layoutRawAtlas` / `renderRawAtlas` / `releaseRawAtlas` for the steps apart), `@pixi/spine-layout/raw/browser` (`browserBackend`: `ImageBitmap` and `OffscreenCanvas`, worker-safe) and `@pixi/spine-layout/raw/node` (`nodeBackend`: sharp, never imported by a browser bundle). Any other `ImageBackend` can be plugged in.
- An attachment's `sequence` asks for each of its frames, named as Spine's `Sequence.getPath` names them (`frame_` with `digits: 2` is `frame_01`, `frame_02`, …), in the AssetPack pipe too.
- The AssetPack `spinePacker` pipe is now built on the module and packs as before.
- A page never exceeds `maximumTextureSize`; it could come out up to the padding larger. Only a single image too large for any page still gets a page of its own size, and `packRawAtlas` lists it in `oversized`.
- An optional `trimCache` keeps the trim boxes between packs, so an unchanged image's pixels are not read again.
- An `evenSize` option, in the pipe's `spineAtlas` too, rounds every page side up to even, so a mipmap that halves a page keeps its image and its atlas `size:` line the same size.

See the Raw exports guide.
