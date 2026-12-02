---
'@pixi/spine-layout': patch
---

A skin change on spine-pixi-v8 draws the new skin's attachments with their own geometry. spine-pixi-v8 caches each slot's draw data by attachment name alone, so a skin whose attachment shared a name with another skin's on the same slot (a mesh `main`, then a region `main`) drew with the first one's vertices and UVs. The skins controller now tells the engine after `setSkin`, and the v8 display empties that spine's draw cache. For custom engines: `Engine` has an optional `skinChanged(spine)`, called after every `setSkin`.
