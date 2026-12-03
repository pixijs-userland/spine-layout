import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('howler', () => ({
    Howl: vi.fn(),
    Howler: { mute: vi.fn() },
}));

import { Howl } from 'howler';
import { Sounds } from '../../src/core/controllers/Sounds.controller';
import type { AssetsManifest } from 'pixi.js';
import type { SoundAdapter } from '../../src/core/config/types';

// The player still serves a layout: its options parameters take the layout's `SoundEvent` too.
const adapter: SoundAdapter = new Sounds();

void adapter;

/** A fake `Howl` that keeps its `once` handlers, so a test can say when its file loads or fails. */
type FakeHowl = {
    src: string[];
    format?: string[];
    play: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    mute: ReturnType<typeof vi.fn>;
    volume: ReturnType<typeof vi.fn>;
    loop: ReturnType<typeof vi.fn>;
    fade: ReturnType<typeof vi.fn>;
    playing: ReturnType<typeof vi.fn>;
    unload: ReturnType<typeof vi.fn>;
    once: (event: string, handler: (...args: unknown[]) => void) => void;
    emit: (event: string) => void;
};

let howls: FakeHowl[];

function makeHowl(options: { src: string[]; format?: string[] }): FakeHowl {
    const handlers: Record<string, Array<(...args: unknown[]) => void>> = {};

    return {
        src: options.src,
        format: options.format,
        play: vi.fn(() => 7),
        stop: vi.fn(),
        mute: vi.fn(),
        // As Howler's: with no arguments, the group volume, which per-id calls leave at 1.
        volume: vi.fn(() => 1),
        loop: vi.fn(),
        fade: vi.fn(),
        playing: vi.fn(() => false),
        unload: vi.fn(),
        once: (event, handler) => (handlers[event] ??= []).push(handler),
        emit: (event) => {
            const queued = handlers[event] ?? [];

            handlers[event] = [];
            queued.forEach((handler) => handler(0, 'error'));
        },
    };
}

/** The fake made for a file whose path contains `name`. */
const howlOf = (name: string) =>
    howls.find((howl) => howl.src.some((src) => src.includes(`/${name}.`)))!;

function manifest(bundle: string, names: string[], formats = ['ogg']): AssetsManifest {
    return {
        bundles: [
            {
                name: bundle,
                assets: names.map((name) => ({
                    alias: [`${bundle}/${name}`, name],
                    src: formats.map((format) => `${bundle}/${name}.${format}`),
                })),
            },
        ],
    } as AssetsManifest;
}

function ready(
    settings: ConstructorParameters<typeof Sounds>[0],
    names: string[],
    bundle = 'sounds',
) {
    const s = new Sounds(settings);

    s.init(manifest(bundle, names), bundle === 'sounds' ? undefined : { bundle });
    s.onUserInteraction();

    return s;
}

beforeEach(() => {
    vi.useFakeTimers();
    howls = [];
    vi.mocked(Howl).mockReset();
    vi.mocked(Howl).mockImplementation(function (options: { src: string[]; format?: string[] }) {
        const howl = makeHowl(options);

        howls.push(howl);

        return howl as unknown as InstanceType<typeof Howl>;
    } as unknown as typeof Howl);
});

describe('Sounds – the bundle', () => {
    it('reads the sounds from the bundle it is told, apart from the prefix', () => {
        const s = ready({}, ['Main', 'Win'], 'audio');

        expect(s.has('Main')).toBe(true);
        expect(s.has('Win')).toBe(true);
        expect(s.has('Missing')).toBe(false);
    });

    it('hands Howler the formats in preference order, whatever order the manifest lists', () => {
        const s = new Sounds();

        s.init(manifest('sounds', ['coin'], ['wav', 'mp3', 'm4a', 'ogg']));
        s.onUserInteraction();
        s.playFX('coin');

        expect(howlOf('coin').src).toEqual([
            'assets/sounds/coin.ogg',
            'assets/sounds/coin.m4a',
            'assets/sounds/coin.mp3',
            'assets/sounds/coin.wav',
        ]);
    });

    it('takes a manifest whose src is a single string', () => {
        const s = new Sounds();

        s.init({
            bundles: [{ name: 'sounds', assets: [{ alias: ['coin'], src: 'sounds/coin.ogg' }] }],
        } as AssetsManifest);
        s.onUserInteraction();
        s.playFX('coin');

        expect(howlOf('coin').src).toEqual(['assets/sounds/coin.ogg']);
    });
});

