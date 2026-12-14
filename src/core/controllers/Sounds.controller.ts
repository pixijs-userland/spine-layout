import { Howl, Howler } from 'howler';
import type { ManifestAssetLike, ManifestLike, SoundEvent } from '../config/types.js';

/**
 * Two places asking for the same FX this close together mean one event, heard twice: the
 * animations of several spines fire the same named event on the same frame. Howler happily
 * starts a second sound id over the first, and identical waveforms in phase read as one
 * sound at double the volume. Play the first, drop the rest of the burst.
 */
const DUPLICATE_FX_WINDOW_MS = 50;

/**
 * Formats Howler is handed first when a manifest lists a sound in several. The manifest's own
 * order is alphabetical over hashed file names, which is no order at all, and Howler plays the
 * first one the browser supports: ogg is the small low-bitrate variant.
 */
const FORMAT_PREFERENCE = ['ogg', 'm4a', 'mp3', 'ac3', 'wav'];

const extOf = (url: string) => url.split('?')[0].split('.').pop()?.toLowerCase() ?? '';

/** A manifest's sources, in {@link FORMAT_PREFERENCE} order; formats not listed keep theirs, last. */
function byFormatPreference(sources: string[]): string[] {
    const rank = (url: string) => {
        const at = FORMAT_PREFERENCE.indexOf(extOf(url));

        return at < 0 ? FORMAT_PREFERENCE.length : at;
    };

    return [...sources].sort((a, b) => rank(a) - rank(b));
}

/** How one play of a sound goes, where it differs from the authored mix. */
export type PlayOptions = {
    /**
     * This play's volume, 0 to 1, in place of the authored one (`soundsVolumes`, `fxVolume`,
     * `musicVolume`). The player's dial (`fxLevel` / `musicLevel`) still scales it.
     */
    volume?: number;
};

export type MusicOptions = PlayOptions & {
    /**
     * Played instead when this track's file fails to load, and stopped with it: a feature's
     * own music falling back to the feature's general one.
     */
    fallback?: string;
};

/** A sound's files from somewhere other than the manifest: a dev folder's object URLs. */
export type SoundSource = {
    name: string;
    src: string[];
    /** Needed where the URLs carry no extension Howler could read the format from (`blob:`). */
    format?: string[];
};

type Registered = string | string[] | { src: string[]; format?: string[] };

/**
 * The name a spine event would ask for, from any of the aliases the manifest lists a sound under.
 *
 * One file arrives as four of them — `sounds/spin.mp3`, `sounds/spin`, `spin.mp3`, `spin` — and
 * animations name the last. Reducing every alias to it is what keeps a preload from fetching the
 * same file four times, and what makes the instance it leaves behind the one the first `playFX`
 * finds. Bundle-qualified aliases are reduced too, since the bare one is dropped from the manifest
 * wherever a font or a texture has claimed it (see {@link Sounds.resolveSoundKey}).
 */
