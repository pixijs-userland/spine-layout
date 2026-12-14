# spine-layout

A spine composition framework built on Pixi.js. It lets you assemble flexible scenes with Spine skeletons, and provides a powerful animation system with minimal code.

Full documentation: [userland.pixijs.io/spine-layout](https://userland.pixijs.io/spine-layout/)

---

## Install

```sh
pnpm add @pixi/spine-layout pixi.js @esotericsoftware/spine-pixi-v8 howler
```

Pixi and the Spine runtime are not bundled: install the versions that match your Spine exports.
The line above is Pixi 8 with spine-pixi-v8 4.3, for 4.3 exports; the
[Spine version](https://userland.pixijs.io/spine-layout/engines#spine-version) table lists the rest.
`howler` is only for the built-in sound player; `/core` and the Pixi 4–7 entries do without it.

Installing from the repository and a first scene are in the
[Installation guide](https://userland.pixijs.io/spine-layout/installation).

## Tools

- [Spine View](https://spineview.dev) — a free viewer in the browser: open a folder of Spine
  exports and see the scene this library builds from it. No account.
  [Guide with runnable examples](https://spineview.dev/#docs) ·
  [About](https://userland.pixijs.io/spine-layout/spine-view)
- [Magic Editor](https://magic-editor.com) — the same viewer, plus bitmap fonts, GitHub sync and a
  draw-call report after sign-in. [About](https://userland.pixijs.io/spine-layout/magic-editor)

---

## Architecture

`SpineLayout` is a Pixi.js `Container` that acts as a facade over seven specialized controllers:

```
SpineLayout (Container)
├── AnimationsController  — playback, states, events, track management
├── SkinsController       — skin switching across spines
├── SpineController       — bone/slot queries, global positions, cloning
├── TextsController       — dynamic text rendering & number animation
├── SceneController       — hierarchical composition (nest spines, attach texts/buttons)
├── BoneLayoutController  — responsive reference-box scale for named bones
├── PointerController     — bones that follow the mouse or finger
└── OrientationController — poses the layout for the shape of the screen
```

All spines are stored in a central `Map<SpineID, Spine>` registry and each controller operates against that registry.

---

## Engines

The core renders through an `Engine`, so one scene runs on every Pixi from 4 to 8. A game picks its
Pixi when it creates the engine; the Spine runtime is then picked from the export version, among
the runtimes registered for that Pixi. The exports of one layout must all be of one Spine version:
a layout that mixes them throws `MixedSpineVersionsError` and builds nothing.

| Entry                      | Pixi                        | Spine runtimes                                                                  |
| -------------------------- | --------------------------- | ------------------------------------------------------------------------------- |
| `@pixi/spine-layout`       | pixi.js v8                  | spine-pixi-v8 4.3 (unchanged default entry)                                     |
| `@pixi/spine-layout/pixi8` | pixi.js v8                  | spine-pixi-v8 4.2 and 4.3                                                       |
| `@pixi/spine-layout/pixi7` | Pixi 7 (`window.PIXI`)      | `@pixi-spine/*` 4.0 (3.7, 3.8, 4.1; 4.0 through 4.1), spine-pixi-v7 4.2 and 4.3 |
| `@pixi/spine-layout/pixi6` | Pixi 6 (`window.PIXI`)      | `@pixi-spine/*` 3.1 (3.7, 3.8, 4.0, 4.1)                                        |
| `@pixi/spine-layout/pixi5` | Pixi 5 (`window.PIXI`)      | pixi-spine 2.1 (3.8) or 2.0 (3.7), one per page                                 |
| `@pixi/spine-layout/pixi4` | PIXI v4.8.9 (`window.PIXI`) | pixi-spine 1.6 (3.8) or 1.5 (3.7), one per page                                 |
| `@pixi/spine-layout/core`  | none                        | `SpineLayoutCore`, the runtime matrix, `choosePixi`, `pickRuntime`              |

`@pixi/spine-layout/runtimes` binds runtime packages to an engine and discovers the ones
a page loaded as globals. A Spine export is read by the runtime of its own editor major.minor; a
project pin can name another, and 4.0 and 4.1 exports reach the next runtime through a JSON
pre-pass. On Pixi 4–7 the stack is loaded as `<script>` tags and the engine is handed
`window.PIXI`:

```typescript
import { createPixi4Engine, SpineLayoutCore } from '@pixi/spine-layout/pixi4';

const engine = createPixi4Engine(PIXI, { renderer: app.renderer });
const layout = new SpineLayoutCore({ engine });
```

A game whose own loader already reads its skeletons (unicore reads binary Spine 3.8 into
`SkeletonData` with its atlas) hands them over as they are: `engine.assets.set('spine/bg.json',
skeletonData)`. The engine takes a `SkeletonData` under a skeleton alias as read, with no atlas.

A project is one Spine version; `skeletonVersion(skeleton)` reads it from a `.json` or `.skel`.
One Pixi major is live per page. See the [Engines guide](https://userland.pixijs.io/spine-layout/engines)
for loading, the differences between the engines and how to write another.

---

## Examples

`examples/` has one scene per Pixi major, each built with that major's engine from the exports in
`examples/assets/`: Pixi 8 with spine-pixi-v8 4.3 and a lazily loaded 4.2 in one scene, Pixi 7
with a Spine 3.8 and a 4.3 layout on one engine, and Pixi 6, 5 and 4 each on their own pixi-spine
with the 3.8 layout (texts, a bitmap font, a button, a second skin and particles). From this
package, after `pnpm install`:

```sh
pnpm examples --port <port> --strictPort --no-open
```

Then open `http://localhost:<port>/examples/`. Vite serves the layout from `src`; the legacy
stacks load as `<script>` globals, and the runtimes with no browser script of their own
(`@pixi-spine/*`, spine-pixi-v7) are bundled into `examples/vendor/` as the server starts.

---

## Packing atlases

Spine View opens a raw export, a skeleton JSON beside a folder of loose images. A game keeps that
folder in its sources and lets the build pack it: `@pixi/spine-layout/assetpack` is a
pair of [AssetPack](https://pixijs.io/assetpack/) pipes that write a real Spine atlas per
skeleton, which AssetPack then scales, compresses and cache-busts.

```ts
import { spinePacker, spinePackerManifestMod } from '@pixi/spine-layout/assetpack';

pipes: [
    spinePacker({ spineAtlas: { maximumTextureSize: 2048, padding: 4 } }), // before json, mipmap, compress
    json(),
    mipmap(),
    compress(),
    pixiManifest({ output: 'manifest.json' }),
    spinePackerManifestMod({ output: 'manifest.json' }), // after pixiManifest
];
```

`examples/assetpack` is a full Vite project set up this way (`pnpm examples:assetpack`). The
[Packing atlases guide](https://userland.pixijs.io/spine-layout/atlas-packing) covers the folder
rules, options and loading.

### Without a build: `@pixi/spine-layout/raw`

The matching and packing the pipe is built on, for a raw export read at runtime (an editor, a
game loading a folder, in a page or a worker) or by a build of your own. The module is pure;
decoding and drawing come from a backend: `raw/browser` (`ImageBitmap`, `OffscreenCanvas`) or
`raw/node` (sharp, a separate entry so browsers never import it).

```ts
import { findRawSpines, loadRawSpine, type RawFile } from '@pixi/spine-layout/raw';
import { browserBackend } from '@pixi/spine-layout/raw/browser';

const files: RawFile[] = []; // every file of the folder: { path, size, stamp, read() }, ignored folders left out

for (const unit of findRawSpines(files)) {
    const { skeleton, report, atlas } = await loadRawSpine(unit, files, browserBackend);

    if (report.missing.length) console.warn(unit.name, 'has no image for', report.missing);
    // atlas.text is the atlas text; atlas.pages[i].page is the drawn page (an OffscreenCanvas here)
}
```

- `findRawSpines(files)` finds every `.json` without an `.atlas` beside it and its image folder
  (one named after the skeleton, its plural, or a shared `img/`, `images/`, `pictures/`).
  Filtering out dot or `{ignore}` folders is the caller's job.
- `matchRegions(unit, skeleton, files)` matches images to the regions of `region`, `mesh` and
  `linkedmesh` attachments, without decoding anything. A `sequence` asks for each frame, as
  Spine's `Sequence.getPath` names them (`hooded_dagger/frame_` with `digits: 2` is
  `hooded_dagger/frame_01`, …). Leading folders are dropped one at a time until the path is a
  region, never past a sibling skeleton's folder. Missing regions, two images for one region and
  unclaimed images are reported, not thrown.
- `packRawAtlas(name, matches, backend, options)` trims, lays out and draws the pages, and writes
  the atlas (`layoutRawAtlas`, `renderRawAtlas` and `releaseRawAtlas` separately). The same input
  gives the same atlas on any backend. Options, with the pipe's defaults: `maximumTextureSize`
  (2048; no page exceeds it but the page of one oversized image, listed in `atlas.oversized`),
  `padding` (2), `allowTrim` (never for meshes), `allowRotation`, `powerOfTwo`, `evenSize` (page
  sides rounded up to even, so a halved page keeps the size its atlas says), `alphaThreshold`,
  `atlasFormat` (`modern` or `legacy`), `pageName` (`name.png`, `name-1.png`, …).
- `trimCache` keeps trim boxes between packs, so an unchanged image's pixels are not read again:
  `{ get(key), set(key, box) }`, keyed by `rawTrimKey(file, alphaThreshold)`
  (`path|size|stamp|alphaThreshold`); `undefined` is a miss, `null` an image packed whole, and a
  cache that throws is a miss.

The [Raw exports guide](https://userland.pixijs.io/spine-layout/raw-exports) covers every rule
and option, backends of your own, and end-to-end examples for the browser and Node.

---

## Initialization

### From a Pixi.js manifest (recommended)

```typescript
const layout = new SpineLayout({ debug: true });
await layout.createInstancesFromManifest(manifest, 'spines');
```

`createInstancesFromManifest` parses the manifest for `.atlas` / `.json` / `.png` triplets, builds the scene from its root, then wires the full hierarchy.

The scene has one entry point — `root`, or whatever `options.root` names. It is built first, its
`spine_<id>` slots name the spines built next, theirs name the ones after that, and so on down the
tree; the layout container holds the root and nothing else. A skeleton that is loaded but embedded
nowhere is not instanced at all — nothing points at it, so nothing would place it. `createInstance`
builds one anyway, together with everything it embeds in turn.

A skeleton that attaches no image needs no atlas and no page: Spine exports it as the JSON alone, and it is read with an empty atlas. It is picked up by where it sits, since a manifest cannot otherwise tell a skeleton from any other `.json`: in a folder the atlases are in (`spines/root.json` beside `spines/bg.atlas`), or — when each atlas has a folder of its own name — in a folder of its own name beside those (`spine/root/root.json` beside `spine/bg/bg.atlas`).

### From raw data

```typescript
await layout.createInstancesFromDataArray([
    {
        skeleton: skeletonJson,
        atlasText: '...', // empty for a skeleton with no images
        textures: { 'page.png': texture },
    },
]);
```

---

## Slot-naming conventions

The scene is assembled by scanning slot names. No code changes are needed when the Spine file uses the right prefixes:

| Prefix            | Effect                                                                       |
| ----------------- | ---------------------------------------------------------------------------- |
| `spine_<id>`      | Attach the child spine with that ID into this slot                           |
| `text_<key>`      | Create a text node here (configured via `settings/texts.json`)               |
| `button_<key>`    | Create an invisible interactive sprite; fires `<key>_click/hover/...` events |
| `particles_<key>` | Hang a particle emitter here (configured via `settings/particles.json`)      |
| `layer_<name>`    | A depth that `scene.moveToLayer()` draws a slot child at (Pixi 8)            |

A `button_<key>` slot answers the pointer over the art it shows at that moment: a region's quad
(with its offset, rotation and scale), a mesh's hull or a bounding box's polygon, weighted ones
where their bones put them. When an animation, a state or a skin swaps the attachment — a landscape
body and a portrait one keyed by `state_landscape/` / `state_portrait/` — the clickable area swaps
with it, and while the slot is empty the button takes no clicks. No game code is needed.

Names also carry modifiers — suffixes that change what a bone or slot does:

| Suffix           | Effect                                                                  |
| ---------------- | ----------------------------------------------------------------------- |
| `_followPointer` | The **bone** tracks the pointer; on a slot, the bone it hangs from does |

---

## Responsive bone scale

Versioned settings, background cover, follower/clamp rules, viewport anchors and editor integration are described in [Bone layout settings](docs/bone-layout-editor.md). The JSON Schema is exported as `@pixi/spine-layout/bone-layout.schema.json`.

`layout.boneLayout` applies a uniform scale to a named bone without replacing its animation.
No Pixi Layout or Yoga dependency is required, including on the Pixi 4 engine.

```ts
layout.boneLayout.set('root', 'spine_chest', {
    referenceHeight: 360,
    maxHeight: '20%',
});
layout.boneLayout.resize(availableHeightInSceneUnits);
```

`referenceHeight` is a stable design box measured at the authored reference pose, in the
bone parent's units. Numeric `maxHeight` uses those same units; percentages use the height
passed to `resize`. The multiplier is `min(1, maxHeight / referenceHeight)`: layout only
shrinks the reference pose, while animated motion, scale pulses, rotation and mirroring
remain intact. This is a reference-box limit, not a per-frame clipping boundary for effects
or animation overshoot. Nested parents require the caller to supply matching units.

`maxWidth` also accepts numeric/percentage limits with `referenceWidth`. Both size ceilings preserve proportions. Named viewport fitting, independent local pivots, alignment and offsets are described in [the settings guide](docs/bone-layout-editor.md).

Changes take effect on the next Spine update. The previous contribution is restored before
animation application, so unkeyed bones and zero scales do not accumulate a layout scale.
`remove(spineID, boneName)` removes one binding; `clear()` removes all bindings. Layout reset
and destroy clear bindings before destroying their skeletons. Neither changes `BoneData`.
Custom engines must expose local `BonePose.scaleX/scaleY` and `beforeAnimations` in addition
to the existing `beforeWorldTransforms` hook.

## Bones that follow the pointer

Name a bone `<name>_followPointer` and it sits wherever the pointer is — the mouse on desktop,
the finger being dragged on a touch screen — carrying everything hanging from it: attachments,
nested spines, text nodes. No code is needed; naming the bone is the whole setup.

```
crosshair_followPointer   ← bone: sits under the pointer
  spine_wand              ← nested spine under that bone: comes along
glow_followPointer        ← slot: moves the bone it hangs from
```

Typical uses are an IK target (the arm aims where the mouse is), a crosshair, or a parallax
layer that drifts only part of the way:

```typescript
layout.pointer.strength = 0.2; // every follow bone travels a fifth of the way
layout.pointer.setStrength('clouds_followPointer', 0.05); // this one barely at all
layout.pointer.setPosition(x, y); // drive it from a gamepad instead of a pointer
layout.pointer.enabled = false; // bones back to their setup position
```

---

## Animation system

### Folder-based categorization

Animations are grouped by their folder name in the Spine editor:

| Folder prefix   | Type             | Triggered by                                 |
| --------------- | ---------------- | -------------------------------------------- |
| `state_<name>/` | State animation  | `layout.animations.playState(name)`          |
| `event_<name>/` | Event animation  | `layout.animations.playEvent(name)`          |
| _(none)_        | Direct animation | `layout.animations.playAnimationByName(...)` |

### Modifiers (suffixes in animation names)

- `_loop` — plays the animation looping
- `_next_<name>` — queues `<name>` automatically after the animation ends

### Example

```
state_idle/
  background_loop      ← loops while idle state is active
  character_loop
event_win/
  coins_next_idle      ← plays once, then transitions to idle
```

```typescript
layout.animations.playState('idle');
layout.animations.playEvent('win');
```

### Orientation

Two state folders the layout plays for itself, from the shape of the screen — no code, and no
call from the game:

```
state_landscape/   ← plays while the window is wider than it is tall
state_portrait/    ← plays while the window is taller than it is wide
```

They are ordinary states, so everything else about them is unchanged: several spines can each
hold their own animation in the folder, `_loop` still loops. Author both halves — the pair pose
the same bones, so they take turns on one track and each undoes the other; a state authored
alone has nothing to hand the pose back to and holds in both orientations.

```typescript
layout.orientation.current; // 'landscape' | 'portrait' — what the layout is posed for
layout.orientation.setSize(width, height); // a layout that does not fill the window
layout.orientation.enabled = false; // stop following the screen
```

---

## Texts

Text nodes are positioned inside Spine bone slots. Configuration lives in `settings/texts.json`:

```json
{
    "score": {
        "type": "bitmapText",
        "fontFamily": "MyFont",
        "fontSize": 48,
        "align": "center",
        "maxWidth": 200
    }
}
```

A node sits centred on its bone — the middle of the value, not the corner of a line box —
measured off the glyphs on every change, so it stays centred as the value grows, wraps, or is
scaled down to fit `maxWidth`/`maxHeight`. Add an `offset` to move it off the bone on purpose.

Updating text with optional number animation:

```typescript
layout.texts.set('score', '1250', true); // animates from previous number
```

---

## Particles

A `particles_<key>` slot gets a container that follows its bone, with an emitter inside it.
Configuration lives in `settings/particles.json`, keyed by spine id like `texts.json`:

```json
{
    "hero": {
        "sparks": { "textures": ["spark.png"], "config": { "frequency": 0.01 }, "autoplay": true }
    }
}
```

`textures` are asset aliases; `config` is handed to the engine's emitter as it is (a pixi-particles
4.3 config on Pixi 4–6, or a `@pixi/particle-emitter` 5 config on Pixi 6 and 7). Emitters advance with their spine, at its `state.timeScale`
— the layout `speed`, a per-spine speed, a pause. On a multiple-instance spine the key is
`<spineID>_<key>`, and the instance's section is merged over the base spine's. A bare key with no
spine id reaches that key on every spine.

`emitOnce` plays a config with an `emitterLifetime` for that lifetime; a looping one
(`emitterLifetime` unset or `<= 0`) spawns a single wave and stops. An emitter already emitting
keeps going.

```typescript
layout.particles.play('sparks'); // or play('sparks', 'hero')
layout.particles.stop('sparks');
layout.particles.emitOnce('sparks');
layout.particles.isPlaying('sparks');
layout.particles.setConfig('sparks', config); // rebuilds the emitter, keeps it playing
layout.particles.getAll(); // registered keys
layout.particles.getBySpine(); // Map<spineID, particles_ slot keys>
```

Skeleton events `particles_<key>_start`, `particles_<key>_stop` and `particles_<key>_once` do
the same from an animation.

Particles need an engine with a particles port. `pixi8` has none (there is no emitter for Pixi
v8 yet): the layout warns once and every call is a no-op.

---

## Layers

A `layer_<name>` slot marks a depth in the scene. `scene.moveToLayer()` draws what hangs in another
slot — a nested spine, or a view hung with `addSlotChild` — at that depth while it keeps following
its own slot, transform, alpha and visibility included. A slot machine's reels are each a skeleton
of their own, so no draw order inside one reel lifts a winning symbol over the reel next to it; a
`layer_activeSymbols` slot drawn after the reels does.

```typescript
layout.scene.hasLayer('activeSymbols');
layout.scene.moveToLayer('symbol_2_reel_3', 'activeSymbols'); // false without that layer
layout.scene.leaveLayer('symbol_2_reel_3'); // back at its slot's own depth
```

`clear()` and `reset()` put everything back first. Layers need Pixi 8 (its `RenderLayer`): on
older engines a `layer_` slot is warned about once and stays empty.

---

## Skins

```typescript
layout.skins.apply('gold'); // apply to all spines that have this skin
layout.skins.applyBySpineID('character', 'gold');
layout.skins.getAll(); // Set<string> of all available skins
```

---

## Events

Spine skeleton events can trigger sounds and vibration automatically:

- Event name `vibration_*` → calls `navigator.vibrate()`
- Any other event → a sound, played by the layout's sound adapter (see below)

### Sounds

The layout decides which sound a spine event is: `kind: 'music'` for an event with `music` in its
name (one track, looped until another replaces it), an FX otherwise (looped for a `_loop` event,
whose suffix is stripped from the name), and when an animation's stop cuts its FX short. What
plays them is the `sounds` option, a `SoundAdapter`:

```typescript
interface SoundAdapter {
    init?(manifest: ManifestLike): void; // the layout was built from this manifest: preload
    playMusic(name: string, event: SoundEvent): void;
    playFX(name: string, loop: boolean, event: SoundEvent): void;
    stopFX(name: string, event: SoundEvent): void;
    dispose?(): void; // the layout that init-ed it is destroyed
}
```

- The pixi8 `SpineLayout` plays them through the built-in Howler player, `sounds`, unless it is
  given another adapter; `sounds: false` plays nothing.
- `SpineLayoutCore` (`./core`, `./pixi4`) plays nothing unless it is given one. These entries
  never import Howler, so it stays out of a game that plays the sounds through its own audio
  system. The Howler player is in `./howler`:

```typescript
// the game's own audio system
const layout = new SpineLayoutCore({ engine, sounds: new MyAudioAdapter() });

// the built-in Howler player, on PIXI 4
import { sounds } from '@pixi/spine-layout/howler';
const layout = new SpineLayoutCore({ engine, sounds });
```

Each call also gets the whole `SoundEvent` (`spineID`, `animation`). To watch the sounds without
playing them (logs, a debug panel), `layout.animations.onSound(listener)` reports every play and
stop, adapter or not, and returns the function that unsubscribes.

You can also register custom listeners:

```typescript
layout.animations.addEventListener('win', (spineID, spine, eventData) => {
    console.log('win event from', spineID);
});
```

---

## Spine queries & utilities

```typescript
// World-space bone positions
const pos = layout.spine.getBoneGlobalPosition('character', 'hand');

// Search by pattern
const slots = layout.spine.getSlotsByNamePattern('weapon');
const bones = layout.spine.getBonesGlobalPositionsByNamePattern('particle_');

// Extract texture from a slot
const tex = layout.spine.getSlotTexture('character', 'portrait');

// Clone a spine instance
layout.spine.cloneBySpineID('enemy', 'enemy-2');

// Every instance the layout builds carries its id as its `label`, and the registry answers it back
const id = layout.spine.idOf(spine); // 'enemy-2', or undefined for a spine the layout does not hold
```

---

## Lifecycle

`layout.destroy()` takes everything the layout built down with it: the spines and their text
nodes, button overlays and particle emitters, the orientation and pointer listeners, the ticker
subscriptions, and — for a layout built from a manifest, which is the one that ran the sound
adapter's `init` — the adapter, through its `dispose()` (for the built-in `sounds` player, every
`Howl` it made). `layout.reset()` does the same
but leaves the layout standing, ready to build again.

What the game hangs on a slot with `scene.addSlotChild()` stays the game's: both detach it intact
rather than destroying it. `scene.releaseSlotChildren()` detaches those objects by hand and returns
each with the spine and slot it hung on, and `removeSlotAttachments()` takes one back at any time.

A scene rebuilt in place — a live reload of its skeletons — is a `reset` and a build again, with
three things carried across:

```typescript
const states = layout.animations.activeStates(); // what the scene stands in, in play order
const hung = layout.scene.releaseSlotChildren(); // the game's objects, with their slots

layout.reset({ keepListeners: true }); // the game's addEventListener subscriptions survive
layout.createInstancesFromManifest(manifest);

hung.forEach(({ spineID, slotName, child }) => layout.scene.addSlotChild(spineID, slotName, child));
states.forEach((state) => void layout.animations.playState(state));
```

`activeStates()` lists the states `playState` played and nothing has stopped since, oldest
first; the ones the layout plays for itself (`init`, `landscape`, `portrait`) are left out unless
`{ builtIn: true }` asks for them.

---

## Options

```typescript
type SpineLayoutOptions = {
    debug?: boolean; // verbose console logging
    manifest?: AssetsManifest; // auto-initialize on construction
    skipAttachingSpinesPatterns?: string[]; // don't nest spines matching these IDs
    multipleInstancesPatterns?: string[]; // auto-create N instances from bone count
};
```

---

## Debug logging

When `debug: true`, every major operation is logged to the console via grouped `console.table` output — spine registration, state mappings, event mappings, bone attachments, button activations, and animation track assignments.

---

## Exports

```typescript
export { SpineLayout }; // main class
export * from './config/types'; // SpineID, SpineLayoutOptions, SpineInstanceData, ...
export { sounds }; // the built-in Howler player (pixi8 entry and ./howler only)
export { log }; // debug logger singleton
```

A binding may set `enabled: false` to suspend its adaptation while retaining the complete rule for later re-enabling. Omitted `enabled` defaults to true.
