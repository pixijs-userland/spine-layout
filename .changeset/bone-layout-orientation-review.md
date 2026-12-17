---
'@pixi/spine-layout': patch
---

Bone layout pending rules are bound by the host's next `refresh()` / `setOrientation()` / `setViewport('game')`, no longer while SpineLayout builds the spines (before their `init` pose could be measured). Refreshes keep standing bindings and their measured bounds, a failed orientation turn is retried, `remove()` of a configured rule sticks until the next `configure()`, rules and overrides of every orientation are checked up front, and `BoneLayoutBinding` is exported from the core entries.
