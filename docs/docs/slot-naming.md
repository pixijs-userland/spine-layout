---
title: Slot Naming
sidebar_position: 3
---

The scene is assembled by scanning slot names. No code changes are needed when the Spine file uses the right prefixes:

| Prefix         | Effect                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| `spine_<id>`   | Attach the child spine with that ID into this slot                                                          |
| `text_<key>`   | Create a text node here (configured via `settings/texts.json`); fires `<key>_change` when its value changes |
| `button_<key>` | Create an invisible interactive sprite; fires `<key>_click/hover/...` events                                |
| `layer_<name>` | A depth that `scene.moveToLayer()` draws a slot child at, wherever that child hangs (Pixi 8)                |

Names also carry **modifiers** — suffixes that change what a bone or slot does:

| Suffix           | On                                           | Effect                      |
| ---------------- | -------------------------------------------- | --------------------------- |
| `_followPointer` | a **bone**, or a slot (which moves its bone) | The bone tracks the pointer |

## Layers

A `layer_<name>` slot marks a depth in the scene, and `scene.moveToLayer(target, name)` draws a slot
child there while it keeps following its own slot. A slot machine's reels are each a skeleton of
their own, so no draw order inside one reel lifts a winning symbol over the reel beside it: a
`layer_activeSymbols` slot in the reels skeleton, after the reels and before the paylines, does.
The slot needs no attachment. Layers need Pixi 8; older engines warn once and leave them empty.

## Bones that follow the pointer

Name a bone `<name>_followPointer` and it sits wherever the pointer is — the mouse on desktop,
the finger being dragged on a touch screen — carrying everything hanging from it: attachments,
nested spines, text nodes. Nothing else is needed; there is no code to write.

```
crosshair_followPointer   ← bone: sits under the pointer
  spine_wand              ← nested spine under that bone: comes along
glow_followPointer        ← slot: moves the bone it hangs from
```

The bone is posed after the animations are applied and before the world transforms are
computed, so a bone the animations translate is overruled by the pointer. Typical uses are an
IK target (the arm aims where the mouse is), a crosshair, or a parallax layer that drifts only
part of the way:

```ts
layout.pointer.strength = 0.2; // every follow bone travels a fifth of the way
layout.pointer.setStrength('clouds_followPointer', 0.05); // this one barely at all
layout.pointer.enabled = false; // bones back to their setup position
```

See [PointerController](./api/PointerController.md) for the rest of the API.

## Text change events

Whenever a text node's value actually changes, an event named `<key>_change` is fired — so
`text_balance` fires `balance_change`. Everything under the matching `event_<key>_change/`
animation folder plays, exactly like button events:

```
event_balance_change/
  balance_up
  balance_down
```

Seeding the configured `value` at registration is not a change and fires nothing, and setting
the same value again is a no-op. For an animated count-up (`animateNumber`, or `set(…, true)`)
the event fires once at the start, so the spine animation runs alongside the counter rather
than after it.

Listeners get the previous and next value:

```ts
layout.animations.addEventListener('balance_change', (_spineID, _spine, event) => {
    console.log(event); // { eventName: 'balance_change', from: '100', to: '250' }
});
```

On multiple-instance spines the bare slot key is used, so `counter_1`'s `text_reward` fires
`reward_change`, not `counter_1_reward_change`.

In `texts.json` a multiple-instance spine's text is styled by up to three sections, merged in
this order: the skeleton the instance was built from (`symbol` for `symbol_0_reel_1`), the id
without its number (`counter` for `counter_1`), then the instance's own section. One `symbol`
section therefore styles every symbol on every reel, and an instance section overrides it.

## Switching a nested spine on and off

What hangs off a slot — a nested spine, a text, particles — follows the slot's alpha: at 0 it is
hidden. For an on/off switch instead of a fade, give the slot a **point attachment** in any
skin. From then on the object shows only while the slot has an attachment, so the animator keys
the point in to show it and keys the attachment off to hide it, like any image.

```
spine_coin        ← slot: the nested spine `coin` hangs here
  switch          ← point attachment: keyed in, `coin` shows; keyed off, it hides
```

A point draws nothing, so the slot shows no art of its own either way. A slot with no point
keeps showing its object when its attachment goes.
