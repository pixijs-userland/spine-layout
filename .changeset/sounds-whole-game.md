---
'@pixi/spine-layout': minor
---

The Howler player can play all of a game's sound, not just the skeletons' events.

- `bundle` setting: the manifest bundle the sounds are in, apart from `prefix`.
- A sound's files are handed to Howler ogg, m4a, mp3, ac3, wav first.
- `playFX(fx, loop, { volume })` and `playMusic(music, { volume, fallback })` set one play's volume, still scaled by the player's dials. A fallback track plays when the track's file will not load.
- `fade`, `stopMusic`, `has` and `replaceSources` (swap a sound's files once the new ones load, and restart a playing loop on them).
- Each play is its own sound id with its own loop and volume. A sound first played once and later as a loop now loops.
- `SpineLayout({ sounds, sharedSounds: true })` gives a shared adapter the manifest but does not dispose it on `destroy`.
