# @pixi/spine-layout

## 1.5.1

### Patch Changes

- c3d20f1: Bone layout pending rules are bound by the host's next `refresh()` / `setOrientation()` / `setViewport('game')`, no longer while SpineLayout builds the spines (before their `init` pose could be measured). Refreshes keep standing bindings and their measured bounds, a failed orientation turn is retried, `remove()` of a configured rule sticks until the next `configure()`, rules and overrides of every orientation are checked up front, and `BoneLayoutBinding` is exported from the core entries.

## 1.5.0

### Minor Changes

- b8c9907: Bone layout keeps the configured document and resolves it as the scene changes. `orientations.portrait` / `orientations.landscape` replace bindings per orientation; `setOrientation()` lets the game's UI decide the orientation instead of the game viewport's shape. Rules whose spine is not registered yet (and the rules depending on them) wait in `pending` instead of failing, and are bound when the layout builds that spine (or on `refresh()`), without disturbing standing bindings.

## 1.4.0

### Minor Changes

- 6bf43d9: Bone layout `shrink: { min }`: a block above a sibling shrinks first down to a minimum fraction of its full size, then the sibling beneath yields so it keeps that minimum. Chains give way top-down; the bottom block's `min` is a floor. `spanAbove` keeps regions above a sibling within its horizontal span as it narrows. Solved in closed form from the reference envelopes, without per-frame search.

## 1.3.0

### Minor Changes

- b4cbc18: Add a renderer-independent BoneLayoutController with numeric/percentage maxHeight and non-accumulating uniform scale over animated bone poses. Expose local bone scale and a beforeAnimations engine hook. Layout reset clears the bindings.

  Add versioned bone-layout.json settings, a published JSON Schema, off-center cover with optional shift fallback, sibling position following with shared edge clamping, viewport anchors and slot/orientation activation. Measure reference geometry once and compose all transforms before world updates without changing BoneData.

  Add width/contain fitting of stable authored envelopes, bounds alignment, remaining space above a fitted sibling and follower scale groups. Preserve animated deltas, reject cyclic area dependencies, and recover from zero available header height.

  Allow independent local pivots, fractional viewport regions and sibling-relative scale caps, so components can keep a shared size baseline without following each other's position.

  Add maxWidth and fitting size ceilings, authored offsets scaled with a fitted sibling, and validation without replacing the active document.

  Allow bindings to be disabled and re-enabled without discarding their settings. Verify the exported JSON Schema using JSON import attributes in the packed-package ESM check.

## 1.2.1

### Patch Changes

- 5a32daf: The built package loads in plain Node ESM: every relative import in `dist` now names its `.js` file, so Node, and Vitest without inlining the package, no longer fail with `ERR_MODULE_NOT_FOUND`. Bundlers loaded it before and still do.

## 1.2.0

### Minor Changes

- 631880f: A `layer_<name>` slot marks a depth, and `scene.moveToLayer(target, name)` draws a nested spine or an `addSlotChild` view there while it keeps following its own slot; `scene.leaveLayer()` puts it back. It lifts a winning slot symbol over the reels beside it, which are skeletons of their own. Pixi 8 only (its `RenderLayer`). For custom engines: `DisplayPort.renderLayer` and `DisplayPort.drawIn`, both optional.
- dde5439: `@pixi/spine-layout/raw` loads a raw Spine export (a skeleton JSON beside loose images, no packed `.atlas`) without a build: it matches images to the skeleton's regions and packs the atlas pages as it loads, the same way in the browser, a worker and Node.

  - Entry points: `@pixi/spine-layout/raw` (`findRawSpines`, `matchRegions`, `packRawAtlas`, `loadRawSpine`, and `layoutRawAtlas` / `renderRawAtlas` / `releaseRawAtlas` for the steps apart), `@pixi/spine-layout/raw/browser` (`browserBackend`: `ImageBitmap` and `OffscreenCanvas`, worker-safe) and `@pixi/spine-layout/raw/node` (`nodeBackend`: sharp, never imported by a browser bundle). Any other `ImageBackend` can be plugged in.
  - An attachment's `sequence` asks for each of its frames, named as Spine's `Sequence.getPath` names them (`frame_` with `digits: 2` is `frame_01`, `frame_02`, …), in the AssetPack pipe too.
  - The AssetPack `spinePacker` pipe is now built on the module and packs as before.
  - A page never exceeds `maximumTextureSize`; it could come out up to the padding larger. Only a single image too large for any page still gets a page of its own size, and `packRawAtlas` lists it in `oversized`.
  - An optional `trimCache` keeps the trim boxes between packs, so an unchanged image's pixels are not read again.
  - An `evenSize` option, in the pipe's `spineAtlas` too, rounds every page side up to even, so a mipmap that halves a page keeps its image and its atlas `size:` line the same size.

  See the Raw exports guide.