describe('Sounds – a sound with only a path alias', () => {
    // AssetPack drops a bare alias another asset also claims: big-hunt's `DL` music beside the
    // `DL` symbol spine keeps only its path aliases.
    const pathOnly = {
        bundles: [
            {
                name: 'audio',
                assets: [
                    {
                        alias: ['audio/music/DL.mp3', 'audio/music/DL', 'DL.mp3'],
                        src: ['audio/music/DL.ogg'],
                    },
                    { alias: ['audio/Win', 'Win'], src: ['audio/Win.ogg'] },
                ],
            },
        ],
    } as AssetsManifest;

    it('is found by its bare name', () => {
        const s = new Sounds();

        s.init(pathOnly, { bundle: 'audio' });
        s.onUserInteraction();
        s.playMusic('DL');

        expect(s.has('DL')).toBe(true);
        expect(howlOf('DL').src).toEqual(['assets/audio/music/DL.ogg']);
    });

    it('is preloaded once, under its bare name', async () => {
        const s = new Sounds();

        s.init(pathOnly, { bundle: 'audio' });
        const loading = s.preload();

        howls.forEach((howl) => howl.emit('load'));
        await loading;

        expect(howls.map((howl) => howl.src[0]).sort()).toEqual([
            'assets/audio/Win.ogg',
            'assets/audio/music/DL.ogg',
        ]);
    });
});

describe('Sounds – a volume per play', () => {
    it('plays an FX at the volume asked for, scaled by fxLevel, on its own sound id', () => {
        const s = ready({ fxVolume: 0.8, fxLevel: 0.5 }, ['Win']);

        s.playFX('Win', false, { volume: 0.4 });

        expect(howlOf('Win').volume).toHaveBeenCalledWith(0.2, 7);
        expect(howlOf('Win').loop).toHaveBeenCalledWith(false, 7);
    });

    it('goes back to the authored volume on a play that names none', () => {
        const s = ready({ fxVolume: 0.8 }, ['Win']);

        s.playFX('Win', false, { volume: 0.4 });
        vi.advanceTimersByTime(50);
        s.playFX('Win');

        expect(howlOf('Win').volume).toHaveBeenLastCalledWith(0.8, 7);
    });

    it('ignores a layout event, which carries no volume', () => {
        const s = ready({ fxVolume: 0.8 }, ['Win']);

        s.playFX('Win', false, {
            action: 'play',
            kind: 'fx',
            name: 'Win',
            loop: false,
            spineID: 'a',
        } as never);

        expect(howlOf('Win').volume).toHaveBeenCalledWith(0.8, 7);
    });

    it('plays music at the volume asked for, scaled by musicLevel', () => {
        const s = ready({ musicVolume: 0.8, musicLevel: 0.5 }, ['Main']);

        s.playMusic('Main', { volume: 0.6 });

        expect(howlOf('Main').volume).toHaveBeenCalledWith(0.3, 7);
        expect(howlOf('Main').loop).toHaveBeenCalledWith(true, 7);
    });

    it('keeps a play volume through a settings change such as a mute', () => {
        const s = ready({ musicVolume: 0.8 }, ['Main']);

        s.playMusic('Main', { volume: 0.6 });
        s.updateSettings({ muted: true });

        expect(howlOf('Main').volume).toHaveBeenLastCalledWith(0.6);
    });
});

