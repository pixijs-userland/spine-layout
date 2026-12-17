---
'@pixi/spine-layout': minor
---

Bone layout keeps the configured document and resolves it as the scene changes. `orientations.portrait` / `orientations.landscape` replace bindings per orientation; `setOrientation()` lets the game's UI decide the orientation instead of the game viewport's shape. Rules whose spine is not registered yet (and the rules depending on them) wait in `pending` instead of failing, and are bound when the layout builds that spine (or on `refresh()`), without disturbing standing bindings.
