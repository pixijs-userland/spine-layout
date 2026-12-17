---
'@pixi/spine-layout': minor
---

Bone layout `shrink: { min }`: a block above a sibling shrinks first down to a minimum fraction of its full size, then the sibling beneath yields so it keeps that minimum. Chains give way top-down; the bottom block's `min` is a floor. `spanAbove` keeps regions above a sibling within its horizontal span as it narrows. Solved in closed form from the reference envelopes, without per-frame search.