describe('Sounds – fade', () => {
    it('fades a playing FX from the level it was played at, not the group volume', () => {
        const s = ready({ fxLevel: 0.5 }, ['WinEpic']);

        s.playFX('WinEpic', false, { volume: 0.4 });
        howlOf('WinEpic').playing.mockReturnValue(true);
        s.fade('WinEpic', 0, 300);

        expect(howlOf('WinEpic').fade).toHaveBeenCalledWith(0.2, 0, 300);
    });

    it('fades music by musicLevel, from its authored level', () => {
        const s = ready({ musicVolume: 0.8, musicLevel: 0.5 }, ['Main']);

        s.playMusic('Main');
        howlOf('Main').playing.mockReturnValue(true);
        s.fade('Main', 1, 100);

        expect(howlOf('Main').fade).toHaveBeenCalledWith(0.4, 0.5, 100);
    });

    it('starts a second fade where the first one was headed', () => {
        const s = ready({}, ['Main']);

        s.playMusic('Main', { volume: 0.6 });
        howlOf('Main').playing.mockReturnValue(true);
        s.fade('Main', 0.2, 100);
        s.fade('Main', 0, 100);

        expect(howlOf('Main').fade).toHaveBeenLastCalledWith(0.2, 0, 100);
    });

    it('leaves a sound that is not playing alone', () => {
        const s = ready({}, ['WinBig']);

        s.playFX('WinBig');
        s.fade('WinBig', 0, 300);

        expect(howlOf('WinBig').fade).not.toHaveBeenCalled();
    });
});

describe('Sounds – stopMusic', () => {
    it('stops the track playing', () => {
        const s = ready({}, ['Main']);

        s.playMusic('Main');
        s.stopMusic('Main');

        expect(howlOf('Main').stop).toHaveBeenCalled();
    });

    it('stops all of it with no name, and the same track can start again', () => {
        const s = ready({}, ['Main']);

        s.playMusic('Main');
        s.stopMusic();
        s.playMusic('Main');

        expect(howlOf('Main').play).toHaveBeenCalledTimes(2);
    });

    it('leaves the track playing alone when another is named', () => {
        const s = ready({}, ['Main', 'DL']);

        s.playMusic('DL');
        s.playMusic('Main');
        howlOf('Main').stop.mockClear();
        s.stopMusic('DL');

        expect(howlOf('Main').stop).not.toHaveBeenCalled();
    });

    it('leaves the current track playing when the one asked for is not in the manifest', () => {
        const s = ready({}, ['Main']);

        s.playMusic('Main');
        s.playMusic('Missing');

        expect(howlOf('Main').stop).not.toHaveBeenCalled();
    });
});

describe('Sounds – a music fallback', () => {
    it('plays the fallback when the track will not load, and stops it as the track', () => {
        const s = ready({}, ['Enhanced Free Spins', 'Free Spins']);

        s.playMusic('Enhanced Free Spins', { volume: 0.5, fallback: 'Free Spins' });
        howlOf('Enhanced Free Spins').emit('loaderror');

        expect(howlOf('Free Spins').play).toHaveBeenCalled();
        expect(howlOf('Free Spins').volume).toHaveBeenCalledWith(0.5, 7);

        s.stopMusic('Enhanced Free Spins');

        expect(howlOf('Free Spins').stop).toHaveBeenCalled();
    });

    it('goes to the fallback straight away once the track is known not to load', () => {
        const s = ready({}, ['Enhanced Free Spins', 'Free Spins', 'Main']);

        s.playMusic('Enhanced Free Spins', { fallback: 'Free Spins' });
        howlOf('Enhanced Free Spins').emit('loaderror');
        s.playMusic('Main');
        howlOf('Enhanced Free Spins').play.mockClear();
        s.playMusic('Enhanced Free Spins', { fallback: 'Free Spins' });

        expect(howlOf('Enhanced Free Spins').play).not.toHaveBeenCalled();
        expect(howlOf('Free Spins').play).toHaveBeenCalledTimes(2);
    });

    it('stops by the fallback’s own name, and the track can be asked for again', () => {
        const s = ready({}, ['Enhanced Free Spins', 'Free Spins']);

        s.playMusic('Enhanced Free Spins', { fallback: 'Free Spins' });
        howlOf('Enhanced Free Spins').emit('loaderror');
        s.stopMusic('Free Spins');
        howlOf('Free Spins').play.mockClear();
        s.playMusic('Enhanced Free Spins', { fallback: 'Free Spins' });

        expect(howlOf('Free Spins').play).toHaveBeenCalledOnce();
    });

    it('lets a fallback that is already playing carry on', () => {
        const s = ready({}, ['Enhanced Free Spins', 'Free Spins']);

        s.playMusic('Enhanced Free Spins', { fallback: 'Free Spins' });
        howlOf('Enhanced Free Spins').emit('loaderror');
        s.stopMusic();
        s.playMusic('Free Spins');
        howlOf('Free Spins').play.mockClear();
        howlOf('Free Spins').stop.mockClear();
        s.playMusic('Enhanced Free Spins', { fallback: 'Free Spins' });

        expect(howlOf('Free Spins').play).not.toHaveBeenCalled();
        expect(howlOf('Free Spins').stop).not.toHaveBeenCalled();

        s.stopMusic('Enhanced Free Spins');

        expect(howlOf('Free Spins').stop).toHaveBeenCalled();
    });

    it('plays no fallback when other music has started meanwhile', () => {
        const s = ready({}, ['Enhanced Free Spins', 'Free Spins', 'Main']);

        s.playMusic('Enhanced Free Spins', { fallback: 'Free Spins' });
        s.playMusic('Main');
        howlOf('Enhanced Free Spins').emit('loaderror');

        expect(howlOf('Free Spins')).toBeUndefined();
    });
});

