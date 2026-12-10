---
title: Raw exports
---

`@pixi/spine-layout/raw` loads a raw Spine export: a skeleton JSON beside loose images in folders,
with no packed `.atlas`. It reads which regions each skeleton attaches, matches every region to an
image, and packs the matched images into atlas pages, either while the game or editor loads or
during a build. The output is a libgdx atlas text and its pages, the same as Spine's own packer
writes, so any Spine runtime reads it.

The same code runs in the browser, in a worker and in Node. The module itself only does the
matching, the layout and the atlas text. Decoding and drawing images come from a backend, and
there are two of them:

| Entry                            | What it is                                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------- |
| `@pixi/spine-layout/raw`         | Matching, layout and atlas text. Imports neither the DOM nor Node.                            |
| `@pixi/spine-layout/raw/browser` | `browserBackend`: `createImageBitmap` and `OffscreenCanvas`, on a main thread or in a worker. |
| `@pixi/spine-layout/raw/node`    | `nodeBackend`: [sharp](https://sharp.pixelplumbing.com/), an optional peer dependency.        |

The backends are separate entries so a browser bundle never pulls in sharp. The
[AssetPack pipe](./atlas-packing.md) is built on this module, and packs a folder the same way.

## Loading a folder

```ts
import { findRawSpines, loadRawSpine, type RawFile } from '@pixi/spine-layout/raw';
import { browserBackend } from '@pixi/spine-layout/raw/browser';

const files: RawFile[] = []; // every file of the folder, ignored folders left out

for (const unit of findRawSpines(files)) {
    const { skeleton, report, atlas } = await loadRawSpine(unit, files, browserBackend);

    if (!report.skeleton) continue; // a package.json, a texts.json, …
    if (report.missing.length) console.warn(unit.name, 'has no image for', report.missing);
    // atlas.text is the atlas; atlas.pages[i].page is the drawn page (an OffscreenCanvas here)
}
```

`loadRawSpine` reads a unit's skeleton, matches its regions and packs them in one call; a JSON
that does not parse rejects it. The two halves,
[`matchRegions`](#matching-images-to-regions) and [`packRawAtlas`](#packing), are there for a
caller that wants a step in between, such as showing the report before anything is decoded.

## Files

The module never touches a file system. The caller lists the folder as `RawFile`s:

```ts
interface RawFile {
    path: string; // relative to the folder, `/`-separated
    size: number;
    stamp: string; // changes whenever the bytes do: mtime, a content hash, a version id
    read(): Promise<Uint8Array>;
}
```

`stamp` is only used to key the [trim cache](#trim-cache). Without a cache it can be empty.

The caller also decides what is not part of the export: dot folders, AssetPack's `{ignore}`
folders, an editor's own state. Filter them out of the list before calling; the module packs
whatever it is given.

## Finding the skeletons

`findRawSpines(files, { imageExtensions? })` returns a `RawSpineUnit` for every `.json` that has no
`.atlas` of the same name beside it. A JSON with its atlas is a packed export and is left alone.
Whether a JSON is a skeleton at all is decided later, by [`matchRegions`](#the-report).

```ts
interface RawSpineUnit {
    name: string; // the file name without the extension: `bg`
    skeleton: RawFile;
    imageFolder: string | null; // `spine/img`, or null for images beside the skeleton
    siblings: string[];
}
```

**`imageFolder`** is the first folder beside the skeleton, holding images at any depth, that
matches:

1. a folder of the skeleton's own name: `hero.json` uses `hero/`;
2. its plural, when no skeleton beside it has that name: `symbol.json` uses `symbols/`;
3. a shared `img/`, `images/` or `pictures/` folder (any case).

With none of them, `imageFolder` is `null` and the skeleton draws only from the images directly
beside it, not from subfolders.

**`siblings`** are the other skeletons in the same folder drawing from the same image folder. A
folder named after one of them is theirs, and matching does not reach into it (see below).

Images are recognised by extension, case-insensitively: `RAW_IMAGE_EXTENSIONS` is `.png`, `.jpg`,
`.jpeg` and `.webp`. Both `findRawSpines` and `matchRegions` take `imageExtensions` to change it.

## Matching images to regions

`matchRegions(unit, skeleton, files, options?)` works out which image supplies which region. It
takes the parsed skeleton JSON and decodes nothing, so it is cheap enough for a main thread.

**The regions.** Every attachment of type `region` (the default), `mesh` or `linkedmesh`, in every
skin, asks for the region its `path` names, or its name when it has no `path`. Skins are read in
both shapes Spine has exported them: an array (3.8 and later) and an object (earlier).

**Sequences.** An attachment with a `sequence` asks for each of its frames instead of its path, named
as Spine's `Sequence.getPath` names them:
`path + String(start + i).padStart(digits, '0')`, for `i` from 0 to `count - 1`. `start` defaults
to 1 and `digits` to 0. An attachment with `"path": "hooded_dagger/frame_"` and
`"sequence": { "count": 41, "digits": 2 }` asks for `hooded_dagger/frame_01` …
`hooded_dagger/frame_41`, and never for `hooded_dagger/frame_` itself.

**From image to region.** An image's path below the image folder, without its extension, is its
candidate name: `img/hero/eyes/blink.png` is `hero/eyes/blink`. If the skeleton asks for that
name, it matches. If not, leading folders are dropped one at a time (`eyes/blink`, then `blink`)
until what is left is a region the skeleton asks for. A region named with its folders spelled out
therefore matches before anything is dropped.

Dropping stops at a folder named after a sibling skeleton. Two skeletons exported from one rig
both ask for `torso`, and `img/heroBlue/torso.png` belongs to `heroBlue`, not to `hero`.

**Numbered frames.** A name ending in `_<n>` also matches when the skeleton asks for it without the
number: `wing_00.png` and `wing_01.png` match a skeleton that asks for `wing`. Each keeps its own
name (`wing_00`, `wing_01`) as its region, so `wing` itself is still reported missing, because
Spine looks it up by its own name. `framesCoverBase: true` counts `wing` as supplied by its frames,
as the games' packers did before sequences were read. It only changes `missing`; the atlas still
has no `wing` region.

**Two images for one region.** When two images answer to one region, one is packed:

1. the one in a folder named after the skeleton (`img/hero/…` for `hero`);
2. then the one whose path adds the fewest folders to the region name;
3. then, if they still tie, the first by path.

The first two are a deliberate choice and are reported as such. The third is a naming mistake,
and is reported with `tie: true`.

**Meshes.** A region a `mesh` or `linkedmesh` attaches, or a numbered frame of one, is marked
`mesh: true` and is never trimmed: a mesh lays its UVs over the region's original rectangle, so a
trimmed border would sample whatever region was packed next to it.

### The report

```ts
interface RegionReport {
    skeleton: boolean; // false for a JSON that is no skeleton: no matches, nothing missing
    regions: string[]; // every region asked for, sequence frames expanded, sorted
    matches: RegionMatch[]; // { region, file, mesh }, one per supplied region, sorted
    missing: string[]; // regions no image supplies
    duplicates: RegionDuplicate[]; // { region, kept, dropped, tie }, paths of both images
    unclaimed: string[]; // paths of images in reach that no region claims
}
```

Nothing is thrown. A skeleton with `missing` regions is one Spine will refuse to read, so the
caller decides whether to show it, warn, or stop. An image reached only by stepping over a
sibling's folder is `unclaimed`.

`options.siblings` overrides `unit.siblings`, and `options.imageExtensions` the image extensions.

## Packing

```ts
const atlas = await packRawAtlas(unit.name, report.matches, browserBackend, options);
```

`packRawAtlas(name, matches, backend, options?)` decodes every matched image, trims it, lays the
regions out on pages, draws the pages and writes the atlas text. It is three steps, which are
exported for a caller that needs them apart:

- `layoutRawAtlas(matches, backend, options?)` decodes and trims, and places every region. It
  returns a `RawAtlasLayout` (`options`, `bins`, `oversized`) with the decoded images still open.
- `renderRawAtlas(name, layout, backend, { scale?, atlasFormat?, pageName? })` draws the pages
  and writes the atlas. `scale` (default 1) shrinks every region on the layout made at full size,
  so every scale has the same pages under the same names; each region is resampled on its own, and
  the backend needs `resize`. The AssetPack pipe renders its smaller resolutions this way.
- `releaseRawAtlas(layout, backend)` frees the decoded images.

An image that will not decode rejects the whole pack with
`Could not read image "<path>" for region "<region>"`, the decoder's error as its `cause`. The
images that did decode are freed first.

### Options

`loadRawSpine` takes these and the [matching options](#matching-images-to-regions). The defaults
are `SPINE_ATLAS_DEFAULTS`, the same as the AssetPack pipe's.

| Option               | Default       | What it does                                                                           |
| -------------------- | ------------- | -------------------------------------------------------------------------------------- |
| `maximumTextureSize` | `2048`        | Largest page side. A page never exceeds it, except a page holding one oversized image. |
| `padding`            | `2`           | Pixels between regions and along the page edges.                                       |
| `allowTrim`          | `true`        | Cuts transparent borders off images. Meshes are never trimmed.                         |
| `allowRotation`      | `false`       | Lets the packer turn a region 90° to fit more on a page.                               |
| `powerOfTwo`         | `false`       | Rounds every page side up to a power of two.                                           |
| `evenSize`           | `false`       | Rounds every page side up to an even number.                                           |
| `alphaThreshold`     | `0`           | A pixel counts as content when its alpha is above this, when trimming.                 |
| `atlasFormat`        | `'modern'`    | `'modern'` writes Spine 4's format, `'legacy'` Spine 3.8's.                            |
| `pageName`           | `name.png`, … | `(name, index) => string`: the file name of each page.                                 |
| `trimCache`          | none          | Keeps trim boxes between packs. See [Trim cache](#trim-cache).                         |

**`maximumTextureSize`.** A page holds an image up to `maximumTextureSize - 2 × padding` on each
side (from the even limit with `evenSize`). An image larger than that gets a page of its own, at its own size plus the padding, and is
listed in `atlas.oversized` as `{ region, width, height, room }`, where `room` is the largest
image a page holds. Every other page stays within `maximumTextureSize`.

**`allowTrim`.** The trim is the box sharp's `trim()` keeps: a 3×3 median of the alpha channel,
then the outermost rows and columns with a pixel above `alphaThreshold`. An image without an alpha
channel (a JPEG, an RGB PNG) is trimmed on its colour instead, so a black border is cut off it.
An image smaller than 3 pixels on a side is never trimmed. The trim is worked out by the module
from the backend's pixels, not by the backend, so every backend trims to the same box.

**`allowRotation`.** A turned region is stored a quarter turn counter-clockwise on the page, and
written as `rotate:90` (`rotate: true` in the legacy format).

**`evenSize`.** A mipmap that halves a page rounds an odd side one way in the image and the other
way in the atlas's `size:` line. AssetPack's `spineAtlasMipmap`, for one, rounds the `size:` line
down while `mipmap` rounds the image to nearest, so the regions are sampled a pixel off. With
`evenSize`, every page side is rounded up to even, which costs at most one pixel per side, and
every region keeps its place. An odd `maximumTextureSize` is lowered to the even number below it.
It guarantees one clean halving; for any number of halvings use `powerOfTwo`, which keeps the
same promise at the cost of up to nearly twice the side, and four times the memory.

**`atlasFormat`.** `'modern'` writes `bounds:`, `offsets:` and `rotate:90` lines, as Spine 4
does. `'legacy'` writes `xy:`, `size:`, `orig:`, `offset:` and `rotate:`, as Spine 3.8 does,
which every runtime reads, 4.x too. A region name containing `:` cannot be written in the modern
format and throws.

**`pageName`.** By default the pages of atlas `bg` are `bg.png`, `bg-1.png`, `bg-2.png` …

### The result

```ts
interface PackedRawAtlas<Page> {
    text: string; // the atlas text, a block per page; empty when nothing was matched
    pages: { name: string; width: number; height: number; page: Page; rects: PlacedRegion[] }[];
    oversized: OversizedRegion[];
}
```

`page` is whatever the backend draws: an `OffscreenCanvas` from `browserBackend`, a PNG `Buffer`
from `nodeBackend`. `rects` are the regions on the page as the atlas lists them: `name`, `x`, `y`,
`width`, `height` (trimmed), `originalWidth`, `originalHeight`, `trimLeft`, `trimTop`, `trimmed`
and `rot`. A skeleton that attaches no image packs to no pages and an empty `text`; the runtime
reads it with an empty atlas.

**Determinism.** The same images with the same options give the same layout and the same atlas
text, in any order and on any backend. Regions are packed sorted by name and then by longest edge,
two images claiming one region are settled by path, and the trim comes from the module.

## Trim cache

Trimming reads every pixel of every image, which is most of the time a large skin takes to pack.
`trimCache` keeps the trim boxes between packs, so an unchanged image is not read again:

```ts
interface TrimCache {
    get(key: string): Promise<ImageBox | null | undefined> | ImageBox | null | undefined;
    set(key: string, box: ImageBox | null): void | Promise<void>;
}
```

```ts
const boxes = new Map<string, ImageBox | null>(); // or IndexedDB, a JSON file, …

await loadRawSpine(unit, files, browserBackend, {
    trimCache: { get: (key) => boxes.get(key), set: (key, box) => void boxes.set(key, box) },
});
```

- The key is `rawTrimKey(file, alphaThreshold)`: `path|size|stamp|alphaThreshold`. A new `stamp`,
  size or threshold is a new key.
- `get` answers `undefined` for a key it does not know, `null` for an image packed whole (nothing
  above the threshold, or nothing to trim), and an `ImageBox` (`{ x, y, width, height }`)
  otherwise.
- On a miss the image's pixels are read and the result is `set`. `set` is not awaited.
- A cache that throws or rejects, or answers a box that does not fit inside the image, is a miss.
  Packing never fails because of the cache, and packs the same with or without one.
- A hit skips the pixel read only. The image is still decoded, because the page draws it.
- It is only asked about images that are trimmed: never about a mesh, an image under 3 pixels on a
  side, or a pack with `allowTrim: false`.

## Backends

```ts
interface ImageBackend<Image, Page> {
    decode(bytes: Uint8Array, path: string): Promise<Image>;
    size(image: Image): { width: number; height: number };
    pixels(image: Image): Promise<ArrayLike<number>>; // straight-alpha RGBA, row by row
    compose(width: number, height: number, placements: Placement<Image>[]): Promise<Page>;
    resize?(image: Image, crop: ImageBox, width: number, height: number): Promise<Image>;
    release?(image: Image): void;
}
```

### `browserBackend`

From `@pixi/spine-layout/raw/browser`. `Image` is an `ImageBitmap`, `Page` an `OffscreenCanvas`.
It needs nothing but `createImageBitmap` and `OffscreenCanvas`, so it runs in a worker as well as
on the main thread. Images are decoded with no premultiplication and no colour conversion, so the
pixels drawn are the file's own. `release` closes an `ImageBitmap`; `packRawAtlas` calls it once
the pages are drawn.

A 2D canvas keeps its pixels premultiplied. Upload a page canvas with
`premultiply-alpha-on-upload`, which WebGL honours for a canvas. WebGL ignores that setting for an
`ImageBitmap`, so a page turned into a bitmap, or decoded back from its PNG, needs
`createImageBitmap(page, { premultiplyAlpha: 'premultiply' })`.

`drawPlacements(context, placements)` is the drawing step on its own, for a backend of your own
that composes onto an `OffscreenCanvas`.

### `nodeBackend`

From `@pixi/spine-layout/raw/node`, and Node only: it imports sharp. `Image` is a `SharpImage`
(`{ data, width, height }`, raw RGBA), and `Page` is the page as a PNG `Buffer`. Resizing uses
lanczos3 on premultiplied pixels, so a sprite's transparent edge does not bleed a halo into the
smaller copy.

### Writing your own

A backend is the one platform-specific part. To write one, for a canvas without
`OffscreenCanvas`, a WebGL readback or another image library:

- `decode` turns a file's bytes into an image; `path` is there for its MIME type.
- `size` gives its pixel size, and `pixels` its pixels as straight-alpha RGBA, four bytes a pixel.
- `compose` draws a page of `width × height`, transparent, with each placement's `crop` of its
  image at `x, y`. A placement with `rotated` is turned a quarter counter-clockwise: its crop takes
  `crop.height × crop.width` on the page.
- `resize` returns `crop` of an image resampled to `width × height`. Without it the backend packs
  at scale 1 only.
- `release` frees an image once no page needs it.

The backend never trims, places or writes atlas text, so a correct one produces the same atlas as
the built-in ones.

## Into the runtime

The atlas text and pages are what the layout's engine reads. With Pixi 8 and spine-layout's own
engine, a picked folder becomes a scene like this:

```ts
import {
    pixi8Engine,
    SpineLayout,
    type SkeletonSource,
    type SpineInstanceData,
} from '@pixi/spine-layout';
import { findRawSpines, loadRawSpine, type RawFile } from '@pixi/spine-layout/raw';
import { browserBackend } from '@pixi/spine-layout/raw/browser';

// A folder from <input type="file" webkitdirectory>: its own name leads every path.
function filesOf(list: FileList): RawFile[] {
    return [...list]
        .map((file) => ({
            path: file.webkitRelativePath.slice(file.webkitRelativePath.indexOf('/') + 1),
            size: file.size,
            stamp: String(file.lastModified),
            read: async () => new Uint8Array(await file.arrayBuffer()),
        }))
        .filter(({ path }) => !path.split('/').some((part) => part.startsWith('.')));
}

export async function openFolder(list: FileList): Promise<SpineLayout> {
    const files = filesOf(list);
    const data: SpineInstanceData[] = [];

    for (const unit of findRawSpines(files)) {
        const { skeleton, report, atlas } = await loadRawSpine(unit, files, browserBackend);

        if (!report.skeleton) continue;
        if (report.missing.length) console.warn(unit.name, 'has no image for', report.missing);

        const textures = Object.fromEntries(
            await Promise.all(
                atlas.pages.map(async ({ name, page }) => [
                    name,
                    pixi8Engine.display.textureFromImage(
                        await createImageBitmap(page, { premultiplyAlpha: 'premultiply' }),
                    ),
                ]),
            ),
        );

        data.push({
            name: unit.name,
            skeleton: skeleton as SkeletonSource,
            atlasText: atlas.text,
            textures,
        });
    }

    const layout = new SpineLayout();

    await layout.createInstancesFromDataArray(data);

    return layout;
}
```

`createInstancesFromDataArray` is described in [Initialization](./initialization.md#from-raw-data).
For one skeleton without a layout, the engine's spine port reads it directly:

```ts
const spineData = pixi8Engine.spine.readSkeleton(skeleton as SkeletonSource, atlas.text, textures, {
    file: unit.name,
});
const spine = pixi8Engine.spine.create(spineData);
```

The engines for Pixi 4 to 7 have the same two ports (`display.textureFromImage`,
`spine.readSkeleton`); see [Engines](./engines.md).

### In Node

In Node the same calls make a build step that writes what Spine's packer would: the skeleton, its
atlas and its pages, here with a trim cache that lasts for the run.

```ts
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
    findRawSpines,
    loadRawSpine,
    type ImageBox,
    type RawFile,
    type TrimCache,
} from '@pixi/spine-layout/raw';
import { nodeBackend } from '@pixi/spine-layout/raw/node';

async function filesOf(root: string): Promise<RawFile[]> {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const files: RawFile[] = [];

    for (const entry of entries) {
        if (!entry.isFile()) continue;

        const full = join(entry.parentPath, entry.name);
        const path = relative(root, full).split(sep).join('/');

        if (path.split('/').some((part) => part.startsWith('.') || part.includes('{ignore}'))) {
            continue;
        }

        const { size, mtimeMs } = await stat(full);

        files.push({ path, size, stamp: String(mtimeMs), read: () => readFile(full) });
    }

    return files;
}

export async function pack(source: string, output: string) {
    const files = await filesOf(source);
    const boxes = new Map<string, ImageBox | null>(); // keep it in a file to share it between runs
    const trimCache: TrimCache = {
        get: (key) => boxes.get(key),
        set: (key, box) => void boxes.set(key, box),
    };

    await mkdir(output, { recursive: true });

    for (const unit of findRawSpines(files)) {
        const { report, atlas } = await loadRawSpine(unit, files, nodeBackend, {
            maximumTextureSize: 2048,
            padding: 2,
            evenSize: true,
            trimCache,
        });

        if (!report.skeleton) continue;
        for (const { region, kept, dropped, tie } of report.duplicates) {
            console.warn(`${unit.name}: ${region} from ${kept}, not ${dropped}${tie ? ' (tie)' : ''}`);
        }
        for (const { region, width, height, room } of atlas.oversized) {
            console.warn(`${unit.name}: ${region} is ${width}×${height}, a page holds ${room}`);
        }

        await writeFile(join(output, `${unit.name}.json`), await unit.skeleton.read());
        if (atlas.pages.length === 0) continue; // a skeleton that attaches no image

        await writeFile(join(output, `${unit.name}.atlas`), atlas.text);
        for (const page of atlas.pages) await writeFile(join(output, page.name), page.page);
    }
}
```

The output loads like any Spine export: from a Pixi manifest, as in
[Initialization](./initialization.md). Skeletons in different folders can share a name; give each
its own output folder if the export has such pairs.

## The AssetPack pipe

`spinePacker` from `@pixi/spine-layout/assetpack` is a thin caller of this module. It finds a
skeleton's image folder by the same rules, matches with `matchRegions`, reports `duplicates` and
`missing` through AssetPack's logger, and packs with `layoutRawAtlas` and `renderRawAtlas` on the
Node backend, rendering each smaller resolution from the full-size layout. Its `spineAtlas` option
takes the packing options above (`maximumTextureSize`, `padding`, `allowTrim`, `allowRotation`,
`powerOfTwo`, `alphaThreshold` and `evenSize`) and passes them through. It always writes the
modern format with the default page names, and keeps no trim cache. See
[Packing atlases](./atlas-packing.md).

## Lower-level helpers

The module exports the pieces the functions above are made of, for tools that need one of them:

| Export                                                                        | What it is                                                           |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `collectSkeletonRegions(skeleton)`                                            | `{ isSkeleton, names, meshNames }`: the regions a skeleton asks for. |
| `sequencePaths(path, sequence?)`                                              | The region names of a sequence's frames.                             |
| `matchRegionName(regionPath, names, ownedBy?)`                                | The region an image path supplies, or `undefined`.                   |
| `pickImageFolderName(name, folders, skeletons?)`                              | The image folder rule, on folder names.                              |
| `unitImages(unit, files, extensions?)`                                        | The images a unit may draw from.                                     |
| `layoutAtlas(regions, options?)`                                              | The page layout of sized regions, without images.                    |
| `fitAtlasPage`, `atlasPageRoom`, `fitsAtlasPage`                              | Page size, and the largest image a page holds.                       |
| `findTrim(rgba, width, height, hasAlpha, threshold?)`, `imageHasAlpha(bytes)` | The trim box, and whether a file has an alpha channel.               |
| `serializeAtlasPage`, `serializeLegacyAtlasPage`                              | One page's atlas text, modern or legacy.                             |
