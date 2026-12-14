/**
 * The built-in sound player, on Howler: the default `sounds` adapter of the pixi8 `SpineLayout`.
 * `./core` and `./pixi4` leave it (and Howler) out; a game on them that wants it passes it in:
 * `new SpineLayoutCore({ engine, sounds })`.
 */
export {
    Sounds,
    sounds,
    type MusicOptions,
    type PlayOptions,
    type SoundSettings,
    type SoundSource,
} from './core/controllers/Sounds.controller.js';