describe('Sounds – replaceSources', () => {
    it('swaps a sound to new files once they load, and plays them from then on', async () => {
        const s = ready({}, ['coin']);

        s.playFX('coin');
        const old = howlOf('coin');
        const replaced = s.replaceSources([
            { name: 'coin', src: ['blob:/coin.x'], format: ['ogg'] },
        ]);
        const next = howls[howls.length - 1];

        expect(old.unload).not.toHaveBeenCalled();
        next.emit('load');

        await expect(replaced).resolves.toEqual(['coin']);
        expect(old.unload).toHaveBeenCalled();
        expect(next.format).toEqual(['ogg']);

        vi.advanceTimersByTime(50);
        s.playFX('coin');

        expect(next.play).toHaveBeenCalled();
    });

    it('restarts a loop that was playing on the new file', async () => {
        const s = ready({}, ['Main']);

        s.playMusic('Main', { volume: 0.4 });
        howlOf('Main').playing.mockReturnValue(true);
        const replaced = s.replaceSources([{ name: 'Main', src: ['blob:/Main.x'] }]);
        const next = howls[howls.length - 1];

        next.emit('load');
        await replaced;

        expect(next.loop).toHaveBeenCalledWith(true, 7);
        expect(next.volume).toHaveBeenCalledWith(0.4, 7);
    });

    it('restarts a loop still queued on a file that has not loaded', async () => {
        const s = ready({}, ['Main']);

        s.playMusic('Main');
        const replaced = s.replaceSources([{ name: 'Main', src: ['blob:/Main.x'] }]);
        const next = howls[howls.length - 1];

        next.emit('load');
        await replaced;

        expect(next.play).toHaveBeenCalled();
        expect(next.loop).toHaveBeenCalledWith(true, 7);
    });

    it('restarts a loop that a one-shot of the same file played over', async () => {
        const s = ready({}, ['ambience']);

        s.playFX('ambience', true);
        vi.advanceTimersByTime(50);
        s.playFX('ambience');
        const replaced = s.replaceSources([{ name: 'ambience', src: ['blob:/ambience.x'] }]);
        const next = howls[howls.length - 1];

        next.emit('load');
        await replaced;

        expect(next.loop).toHaveBeenCalledWith(true, 7);
    });

    it('keeps the working file when the new one will not load', async () => {
        const s = ready({}, ['coin']);

        s.playFX('coin');
        const old = howlOf('coin');
        const replaced = s.replaceSources([{ name: 'coin', src: ['blob:/coin.x'] }]);

        howls[howls.length - 1].emit('loaderror');

        await expect(replaced).resolves.toEqual([]);
        expect(old.unload).not.toHaveBeenCalled();
    });
});
