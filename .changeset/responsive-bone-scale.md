---
"@pixi/spine-layout": minor
---

Add a renderer-independent BoneLayoutController with numeric/percentage maxHeight and non-accumulating uniform scale over animated bone poses. Expose local bone scale and a beforeAnimations engine hook. Layout reset clears the bindings.

Add versioned bone-layout.json settings, a published JSON Schema, off-center cover with optional shift fallback, sibling position following with shared edge clamping, viewport anchors and slot/orientation activation. Measure reference geometry once and compose all transforms before world updates without changing BoneData.

Add width/contain fitting of stable authored envelopes, bounds alignment, remaining space above a fitted sibling and follower scale groups. Preserve animated deltas, reject cyclic area dependencies, and recover from zero available header height.

Allow independent local pivots, fractional viewport regions and sibling-relative scale caps, so components can keep a shared size baseline without following each other's position.

Add maxWidth and fitting size ceilings, authored offsets scaled with a fitted sibling, and validation without replacing the active document.

Allow bindings to be disabled and re-enabled without discarding their settings. Verify the exported JSON Schema using JSON import attributes in the packed-package ESM check.