function bareName(alias: string): string {
    return alias.slice(alias.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
}

export type SoundSettings = {
    debug?: boolean;
    musicMuted: boolean;
    fxMuted: boolean;
    muted: boolean;
    /** Path prefix used for sound name lookups and file paths (e.g. 'sounds') */
    prefix?: string | null;
    /**
     * The manifest bundle the sounds are packed in, where it is not `prefix` (or `sounds`): a
     * game whose skins pack them as `audio`.
     */
    bundle?: string;
    /**
     * Base path the manifest `src` paths are resolved against (e.g. 'assets' or
     * 'assets/<theme>' when each theme has its own manifest). Defaults to 'assets'.
     */
    assetBase?: string;
    /**
     * The game's authored mix: how loud each kind of sound is meant to be relative to the
     * other, with `soundsVolumes` naming per-sound exceptions. The player never touches these.
     */
    musicVolume: number; // 0 to 1
    fxVolume: number; // 0 to 1
    soundsVolumes?: { [key: string]: number };
    /**
     * Sound IDs that stand for a set of files, one of them picked at random per play.
     *
     * An animation names a single sound — the reel's `stop` event — and the game says which
     * files that name may reach, so the reels land on a different sound each time without the
     * skeleton being re-exported. The ID stays the only name anything else needs: `stopFX(id)`
     * stops whichever variant is playing, and one `soundsVolumes` entry against the ID mixes
     * the whole set.
     *
     * A variant the manifest does not have is dropped rather than picked, so a list written
     * ahead of the files plays the ones that arrived instead of falling silent on every third
     * stop.
     */
    soundVariants?: Record<string, string[]>;
    /**
     * The player's dials, 0 to 1. Every music volume is scaled by `musicLevel` and every FX
     * volume — the per-sound exceptions included — by `fxLevel`, so turning a dial moves the
     * whole mix without flattening it.
     */
    musicLevel: number;
    fxLevel: number;
};

export class Sounds {
    private userInteraction = false;
    private initialized = false;
    private soundNames: Map<string, Registered> = new Map();
    private sounds: Map<string, Howl> = new Map();
    private fxSounds: Map<string, Howl> = new Map();
    private musicSounds: Map<string, Howl> = new Map();
    /** When each FX request was last honoured, keyed by request — see DUPLICATE_FX_WINDOW_MS */
    private lastFXPlayedAt: Map<string, number> = new Map();
    private activeMusic: string | null = null;
    /** The file looping for `activeMusic`: the track itself, or its fallback when it would not load. */
    private activeTrack: string | null = null;
    /**
     * Each sound's volume as it was last set, dial included. Howler keeps volumes per sound id,
     * and its group volume — what `volume()` reads — stays at 1 unless something set it, so a
     * fade reads where to start from here.
     */
    private currentVolumes: Map<string, number> = new Map();
    /** Sounds whose file would not load, so a track asked for later goes straight to its fallback. */
    private failed: Set<string> = new Set();
    /** The volume each sound's last play asked for, which settings changes keep rather than reset. */
    private playVolumes: Map<string, number> = new Map();
    /** Sounds playing as loops, which a dev swap of their file restarts on the new one. */
    private loops: Set<string> = new Set();
    private onActivationCallbacks: (() => void)[] = [];
    private onReadyCallbacks: (() => void)[] = [];
    private settings: SoundSettings;
    private listening = false;
    private awaitingTap = false;
    activated = false;

    constructor(settings: Partial<SoundSettings> = {}) {
        this.settings = {
            musicMuted: false,
            fxMuted: false,
            muted: false,
            debug: false,
            musicVolume: 0.8,
            fxVolume: 0.8,
            musicLevel: 1,
            fxLevel: 1,
            ...settings,
        };

        // From construction, not `init`: the module-level `sounds` is built on import, and a tap
        // that lands before the game calls `init` (a launcher's first click, a loading screen)
        // must still count as the gesture that unlocks audio. Where there is no page yet, as in a
        // test or a tool, the first `init` installs it instead.
        this.awaitTap();
    }

    init(pixiManifest?: ManifestLike, settings?: Partial<SoundSettings>) {
        if (settings) {
            this.settings = { ...this.settings, ...settings };
        }

        this.listen();

        if (pixiManifest) {
            this.extractSoundNames(pixiManifest);
        }

        this.initialized = true;

        if (this.settings.debug) {
            console.log('🎶 Sounds initialized', this.soundNames);
        }

        this.playSounds();
        this.fireReadyCallbacks();
    }

    /**
     * Fetches every sound the manifest named, in the background.
     *
     * Without this a sound is fetched the moment it is first asked for, which is the moment it
     * was meant to be heard: the reels of the first spin are already turning while the sound of
     * them is still on the wire. Called once the game is playable, this pays for all of them at a
     * time when nothing is waiting.
     *
     * Nothing waits on it either. Each file is its own request, the promise is there to be
     * watched rather than awaited, and one that will not load resolves like the rest — a sound is
     * not worth failing a game over. Anything asked for while its file is still coming is queued
     * by Howler and plays on arrival, so a preload that is still running changes nothing about
     * what the player hears.
     *
     * `except` names sounds to leave out, for {@link load} to fetch when they are about to be due.
     */
    preload({ except = [] }: { except?: string[] } = {}): Promise<void> {
        const names = new Set<string>();

        this.soundNames.forEach((_source, alias) => names.add(bareName(alias)));
        except.forEach((name) => names.delete(name));

        return this.load([...names]);
    }

    /**
     * Fetches the named sounds now, the ones {@link preload} was told to leave — a feature's music,
     * warmed once the feature is on its way rather than on every launch. Settles like `preload`:
     * once every one has loaded or failed to.
     */
    load(names: string[]): Promise<void> {
        const loading = names
            .filter((name) => !this.sounds.has(name))
            .map((name) => this.warm(name));

        if (this.settings.debug) {
            console.log(`🎶 Preloading ${loading.length} sounds`);
        }

        return Promise.all(loading).then(() => undefined);
    }

    private warm(name: string): Promise<void> {
        const sound = this.howlFor(name);

        if (!sound) return Promise.resolve();

        return new Promise((resolve) => {
            sound.once('load', () => resolve());
            sound.once('loaderror', () => resolve());
        });
    }

    /**
     * The sound's `Howl`, made the first time anything asks for it. One per file: every play of it
     * is a sound id of that `Howl`, so a stop or a mute reaches all of them. A file that will not
     * load is remembered, for a track that has a fallback to go to it straight away.
     */
    private howlFor(name: string): Howl | null {
        const existing = this.sounds.get(name);

        if (existing) return existing;

        const source = this.sourceOf(name);

        if (!source) return null;

        const sound = new Howl({ ...source, preload: true, autoplay: false });

        sound.once('loaderror', (_id, error) => {
            this.failed.add(name);

            if (this.settings.debug) console.warn(`🎶 Could not load "${name}"`, error);
        });
        this.sounds.set(name, sound);

        return sound;
    }

    private extractSoundNames(pixiManifest: ManifestLike) {
        const bundleName = this.bundleName();
        const base = this.settings.assetBase ?? 'assets';
        const assets: ManifestAssetLike[] =
            (pixiManifest.bundles.find((item) => item.name === bundleName)
                ?.assets as ManifestAssetLike[]) ?? [];

        assets.forEach((asset) => {
            if (!asset.src) return;

            if (typeof asset.alias === 'string') {
                this.soundNames.set(asset.alias, asset.src as Registered);
            }

            if (Array.isArray(asset.alias)) {
                const sources = byFormatPreference(([] as string[]).concat(asset.src as string[]));

                const urls = sources.map((src) => `${base}/${src}`);

                asset.alias.forEach((alias) => {
                    this.soundNames.set(alias, urls);

                    // The bundle-qualified bare name (`audio/DL`) as well. A sound in a subfolder has
                    // only its path alias (`audio/music/DL`) once AssetPack has dropped the bare one
                    // over a clash with another asset, and a request names the sound alone. The first
                    // sound of the bundle to reach a bare name keeps it.
                    const key = `${bundleName}/${bareName(alias)}`;

                    if (!this.soundNames.has(key)) this.soundNames.set(key, urls);
                });
            }
        });
    }

    private bundleName(): string {
        return this.settings.bundle || this.settings.prefix || 'sounds';
    }

    onUserInteraction() {
        if (this.awaitingTap) window.removeEventListener('pointerdown', this.onFirstInteraction);
        this.awaitingTap = false;
        this.userInteraction = true;
        this.activated = true;
        this.onActivationCallbacks.forEach((callback) => callback());

        if (this.settings.debug) {
            console.log('🎶 User interaction');
        }

        this.playSounds();
    }

    onActivation(callback: () => void) {
        this.onActivationCallbacks.push(callback);
    }

    /**
     * Plays an FX once, or looping. A set of variants (an array, or an ID `soundVariants` names)
     * plays one of them, picked at random. A loop already running is left to run, and the same
     * FX asked for again within {@link DUPLICATE_FX_WINDOW_MS} plays once.
     *
     * `options` is a layout's {@link SoundEvent} when the layout calls, which carries no volume.
     */
    playFX(fx?: string | string[], loop = false, options?: PlayOptions | SoundEvent) {
        if (!loop && typeof fx === 'string' && fx.endsWith('_loop')) {
            loop = true;
            fx = fx.slice(0, -5);
        }

        try {
            this._playFX(fx, loop, (options as PlayOptions | undefined)?.volume);
        } catch (e) {
            if (this.settings.debug) {
                console.error('🎶 playFX error', e);
            }
        }
    }

    private _playFX(fx: string | string[] | undefined, loop: boolean, volume: number | undefined) {
        // Note: we intentionally do not gate on `userInteraction` here. Sounds
        // triggered by the init animation (which runs before the first user
        // interaction) should start playing immediately in a muted state — the
        // first interaction then unmutes them via `onUserInteraction` -> `unmute`.
        if (!fx || (Array.isArray(fx) && fx.length === 0) || !this.initialized) {
            return;
        }

        const candidates = this.candidatesFor(fx);

        if (candidates.length === 0) {
            if (this.settings.debug) {
                console.warn(`🎶 No sound registered for "${this.requestKey(fx)}"`);
            }

            return;
        }

        // Keyed by the request rather than the resolved sound: a set of variants asked for
        // twice at once picks two different files, and those stack just as loudly.
        const requestKey = this.requestKey(fx);
        const now = Date.now();
        const lastPlayedAt = this.lastFXPlayedAt.get(requestKey);

        if (lastPlayedAt !== undefined && now - lastPlayedAt < DUPLICATE_FX_WINDOW_MS) {
            if (this.settings.debug) {
                console.log('🎶 Skip duplicate FX', requestKey);
            }

            return;
        }

        this.lastFXPlayedAt.set(requestKey, now);

        // A looping FX re-fires every cycle of a looping animation. `Howl.play()` would start a
        // *second*, overlapping sound id each time (and only the newest would be
        // audible-but-doubled), so let the running loop carry on instead. Asked across a set of
        // variants, the second would be a different file looping on over the first.
        if (loop && candidates.some((name) => this.fxSounds.get(name)?.playing())) return;

        const sound = candidates[Math.floor(Math.random() * candidates.length)];

        if (this.settings.debug) {
            console.log('🎶 Play FX', sound);
        }

        if (volume === undefined) this.playVolumes.delete(sound);
        else this.playVolumes.set(sound, volume);

        const instance = this.start(sound, loop, this.fxVolumeOf(sound), this.settings.fxMuted);

        if (!instance) {
            if (this.settings.debug) {
                console.warn(`Failed to play FX: ${sound} - sound not found`);
            }
            return;
        }

        this.fxSounds.set(sound, instance);
    }

    /**
     * Starts one play of a sound: a new sound id of its `Howl`, looping or not and at the volume
     * given. Per id, so a sound already playing keeps its own loop and level. Howler holds a play
     * asked for while the file is still loading and starts it on arrival.
     */
    private start(sound: string, loop: boolean, volume: number, muted: boolean): Howl | null {
        const instance = this.howlFor(sound);

        if (!instance) return null;

        instance.mute(muted);

        const id = instance.play();

        instance.loop(loop, id);
        instance.volume(volume, id);
        this.currentVolumes.set(sound, volume);

        // Only a stop takes a name off: a one-shot of the same file over its running loop leaves
        // the loop playing.
        if (loop) this.loops.add(sound);

        return instance;
    }

    /**
     * The volume an FX is authored at — `soundsVolumes[fx]` (or its variant group's), falling
     * back to the general `fxVolume` — before the player's own `fxLevel` dial is applied. What
     * {@link setFXVolume} interpolates from and towards, so a caller ramping a loop's volume
     * starts from the same level `playFX` would have set it to and can name its target in the
     * same units.
     */
    authoredFXVolume(fx: string): number {
        const volumes = this.settings.soundsVolumes ?? {};

        return volumes[fx] ?? volumes[this.groupOf(fx)] ?? this.settings.fxVolume;
    }

    /**
     * Moves a currently playing FX to a given volume, still scaled by the player's `fxLevel`
     * dial — for a caller that needs to change a loop's level after `playFX` started it (e.g.
     * a win counter's loop getting louder the longer it runs) rather than leave it at the
     * level it started on. A no-op for an FX that is not currently playing.
     */
    setFXVolume(fx: string, volume: number) {
        const scaled = volume * this.settings.fxLevel;

        new Set([fx, ...this.variantsOf(fx)]).forEach((name) => {
            const instance = this.fxSounds.get(name);

            if (!instance) return;

            instance.volume(scaled);
            this.currentVolumes.set(name, scaled);
        });
    }

    /**
     * Fades a playing sound, FX or music, from where it is now to `to` (0 to 1, scaled by the
     * player's dial for its kind) over `ms`. A sound cut short by a skip, rather than stopped
     * dead. A no-op for a sound that is not playing.
     */
    fade(name: string, to: number, ms: number) {
        new Set([name, ...this.variantsOf(name)]).forEach((sound) => {
            const music = this.musicSounds.get(sound);
            const instance = music ?? this.fxSounds.get(sound);

            if (!instance?.playing()) return;

            const level = music ? this.settings.musicLevel : this.settings.fxLevel;
            const target = to * level;

            instance.fade(this.currentVolumes.get(sound) ?? 1, target, ms);
            this.currentVolumes.set(sound, target);
        });
    }

    /** Whether the manifest lists this sound (or, for a set of variants, any of them). */
    has(name: string): boolean {
        return this.candidatesFor(name).length > 0;
    }

    stopFX(fx: string) {
        // A stop is deliberate, so whatever follows it is a new sound rather than the tail of
        // a burst: let it through even if it lands inside the duplicate window.
        this.lastFXPlayedAt.delete(fx);

        // Every file the name can reach, not just the name itself: a `stopFX('stop')` is the
        // inverse of the `playFX('stop')` that may well have started `stop_2`.
        new Set([fx, ...this.variantsOf(fx)]).forEach((name) => {
            this.loops.delete(name);

            const fxInstance = this.fxSounds.get(name);

            if (!fxInstance) return;

            if (this.settings.debug) {
                console.log('🎶 Stop FX', name);
            }

            fxInstance.stop();
        });
    }

    /**
     * Loops a music track, stopping the one before it. A track the manifest lacks leaves the
     * current one playing: only other music stops music. Asked for while already playing, it
     * carries on rather than restarting.
     *
     * `options` is a layout's {@link SoundEvent} when the layout calls, which carries neither field.
     */
    playMusic(music: string, options?: MusicOptions | SoundEvent) {
        const { volume, fallback } = (options ?? {}) as MusicOptions;

        try {
            this._playMusic(music, volume, fallback);
        } catch (e) {
            if (this.settings.debug) {
                console.error('🎶 playMusic error', e);
            }
        }
    }

    private _playMusic(music: string, volume: number | undefined, fallback: string | undefined) {
        if (this.activeMusic === music) return;

        const track = fallback && this.failed.has(music) ? fallback : music;

        if (this.resolveSoundKey(track) === null) {
            if (this.settings.debug) {
                console.warn(`Failed to play music: ${track} - sound not found`);
            }

            return;
        }

        if (this.settings.debug) {
            console.log('🎶 Play music', track);
        }

        // Its fallback, already looping for some other request, carries on rather than restarting.
        if (track === this.activeTrack) {
            this.activeMusic = music;
            return;
        }

        this.stopAllMusic();

        if (volume === undefined) this.playVolumes.delete(track);
        else this.playVolumes.set(track, volume);

        const instance = this.start(
            track,
            true,
            this.musicVolumeOf(track),
            this.settings.musicMuted,
        );

        if (!instance) return;

        this.musicSounds.set(track, instance);
        this.activeMusic = music;
        this.activeTrack = track;

        if (track !== music || !fallback) return;

        // Still the track asked for once its file gives up: `stopMusic(music)` stops the fallback.
        instance.once('loaderror', () => {
            if (this.activeMusic !== music) return;

            this.activeMusic = null;
            this.activeTrack = null;
            this._playMusic(fallback, volume, undefined);
            this.activeMusic = music;
        });
    }

    /**
     * Stops the music: all of it, or only `music` when another track is the one playing (a
     * no-op then, unless that track is still fading out). A fallback stops by its own name too.
     */
    stopMusic(music?: string) {
        if (music === undefined || music === this.activeMusic || music === this.activeTrack) {
            this.stopAllMusic();
            return;
        }

        this.loops.delete(music);
        this.musicSounds.get(music)?.stop();
    }

    private stopAllMusic() {
        this.musicSounds.forEach((sound, name) => {
            this.loops.delete(name);
            sound.stop();
        });

        if (this.settings.debug) {
            console.log('🎶 Stop all music');
        }

        this.activeMusic = null;
        this.activeTrack = null;
    }

    private muteFX() {
        this.settings.fxMuted = true;

        if (this.settings.debug) console.log('🎶 Mute FX');

        this.fxSounds.forEach((sound) => sound.mute(true));
    }

    private unmuteFX() {
        this.settings.fxMuted = false;

        if (this.settings.debug) console.log('🎶 Unmute FX');

        this.fxSounds.forEach((sound) => sound.mute(false));
    }

    private muteMusic() {
        this.settings.musicMuted = true;

        if (this.settings.debug) console.log('🎶 Mute music');

        this.musicSounds.forEach((sound) => sound.mute(true));
    }

    private unmuteMusic() {
        this.settings.musicMuted = false;

        if (this.settings.debug) console.log('🎶 Unmute music');

        this.musicSounds.forEach((sound) => sound.mute(false));
    }

    updateSettings(settings: Partial<SoundSettings>) {
        this.settings = { ...this.settings, ...settings };

        if (this.settings.debug) {
            console.log('🎶 Update settings', this.settings);
        }

        if (this.settings.muted) this.mute();
        else this.unmute();
        if (this.settings.fxMuted) this.muteFX();
        else this.unmuteFX();
        if (this.settings.musicMuted) this.muteMusic();
        else this.unmuteMusic();

        this.musicSounds.forEach((sound, name) =>
            this.retune(sound, name, this.musicVolumeOf(name)),
        );
        this.fxSounds.forEach((sound, name) => this.retune(sound, name, this.fxVolumeOf(name)));
    }

    private retune(instance: Howl, name: string, volume: number) {
        instance.volume(volume);
        this.currentVolumes.set(name, volume);
    }

    private fxVolumeOf(sound: string): number {
        return (
            (this.playVolumes.get(sound) ?? this.authoredFXVolume(sound)) * this.settings.fxLevel
        );
    }

    private musicVolumeOf(track: string): number {
        return (
            (this.playVolumes.get(track) ?? this.settings.musicVolume) * this.settings.musicLevel
        );
    }

    mute() {
        if (this.settings.debug) console.log('🎶 Mute');

        Howler.mute(true);
    }

    unmute() {
        if (!this.userInteraction || !this.initialized || this.settings.muted) return;

        if (this.settings.debug) console.log('🎶 Unmute');

        Howler.mute(false);
    }

    async loadSoundFile(name: string, file: File): Promise<void> {
        const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
        });

        this.soundNames.set(name, [dataUrl]);
    }

    /**
     * Points sounds at new files — a dev folder's object URLs — and swaps each in once it has
     * loaded, so a half-written file a watcher caught mid-save never silences a working one. A
     * loop that was playing restarts on the new file at the level it had: the old `Howl` is
     * unloaded, and the event that started the loop may not come again this session. Resolves
     * with the names that loaded.
     */
    replaceSources(entries: SoundSource[]): Promise<string[]> {
        return Promise.all(
            entries.map(
                ({ name, src, format }) =>
                    new Promise<string | null>((resolve) => {
                        const next = new Howl({ src, format, preload: true, autoplay: false });

                        next.once('load', () => {
                            const previous = this.sounds.get(name);
                            const music = this.musicSounds.has(name);
                            // A loop still queued on a file that has not loaded counts as playing:
                            // unloading that file drops the queued play.
                            const relooping = previous !== undefined && this.loops.has(name);

                            previous?.unload();
                            this.soundNames.set(name, { src, format });
                            this.sounds.set(name, next);
                            this.failed.delete(name);
                            if (music) this.musicSounds.set(name, next);
                            else if (this.fxSounds.has(name)) this.fxSounds.set(name, next);

                            if (relooping) {
                                this.start(
                                    name,
                                    true,
                                    music ? this.musicVolumeOf(name) : this.fxVolumeOf(name),
                                    music ? this.settings.musicMuted : this.settings.fxMuted,
                                );
                            }

                            resolve(name);
                        });
                        next.once('loaderror', (_id, error) => {
                            if (this.settings.debug)
                                console.warn(`🎶 Could not load "${name}"`, error);

                            next.unload();
                            resolve(null);
                        });
                    }),
            ),
        ).then((names) => names.filter((name): name is string => name !== null));
    }

    /** Register a callback to run once sounds are initialized. Fires immediately if already ready. */
    onReady(callback: () => void) {
        if (this.initialized) {
            callback();
        } else {
            this.onReadyCallbacks.push(callback);
        }
    }

    private fireReadyCallbacks() {
        this.onReadyCallbacks.forEach((cb) => cb());
        this.onReadyCallbacks = [];
    }

    private playSounds() {
        if (!this.userInteraction || !this.initialized) return;

        // Apply the actual mute state — not just unmute. `init()` runs more than once
        // (SpineLayout auto-calls `sounds.init(manifest)` with default settings before the
        // game re-inits with the real `muted` value). If the user interacts before the game
        // loads, the first (defaults-only) init would unmute, and a later init carrying
        // `muted: true` would never re-mute here — leaving sound on despite the mute setting.
        if (this.settings.muted) this.mute();
        else this.unmute();
    }

    /**
     * Releases everything `init` and playback built up — every `Howl` is unloaded, the window
     * listeners come off, the maps are emptied — and leaves the instance ready for another
     * `init`. The module-level `sounds` is a singleton, so this is what a layout being torn down
     * calls rather than letting the page's sound cache outlive it.
     */
    dispose() {
        this.sounds.forEach((sound) => sound.unload());
        this.sounds.clear();
        this.fxSounds.clear();
        this.musicSounds.clear();
        this.lastFXPlayedAt.clear();
        this.soundNames.clear();
        this.failed.clear();
        this.playVolumes.clear();
        this.currentVolumes.clear();
        this.loops.clear();
        this.activeMusic = null;
        this.activeTrack = null;
        this.onActivationCallbacks = [];
        this.onReadyCallbacks = [];
        this.initialized = false;
        this.unlisten();
    }

    /**
     * Installed on the first `init` rather than at construction: the singleton is built when the
     * module is imported, and a page that imports the library is not yet a page that plays sound.
     * Muted from here too, for the same reason — nothing plays before `init`, and a layout built
     * before the first interaction must start silent (see `_playFX`). The activation listener is
     * the exception — see the constructor — and outlives `dispose` until the first tap.
     */
    private listen() {
        if (this.listening || typeof window === 'undefined') return;

        this.listening = true;
        this.awaitTap();
        window.addEventListener('visibilitychange', this.onVisibilityChange);
        this.mute();
    }

    private awaitTap() {
        if (this.awaitingTap || this.userInteraction || typeof window === 'undefined') return;

        this.awaitingTap = true;
        window.addEventListener('pointerdown', this.onFirstInteraction, { once: true });
    }

    private unlisten() {
        if (!this.listening) return;

        this.listening = false;
        window.removeEventListener('visibilitychange', this.onVisibilityChange);
    }

    private onFirstInteraction = () => this.onUserInteraction();

    private onVisibilityChange = () => {
        if (document.hidden) {
            this.mute();
        } else if (!this.settings.muted) {
            this.unmute();
        }
    };

    private requestKey(fx: string | string[]): string {
        return Array.isArray(fx) ? fx.join('|') : fx;
    }

    /**
     * Spine events name a sound by its bare file name (`multiplier`), but that bare alias is not
     * guaranteed to reach the manifest: assetpack's `filterUniqueNames` silently drops any alias
     * claimed by more than one asset, across every bundle. A `multiplier.mp3` sound and a
     * `multiplier.fnt` font knock each other's shortcut out, and the sound then resolves to
     * nothing while every uncontested name keeps working. The bundle-qualified alias
     * (`sounds/multiplier`) can only ever be claimed by the sound, so ask for that first.
     *
     * Both forms are set to the same sources by `extractSoundNames`, and only the sounds bundle
     * is read into `soundNames`, so preferring one over the other cannot pick a different file.
     */
    private resolveSoundKey(soundName: string): string | null {
        const bundle = this.bundleName();

        return (
            [`${bundle}/${soundName}`, soundName].find((key) => this.soundNames.has(key)) ?? null
        );
    }

    /** The files a request may play: its variants resolved, minus anything the manifest lacks. */
    private candidatesFor(fx: string | string[]): string[] {
        const requested = Array.isArray(fx) ? fx : [fx];

        return requested
            .flatMap((name) => this.variantsOf(name))
            .filter((name) => this.resolveSoundKey(name) !== null);
    }

    /** The files a sound ID stands for — itself, unless the game named a set for it. */
    private variantsOf(name: string): string[] {
        return this.settings.soundVariants?.[name] ?? [name];
    }

    /** The ID a file is mixed as: the one that named it a variant, or the file itself. */
    private groupOf(sound: string): string {
        const variants = this.settings.soundVariants ?? {};

        return Object.keys(variants).find((id) => variants[id].includes(sound)) ?? sound;
    }

    /** The files Howler is to play for a sound, or null where the manifest has none. */
    private sourceOf(soundName: string): { src: string[]; format?: string[] } | null {
        const key = this.resolveSoundKey(soundName);
        const soundData = key === null ? undefined : this.soundNames.get(key);

        if (!soundData) {
            if (this.settings.debug) {
                const availableSounds = Array.from(this.soundNames.keys()).join(', ');
                console.error(
                    `Sound not found: "${soundName}". Available sounds: [${availableSounds}]`,
                );
            }
            return null;
        }

        if (Array.isArray(soundData)) return soundData.length ? { src: soundData } : null;

        if (typeof soundData === 'string') {
            return {
                src: [
                    `${this.settings.assetBase ?? 'assets'}/${
                        this.settings.prefix ? this.settings.prefix + '/' : ''
                    }sounds/${soundData}.ogg`,
                ],
            };
        }

        return soundData.src.length ? soundData : null;
    }
}

export const sounds = new Sounds();
