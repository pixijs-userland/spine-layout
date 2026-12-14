# Bone layout settings and editor integration

Bone layout is a Spine Layout feature. Its solver and pose lifecycle are in the library; game/editor hosts supply viewport rectangles and load the same JSON settings. Pixi Layout and Yoga are not used.

## Shared document

`settings/bone-layout.json` has `version: 1` and a `bindings` array. The executable types are exported as `BoneLayoutSettings` and `BoneLayoutOptions`; `schemas/bone-layout.schema.json` describes the JSON shape. A `(spine instance ID, bone name)` pair is unique. IDs refer to concrete scene instances, not all instances of a skeleton. Configure after the scene has been built:

```ts
layout.boneLayout.configure(settings);
layout.boneLayout.setViewport('game', gameRect);
layout.boneLayout.setViewport('screen', screenRect);
```

Viewports and reference rectangles use the target bone parent's authored coordinates (Y up). Screen and game are distinct: a background may cover the renderer while the chest and popup use the area left by the platform GUI. The caller converts each viewport to this space, including its position and scale. The present BB bindings share the root bone parent; nested parents need their own correctly converted viewport names. Settings contain no window, DOM, renderer, callback or game-controller reference. Unknown/unavailable viewport areas leave that binding dormant until the host supplies them.

A literal `referenceBounds` is `{ x, y, width, height }`. Alternatively `{ spine, slot? }` measures the referenced instance once in its current authored pose: a complete Spine view, or one attachment's geometry transformed into that instance's space. Display bounds are converted to the authored Y axis. Configure only after the reference pose, skin and attachments have been applied. Reconfigure after reference content changes; dimensions are never scanned every frame. For animation envelopes, use a stable explicit rectangle instead of sampling live effects.

- `referenceHeight` + numeric/percentage `maxHeight` retains animation overshoot and caps the reference pose, as in the chest prototype.
- `fit: "cover"` + `referenceBounds` + `viewport` covers the full rectangle by scaling about the animated bone origin. Off-center pivots, rotation, shear and mirrored axes are handled in parent space. `minScale: 1` prevents shrinking. A zero/singular animated transform is preserved until it becomes invertible. Bounds lying entirely on one side of the origin may be unable to reach a viewport by scaling alone. By default this is reported. `coverFallback: "shift"` permits the smallest required translation at a covering scale, only when preserving the origin cannot cover. Followers include this translation. BB portrait base art needs this explicit fallback.
- `anchor: { x: 0.5, y: 0.5 }` places the setup origin at the viewport center while retaining animated translation relative to setup.
- `when.orientation` is derived from the `game` viewport; square is landscape. `when.slot` requires a nonzero-alpha slot with an attachment, evaluated after animation application.
- `follow.sources` names fitted sibling bones in the same skeleton. The one active source scales the follower's distance from itself, preserving follower size. By default more than one active source is an actionable error. `selection: "mostVisible"` selects the largest slot alpha during crossfades, with ties resolved by explicit source order. `follow.clamp` keeps its reference content away from a viewport's left edge; a shared `group` applies the largest needed correction to every follower in the group. These are geometry rules, without BB mode or counter names in the library.

All rules run after animation application and before the normal world-transform/constraint pass. Local position and scale are restored before the next animation application, including unkeyed channels and zero factors. BoneData is never changed. Constraints can override the computed pose afterward; arbitrary constrained/nested bone behavior needs explicit authoring and tests rather than an implied guarantee.

## Planned Magic Editor implementation (not implemented in this step)

1. `packages/magic-files/src/folderChange.ts`: classify bone-layout.json as settings, not a skeleton. `Files.controller.ts`: load it after scene creation, retain it over rebuild/reset, hot reload transactionally, save edits against the current disk content and surface conflicts. Register the schema and distinguish missing settings (no layout) from invalid settings (report the precise field and retain the last valid document).
2. Canvas adapters (`LegacyCanvas` / `Pixi8Canvas`): supply simulated `screen` and `game` rectangles through the same API. Preview a game's canvas and reserved GUI/operator areas. Editor pan/zoom in `ViewportGestures` is camera navigation; it must not change the simulated game size, orientation or saved rules.
3. Add a Bone Layout section with concrete spine/bone selectors, reference rectangle/source selection, cover/maxHeight/anchor, activation and follower/clamp controls. Show effective bounds/viewport guides, source selection, computed scale and validation errors. The UI edits the shared document; it does not duplicate the solver.
4. Exercise reload, undo/save, missing bones/slots, changed assets, instance replacement, portrait/landscape, Pixi 4 and Pixi 8. Keep feature-disabled projects byte-for-byte unchanged. Do not silently add defaults to every project.
5. Release/merge the library first. Only then update magic-platform's submodule pointer to a merged library commit and land editor integration. No pointer to this prototype branch is committed.

The BB example is in its `assets/settings/bone-layout.json`. The remaining game-specific flight targets, round transitions and GUI field discovery belong to game adapters, even when a future generic anchor/target rule is useful.
