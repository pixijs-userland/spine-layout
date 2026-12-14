---
"@pixi/spine-layout": minor
---

Add a renderer-independent BoneLayoutController with numeric/percentage maxHeight and non-accumulating uniform scale over animated bone poses. Expose local bone scale and a beforeAnimations engine hook. Layout reset clears the bindings.

Add versioned bone-layout.json settings, a published JSON Schema, off-center cover with optional shift fallback, sibling position following with shared edge clamping, viewport anchors and slot/orientation activation. Measure reference geometry once and compose all transforms before world updates without changing BoneData.
