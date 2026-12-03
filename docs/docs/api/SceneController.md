---
title: SceneController
sidebar_position: 6
---

Wires the full scene hierarchy: nests child spines into parent slots, creates text nodes, and activates interactive button sprites. Accessed via `layout.scene`.

## Methods

### attachBones

```ts
attachBones(only?: Set<SpineID>)
```

Nests child spines into the slot that names them (via `spine_<id>` naming). Pass `only` to run over a subset of the registry — the spines a `createInstance` call just built — leaving the ones already wired alone; `attachTexts`, `activateButtonBones` and `syncSlotObjectsWithDrawOrder` take the same argument.

---

### attachTexts

```ts
attachTexts(only?: Set<SpineID>);
```

Scans all spines for `text_<key>` slots and creates `Text`/`BitmapText` nodes inside them per `settings/texts.json`.

---

### activateButtonBones

```ts
activateButtonBones(only?: Set<SpineID>);
```

Creates invisible interactive sprites over `button_<key>` slots and wires pointer events to animation events (`<key>_click`, `<key>_hover`, etc.).

The sprite's hit area is the shape of the attachment the slot holds when the pointer is tested — a region's quad, with its own offset, rotation and scale from the bone, a mesh's hull, or a bounding box's polygon, which is how a skeleton that packs no image draws a button at all; a weighted mesh or box where its bones put it — so the whole of the art the player sees answers the pointer, clipped where the skeleton's clipping attachment clips the art. It is read afresh on every test, not once when the scene is built: an attachment swapped by an animation, a state (a landscape and a portrait body keyed by `state_landscape/` / `state_portrait/`), a skin or a sequence changes the clickable area with it, the sprite follows the bone wherever it moves, and an empty slot takes no clicks. No skeleton answers a hit-test with its own art: Pixi hands an interactive ancestor's mode down to every child, and a `Spine` would otherwise claim its whole bounding box, so a hero or a popup drawn over a button would swallow the click. Only what a `button_` bone wraps is a hit target of its own.

---

### addSlotChild

```ts
addSlotChild(spineID: string, slotName: string, child: Container)
```

Manually attaches any Pixi.js `Container` into a named slot on a specific spine.

The child stays the caller's: the layout never destroys it. `clear()` and the layout's `destroy()` detach it intact, so a game can hang its own objects off bones and take them back across a teardown.

---

### releaseSlotChildren

```ts
releaseSlotChildren(): { spineID: string; slotName: string; child: Container }[]
```

Detaches every child `addSlotChild` added, without destroying any of them, and returns each with the spine and slot it hung on — what a rebuild hangs on the same slots of the new scene.

---

### moveToLayer

```ts
moveToLayer(target: string | Container, name: string): boolean
```

Draws a nested spine (by id) or an `addSlotChild` view at the depth of the `layer_<name>` slot, while it keeps following its own slot's transform, alpha and visibility. Returns `false`, moving nothing, when there is no such layer or the target hangs in no slot. Pixi 8 only.

---

### leaveLayer

```ts
leaveLayer(target: string | Container)
```

Puts what `moveToLayer` moved back at its own slot's depth. `clear()` does it for everything still moved.

---

### hasLayer

```ts
hasLayer(name: string): boolean
```

Whether the scene has a `layer_<name>` slot.