- c34fdf6: The Howler player can play all of a game's sound, not just the skeletons' events.

  - `bundle` setting: the manifest bundle the sounds are in, apart from `prefix`.
  - A sound's files are handed to Howler ogg, m4a, mp3, ac3, wav first.
  - `playFX(fx, loop, { volume })` and `playMusic(music, { volume, fallback })` set one play's volume, still scaled by the player's dials. A fallback track plays when the track's file will not load.
  - `fade`, `stopMusic`, `has` and `replaceSources` (swap a sound's files once the new ones load, and restart a playing loop on them).
  - Each play is its own sound id with its own loop and volume. A sound first played once and later as a loop now loops.
  - `SpineLayout({ sounds, sharedSounds: true })` gives a shared adapter the manifest but does not dispose it on `destroy`.

### Patch Changes

- adbca86: A skin change on spine-pixi-v8 draws the new skin's attachments with their own geometry. spine-pixi-v8 caches each slot's draw data by attachment name alone, so a skin whose attachment shared a name with another skin's on the same slot (a mesh `main`, then a region `main`) drew with the first one's vertices and UVs. The skins controller now tells the engine after `setSkin`, and the v8 display empties that spine's draw cache. For custom engines: `Engine` has an optional `skinChanged(spine)`, called after every `setSkin`.

## 1.1.0

### Minor Changes

- 1e84cbd: A `button_<key>` slot is hit-tested against the attachment it holds when the pointer arrives, not the one it held when the scene was built. A landscape and a portrait body keyed by `state_landscape/` / `state_portrait/`, a skin change or a sequence frame change the clickable area with the art, a weighted mesh or bounding box is hit where its bones put it, and an empty slot takes no clicks — also one that was empty at build and used to keep its skin attachment's shape. For custom engines: `DisplayPort.setHitArea` takes a `HitArea` (`{ contains(x, y) }`) instead of a polygon, and `SpinePort.hitPolygon` outlines weighted meshes and bounding boxes.

## 1.0.0

### Major Changes

- The package is `@pixi/spine-layout` on npm. It was `@pixijs-userland/spine-layout` on GitHub Packages: change the imports, and drop the `@pixijs-userland` registry line and its token from `.npmrc`. The API is the same as in 0.13.0.

## 0.13.0

### Minor Changes

- ce481c0: `@pixijs-userland/spine-layout/assetpack` packs a raw Spine export — the folder Spine View opens, skeleton JSON beside loose images — into one Spine atlas per skeleton at build time, as a pair of AssetPack pipes. `examples/assetpack` is a Vite project set up with it, and the Packing atlases guide covers the folder rules, options and loading.

## 0.12.0

### Minor Changes

- 4d15ea7: A point attachment in a slot makes what hangs off it — a nested spine, a text — show only while the slot has an attachment, so an animation switches it on and off with attachment keys rather than alpha.

## 0.11.0

### Minor Changes

- 59c0edb: `sounds.preload({ except })` leaves the named sounds out, and `sounds.load(names)` fetches them when they are about to be due — a feature's music, rather than on every launch.

## 0.10.0

### Minor Changes

- dd13c4f: `addInstancesFromManifest` and `addInstancesFromDataArray` build skeletons loaded after the scene into the `spine_<id>` slots that were waiting for them, so a game can fetch feature art once it is playable.

## 0.9.0

### Minor Changes

- 487250e: Engines for every Pixi from 4 to 8, with the Spine runtime picked by the export version

  A game picks its Pixi when it creates the engine, and a layout's skeletons are read by the runtime
  of their export version among the runtimes registered for that Pixi. The exports of one layout
  must be of one Spine version: a layout that mixes minors throws `MixedSpineVersionsError` and
  builds nothing, and `choosePixi` throws it for such a folder.

  - `@pixijs-userland/spine-layout/pixi8` — `createPixi8Engine({ runtimes })`: spine-pixi-v8 4.2
    and 4.3 on one page, each through its own render pipe.
  - `@pixijs-userland/spine-layout/pixi7` — `createPixi7Engine(PIXI, …)`: `@pixi-spine/*` 4.0
    (3.7, 3.8, 4.1; 4.0 exports through 4.1) and spine-pixi-v7 4.2 and 4.3.
  - `@pixijs-userland/spine-layout/pixi6` — `createPixi6Engine(PIXI, …)`: `@pixi-spine/*` 3.1
    (3.7, 3.8, 4.0, 4.1).
  - `@pixijs-userland/spine-layout/pixi5` — `createPixi5Engine(PIXI, …)`: pixi-spine 2.1 (3.8) or
    2.0 (3.7).
  - `@pixijs-userland/spine-layout/pixi4` — now also reads 3.7 exports on pixi-spine 1.5.
  - `@pixijs-userland/spine-layout/runtimes` — adapters that bind a runtime package to an engine,
    lazy runtimes, and `discoverGlobalRuntimes()` for runtimes a page loaded as scripts.

  `/core` gains the runtime matrix, `oneSpineVersion()`, `choosePixi()` and `pickRuntime()`: a project pin wins, then
  the runtime of the exact export minor, then a JSON pre-pass to the next runtime (4.0 → 4.1,
  4.1 → 4.2); a skeleton no runtime reads is skipped with an `UnsupportedSpineVersionError`
  warning, and a runtime that fails to load skips only its own skeletons. `"*"` pins exports that
  name no version.

  The default entry is unchanged for games: spine-pixi-v8 4.3, now on the shared esoteric port.

  Fixes: the layout no longer hides `Container#render`; 3.7 skins load; texts are destroyed on
  `reset()`; a reset during a lazy load no longer builds into the old layout.

  `examples/` has a runnable scene for each Pixi major (`pnpm examples`).

## 0.8.1

### Patch Changes

- ab7d554: On spine-core 4.3, bone world positions, slot attachments and alpha read the applied pose, so a
  bone a constraint moves reports where it is drawn; `texts.json` is looked up without a cache-miss
  warning, and settings already set are kept; the sounds singleton no longer needs a `window` to be
  imported.

## 0.8.0

### Minor Changes

- 59ba6ba: pixi4: a `SkeletonData` set under a skeleton alias (`engine.assets.set('spine/bg.json', data)`) is taken as read, with no atlas, so a game whose own loader reads its skeletons (unicore's binary Spine 3.8) hands them over as they are.

## 0.7.0

### Minor Changes

- 770f044: Sound adapters (#6): the `sounds` option takes a `SoundAdapter` (`playMusic`, `playFX`, `stopFX`, optional `init` / `dispose`) that plays the sounds the skeletons ask for, so a game can play them through its own audio system; `animations.onSound` keeps reporting every play and stop. The pixi8 `SpineLayout` keeps the built-in Howler player by default (`sounds: false` turns it off; `builtInSounds: false` still works and is deprecated). `./core` and `./pixi4` no longer import Howler: `SpineLayoutCore` plays nothing unless given an adapter, and the Howler player (`sounds`, `Sounds`) moves to the new `./howler` entry — a PIXI 4 game that played sound through it passes `sounds` from there.

## 0.6.0

### Minor Changes

- 59f0616: Add `builtInSounds: false` to turn the built-in Howler player off, and `animations.onSound` to receive every sound play and stop the skeletons ask for, so a game can play them through its own audio system.

## 0.5.2

### Patch Changes

- 09d7135: A slot child taken back by hand is forgotten, and a tap before `sounds.init` unlocks audio again

  `removeSlotAttachments` detached an `addSlotChild` object but kept it in the scene's list of slot
  children until the next `reset()` or `destroy()`, so a game that hangs and destroys one sprite per
  prize held every destroyed sprite for the session. Detaching it — by object or by slot name — now
  drops it from that list, and so does hanging another object on the same slot.

  0.5.0 moved the one-time `pointerdown` that unlocks audio into `sounds.init`, so a tap before
  `init` — a launcher's first click, a loading screen — no longer counted and sound stayed muted
  until the next tap. The listener is installed on import again and stays until the first tap,
  across `dispose`; `init` still installs the visibility listener and mutes.

## 0.5.1

### Patch Changes

- 57fafcd: Two animations that key a property to the same value no longer compete for a track

  Exports key every slot an animation shows, so a tutorial played over a charge animation often
  keys the same attachment, colour and draw order the charge already holds. The track allocator
  read that as a collision and handed the tutorial the charge's track, dropping the charge: the
  slot it faded in went back to its setup alpha, and whatever hung off that slot vanished.

  A claim now records, per property, the one value its timeline keys throughout. Two animations
  holding the same value there — within one 8-bit colour step — do not collide, so the later one
  stacks on its own track above the earlier. A property keyed to different values, or changed
  over the animation, collides as before. Both engines report holds; deform, folder draw-order and
  event timelines report none.

## 0.5.0

### Minor Changes

- 812cec3: Engine-agnostic core, and a PIXI v4 / Spine 3.8 engine

  `SpineLayout` and its controllers no longer import `pixi.js` or a Spine runtime; they render
  through an `Engine` of five ports (`spine`, `display`, `text`, `assets`, `particles`). The
  default entry is the pixi8 engine and behaves as before. Two entries are new:

  - `@pixijs-userland/spine-layout/core` — `SpineLayoutCore`, the controllers and the `Engine`
    types, with no rendering stack.
  - `@pixijs-userland/spine-layout/pixi4` — `createPixi4Engine(PIXI, { renderer })`, which runs the
    layout on PIXI v4.8.9 + pixi-spine 1.6 (spine-ts 3.8) + pixi-particles 4.3.0 handed in as
    `window.PIXI`.

  Also new: a `ParticlesController` (`layout.particles`) that hangs an emitter off every
  `particles_<key>` slot, configured by `settings/particles.json` and started by skeleton events
  (pixi4 only for now; pixi8 warns once and no-ops), and `skeletonVersion()`, which reads the Spine
  version of a `.json` or `.skel`. `pixi.js` and `@esotericsoftware/spine-pixi-v8` are now optional
  peer dependencies.

  Public type changes:

  - Bone and slot position getters return `PointLike` instead of Pixi's `Point`.
  - `SpineLayout` is no longer `instanceof`-checkable against `SpineLayoutCore` subclasses such as
    `MagicLayout`.
  - `SpineInstanceData` is generic over the engine's types and defaults to pixi8.
  - `getSlotTexture` on pixi8 cuts a rotated region turned the way the atlas packed it, upright
    and at its own size: it was turned the other way, with width and height swapped.

- e80163e: `layout.destroy()` releases everything the layout built, and the `sounds` singleton has a `dispose()`.

  Spines are destroyed with their children, so the text nodes (and their canvas textures), button
  overlays and particle containers the layout made go with them; a mount → play → destroy cycle
  leaves the window listeners, the shared ticker and the text count where they were. What a game
  hung on a slot through `addSlotChild` stays the game's: it is detached intact before the spines
  go (`scene.releaseSlotChildren()` does the same by hand). A `play()` still waiting on its
  animation resolves on destroy instead of holding the layout until its timer fires.

  `sounds.dispose()` unloads every `Howl`, empties the caches and takes the window listeners off,
  and `destroy()` calls it on the layout that ran `sounds.init` — the one built from a manifest. The
  listeners and the global mute are now installed on the first `init` rather than when the module is
  imported.

  The debug log keeps the last 500 entries while disabled instead of every one for the page's
  lifetime, and a row added to a label nothing opened — every animation played, every skeleton
  event — is written straight through instead of collecting in a table nothing closes.

### Patch Changes

- e80163e: A `button_<key>` on a bounding box, `playState` that leaves a running state alone, spines that
  know their id, and what a scene rebuilt in place needs

  - A bounding box attachment is a button's hit area, as a region's quad and a mesh's hull are: a
    skeleton that packs no image — a root of nothing but bones, the engine's own buttons — draws
    its buttons as bounding boxes, and such a button used to get the overlay's one-pixel texture
    for a hit area, so a "press anywhere" box over the whole screen answered nothing.
  - `playState` on a state the spine already sits in is now a no-op: an animation still running
    on its track, a loop included, is left where it is instead of being set again from frame 0.
    Only `activeAnimations` was checked before, so a resumed game re-entering its feature state
    snapped every ambience loop back to its first frame. `{ restart: true }` still starts over,
    a loop whose track moved on behind the registry still replays, and so does a paused one.
  - Every instance the layout builds, a multiplied one and a clone included, carries its id as
    its `label` (`name` on PIXI v4), and `layout.spine.idOf(spine)` answers the registry id of a
    `Spine` a consumer holds.
  - `scene.releaseSlotChildren()` returns `{ spineID, slotName, child }` for each object instead
    of the bare container, so a rebuild can hang it on the same slot of the new scene without
    reading the runtime's own tables.
  - `layout.reset({ keepListeners: true })` leaves the game's `animations.addEventListener`
    subscriptions registered across the rebuild; a plain `reset()` drops them as before.
  - `animations.activeStates()` lists the states `playState` played and nothing has stopped
    since, oldest first, a replay moved last; the layout's own `init`, `landscape` and `portrait`
    are left out unless `{ builtIn: true }` asks for them.

- e80163e: A skeleton with no atlas is also picked up from a folder of its own name beside the atlases'
  own folders — `spine/root/root.json` next to `spine/bg/bg.atlas`, the layout of a build that
  packs each skeleton in a folder of its own. Before, only a folder that itself held an atlas
  counted, so such a root was never instanced.

## 0.4.1

### Patch Changes

- d65c8a4: Buttons stay clickable under masks and other skeletons

  A `button_<key>` overlay now takes the shape of the slot's attachment — a region's quad with
  its own offset, rotation and scale, a mesh's hull — instead of the raw texture at the bone, so
  the whole of the art answers the pointer; the skeleton's clipping still bounds it, as it bounds
  the art. No skeleton answers a hit-test with its own art any more: Pixi
  hands an interactive ancestor's mode down and a `Spine` claims its whole bounding box, so a hero
  or a popup drawn over a button used to swallow the click. Only what a `button_` bone wraps is a
  hit target, text slot objects stay out of hit-testing, and the pointer controller listens for
  moves on an empty child instead of turning the layout `static`.

## 0.4.0

### Minor Changes

- 639d9ba: Play `state_landscape/` and `state_portrait/` for the shape of the screen

  Two state folders the layout now plays for itself and re-plays whenever the screen turns —
  landscape while the window is wider than it is tall, portrait while it is taller than it is
  wide. Naming the folders in the Spine editor is the whole setup; a layout that authors neither
  never listens for a resize. `layout.orientation` exposes what the layout is posed for, a
  `setSize()` for a layout that does not fill the window, and an `enabled` switch.

## 0.3.1

### Patch Changes

- c7f9d5a: A named child pool is multiplied per parent rather than once for all of them. `spine_<id>_<n>`
  pointers declared on a template that is itself multiplied — five reels each carrying
  `spine_symbol_0`…`spine_symbol_4` — produced five symbols for twenty-five slots, and since a
  child can only live under one parent, every reel took the same five off the one before it until
  the whole grid sat on the reel attached last. Such a pointer now expands to one instance per
  carrier, `<id>_<n>_<parent>`, as a shared plain pointer already did.

## 0.3.0

### Minor Changes

- a143e53: The scene is built from its root, and only what the root embeds is built.

  There is one entry point now — `root`, or whatever the new `root` option names. It is instanced
  first, its `spine_<id>` slots name the spines instanced next, theirs name the ones after that,
  down the whole tree. The layout container holds the root and nothing else: every other spine is a
  child of the spine embedding it, including one whose slot `skipAttachingSpinesPatterns` held back,
  which is built and left for the game to place rather than dropped at the layout's origin.

  A skeleton that is loaded but embedded nowhere is no longer instanced. Nothing points at it, so
  nothing would place it, and it used to sit at the top left of the layout on top of the scene.
  `createInstance(spineID)` builds one anyway, together with everything it embeds in turn — the way
  in for a spine the game positions itself.

  With no root to start from, every skeleton is built and each one nothing embedded is rooted in the
  layout, as before, behind a warning naming the ids that were loaded.

  `SceneController.attachBones()` no longer takes the `addChildToLayout` callback — the layout roots
  itself now. It, `attachTexts`, `activateButtonBones` and `syncSlotObjectsWithDrawOrder` all take an
  optional set of ids to run over instead, which is what wires a late `createInstance` without
  rewiring the spines already standing.

## 0.2.0

### Minor Changes

- 0d73fde: A skeleton that attaches no image loads without an atlas. Spine exports one as the JSON alone —
  there is nothing to pack — which is what a skeleton whose job is to place and drive other spines
  looks like: bones, slots and animations, no art. Both entry points now take it.

  `createInstancesFromManifest` picks such a skeleton up from the folder the atlases are in, since a
  manifest cannot otherwise tell a skeleton from any other `.json`, and reads it with an empty atlas
  instead of asking the asset cache for one that was never built. A spine's id now comes from its
  skeleton rather than its atlas, which for a packed skeleton is the same name it always was.

  `createInstancesFromDataArray` accepts empty `atlasText` and no textures, and no longer throws on
  the missing `skins` key — that was a real crash for the editor, where a bones-only skeleton failed
  to register its skins and logged a `TypeError` instead.

  `SpineInstanceData.skeleton` is typed as what it holds — the parsed `.json` or the bytes of a
  `.skel` — rather than as a runtime `SkeletonData`. A `.skel` is now read with `SkeletonBinary`;
  before, the binary path went to the JSON parser.

## 0.1.0

### Minor Changes

- f63ea11: Rewrote track control in the animations controller. Tracks are now assigned per spine as
  animations start, instead of being passed in by callers, so two animations on one spine no
  longer land on the same track and cut each other off.

  The `trackID` argument is gone from `playByName()` and `play()`. `playByName()` takes a
  spine ID in that third slot now — `playByName('idle', false, 'reel_1')` plays the animation
  on that one spine, where before it played on every spine holding a matching name.

  Also new: `setSpineSpeed()`/`getSpineSpeed()` pace a single spine against the rest of the
  layout, `getBySpine()` reports which spine each animation was drawn in, and `playEvent()`
  takes a payload that reaches the listeners alongside the event name.

- f63ea11: `button_<key>` bones become composite button wrappers: everything under the bone is part of
  the button, not just the one slot. A button that embeds its own spine plays that spine's
  feedback animations on hover and press rather than needing them wired up by hand.

  `press(key)` triggers a button from code — the keyboard shortcut path, or a tutorial driving
  the UI.

- f63ea11: Bones that follow the pointer. Name a bone `<name>_followPointer` and it sits wherever the
  pointer is, carrying everything hanging from it — attachments, nested spines, text nodes.
  Naming the bone is the whole setup; a slot with the suffix moves the bone it hangs from.

  The new `layout.pointer` controller tunes it: `strength` for how far every follow bone
  travels (a parallax layer can drift a twentieth of the way), `setStrength()` to single one
  bone out, `setPosition()` to drive it from a gamepad instead of a pointer, and `enabled` to
  put the bones back at their setup position.

- f63ea11: Sounds are loaded up front at `init()` instead of on first use, so the first click is not
  the one that waits for the file.

  One name can stand for a set of files, picked at random per play — three coin sounds under
  `coin` stop the tenth coin sounding like the first. Names the manifest shortened are
  resolved back, and three places asking for the same sound in the same frame hear it once.

  Channels follow the event name: one starting with `music` plays on the music channel,
  everything else is FX, looping when the name ends in `_loop`. A looping FX belongs to the
  animation whose timeline fired it and stops with it, so a spin loop cannot outlive the spin
  — though it keeps going while another running animation still wants it, which is what makes
  five reels sharing one loop stop it only on the last.

  The authored mix is scaled by the player's music and FX dials rather than replaced by them,
  so relative levels set in the editor survive the volume slider.

- f63ea11: Text nodes sit centred on their bone — the middle of the value, measured off the glyphs on
  every change, not the corner of a line box. They stay centred as the value grows, wraps, or
  is scaled down to fit.

  Bitmap text gained the rest of what the system font already had: wrapping at `maxWidth`
  rather than Pixi's default of 100, a `maxHeight` twin, per-line alignment, and multi-line
  spacing measured from the glyphs. A word the atlas has no pictures for is drawn instead of
  dropped silently.

  New on the controller: `has()` to ask whether a text node exists, `seed()` to set a value
  without announcing it, `setMaxHeight()`, `getBySpine()` and `getBitmapInstances()`.

  Changing a text value now fires a synthetic `<key>_change` animation event, so a spine can
  animate its own field — a balance that flashes when it goes up needs no code.

### Patch Changes

- f63ea11: Fixes:

  - A slot texture's frame is sized against the page's logical size, so art on a half-size
    atlas no longer samples at half UV and comes out blurred on some devices.
  - Slot-texture extraction follows the Spine 4.3 sequence API.
  - A pose Spine cannot undo itself is put back on stop, and an entry that never applied is
    left alone when it replays, instead of stamping a pose that was never shown.
  - Bitmap fonts scale from the right anchor.
  - A shared spine child is multiplied into one instance per parent rather than being moved
    to the last one.
  - Dropped the unpaired FX stop log line.

## 0.0.2

### Patch Changes

- 0ce1768: Publish to GitHub Packages under the @pixijs-userland scope.
