import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('howler', () => ({
    Howl: vi.fn(),
    Howler: { mute: vi.fn() },
}));

import { Howl, Howler } from 'howler';
import { Sounds } from '../../src/core/controllers/Sounds.controller';
import type { AssetsManifest } from 'pixi.js';

type FakeHowl = {
    play: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    mute: ReturnType<typeof vi.fn>;
    volume: ReturnType<typeof vi.fn>;
    playing: ReturnType<typeof vi.fn>;
    on: ReturnType<typeof vi.fn>;
    once: ReturnType<typeof vi.fn>;
    loop: ReturnType<typeof vi.fn>;
    fade: ReturnType<typeof vi.fn>;
    unload: ReturnType<typeof vi.fn>;
};

function makeFakeHowl(): FakeHowl {
    return {
        play: vi.fn(() => 1),
        stop: vi.fn(),
        mute: vi.fn(),
        volume: vi.fn(),
        playing: vi.fn(() => false),
        on: vi.fn((event: string, cb: () => void) => {
            if (event === 'end') cb();
        }),
        once: vi.fn(),
        loop: vi.fn(),
        fade: vi.fn(),
        unload: vi.fn(),
    };
}

function makeManifest(aliases: string[]): AssetsManifest {
    return {
        bundles: [{ name: 'sounds', assets: aliases.map((a) => ({ alias: a, src: `${a}.ogg` })) }],
    } as AssetsManifest;
}

let fakeHowl: FakeHowl;
let visibilityHandler: (() => void) | undefined;

/** Step past the window in which a repeated FX request counts as one burst and is dropped. */
function passDuplicateWindow() {
    vi.advanceTimersByTime(50);
}

beforeEach(() => {
    // Sounds dates each FX request to drop duplicates, so the tests own the clock.
    vi.useFakeTimers();
    fakeHowl = makeFakeHowl();
    vi.mocked(Howl).mockClear();
    // Regular function (not arrow) so it can be called with `new`.
    vi.mocked(Howl).mockImplementation(function () {
        return fakeHowl as unknown as InstanceType<typeof Howl>;
    } as unknown as typeof Howl);
    vi.mocked(Howler.mute).mockClear();

    visibilityHandler = undefined;
    Object.defineProperty(globalThis, 'window', {
        value: {
            addEventListener: vi.fn((event: string, cb: () => void) => {
                if (event === 'visibilitychange') visibilityHandler = cb;
            }),
            removeEventListener: vi.fn(),
        },
        configurable: true,
        writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
        value: { hidden: false },
        configurable: true,
        writable: true,
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

/** A window whose pointerdown listeners stay live until removed; returns what dispatches a tap. */
function tappableWindow(): () => void {
    const taps = new Set<() => void>();
    Object.defineProperty(globalThis, 'window', {
        value: {
            addEventListener: (event: string, cb: () => void) => {
                if (event === 'pointerdown') taps.add(cb);
            },
            removeEventListener: (event: string, cb: () => void) => {
                if (event === 'pointerdown') taps.delete(cb);
            },
        },
        configurable: true,
        writable: true,
    });
    return () => [...taps].forEach((cb) => cb());
}

// ─── Construction ─────────────────────────────────────────────────────────────

describe('Sounds – construction', () => {
    it('listens for the first tap, but leaves visibility and Howler alone until it is initialized', () => {
        new Sounds();
        expect(window.addEventListener).toHaveBeenCalledWith('pointerdown', expect.any(Function), {
            once: true,
        });
        expect(window.addEventListener).toHaveBeenCalledTimes(1);
        expect(Howler.mute).not.toHaveBeenCalled();
    });

    it('registers the visibility listener and mutes on the first init only', () => {
        const s = new Sounds();
        vi.mocked(window.addEventListener).mockClear();
        s.init(makeManifest([]));
        s.init(makeManifest([]));

        expect(window.addEventListener).toHaveBeenCalledWith(
            'visibilitychange',
            expect.any(Function),
        );
        expect(window.addEventListener).toHaveBeenCalledTimes(1);
        expect(Howler.mute).toHaveBeenCalledWith(true);
        expect(Howler.mute).toHaveBeenCalledTimes(1);
    });

    it('activated is false before user interaction', () => {
        const s = new Sounds();
        expect(s.activated).toBe(false);
    });
});

describe('Sounds – dispose', () => {
    it('unloads every Howl, empties the caches and takes the window listeners off', async () => {
        const s = new Sounds();
        s.init(makeManifest(['coin', 'theme_music']));
        s.onUserInteraction();
        s.playFX('coin');
        s.playMusic('theme_music');
        expect(Howl).toHaveBeenCalledTimes(2);

        s.dispose();

        expect(fakeHowl.unload).toHaveBeenCalledTimes(2);
        expect(window.removeEventListener).toHaveBeenCalledWith(
            'visibilitychange',
            expect.any(Function),
        );

        // nothing is cached or known any more: the same request creates nothing
        vi.mocked(Howl).mockClear();
        s.playFX('coin');
        expect(Howl).not.toHaveBeenCalled();
    });

    it('is ready for another init, which installs the listeners again', () => {
        const s = new Sounds();
        s.init(makeManifest(['coin']));
        s.dispose();
        vi.mocked(window.addEventListener).mockClear();

        s.init(makeManifest(['coin']));
        s.playFX('coin');

        expect(window.addEventListener).toHaveBeenCalledWith(
            'visibilitychange',
            expect.any(Function),
        );
        expect(Howl).toHaveBeenCalledTimes(1);
    });

    it('holds Howl and listener counts flat across repeated init/play/dispose cycles', () => {
        const live = new Set<() => void>();
        Object.defineProperty(globalThis, 'window', {
            value: {
                addEventListener: (_event: string, cb: () => void) => live.add(cb),
                removeEventListener: (_event: string, cb: () => void) => live.delete(cb),
            },
            configurable: true,
            writable: true,
        });
        const s = new Sounds();

        for (let i = 0; i < 20; i++) {
            s.init(makeManifest(['coin']));
            s.onUserInteraction();
            s.playFX('coin');
            passDuplicateWindow();
            s.dispose();
            expect(live.size).toBe(0);
        }

        expect(Howl).toHaveBeenCalledTimes(20);
        expect(fakeHowl.unload).toHaveBeenCalledTimes(20);
    });
});

// ─── mute / unmute ────────────────────────────────────────────────────────────

describe('Sounds – mute / unmute', () => {
    it('mute() calls Howler.mute(true)', () => {
        const s = new Sounds();
        vi.mocked(Howler.mute).mockClear();
        s.mute();
        expect(Howler.mute).toHaveBeenCalledWith(true);
    });

    it('unmute() is a no-op when not initialized', () => {
        const s = new Sounds();
        s.onUserInteraction();
        vi.mocked(Howler.mute).mockClear();
        s.unmute();
        expect(Howler.mute).not.toHaveBeenCalledWith(false);
    });

    it('unmute() is a no-op before user interaction', () => {
        const s = new Sounds();
        s.init(makeManifest([]));
        vi.mocked(Howler.mute).mockClear();
        s.unmute();
        expect(Howler.mute).not.toHaveBeenCalledWith(false);
    });

    it('unmute() is a no-op when settings.muted is true', () => {
        const s = new Sounds({ muted: true });
        s.init(makeManifest([]));
        s.onUserInteraction();
        vi.mocked(Howler.mute).mockClear();
        s.unmute();
        expect(Howler.mute).not.toHaveBeenCalledWith(false);
    });

    it('unmute() calls Howler.mute(false) when initialized, interacted, and not muted', () => {
        const s = new Sounds();
        s.init(makeManifest([]));
        s.onUserInteraction();
        vi.mocked(Howler.mute).mockClear();
        s.unmute();
        expect(Howler.mute).toHaveBeenCalledWith(false);
    });
});

// ─── Activation ──────────────────────────────────────────────────────────────

describe('Sounds – activation', () => {
    it('onUserInteraction() sets activated to true', () => {
        const s = new Sounds();
        s.onUserInteraction();
        expect(s.activated).toBe(true);
    });

    it('onActivation callback fires when onUserInteraction is called', () => {
        const s = new Sounds();
        const cb = vi.fn();
        s.onActivation(cb);
        s.onUserInteraction();
        expect(cb).toHaveBeenCalledOnce();
    });

    it('multiple onActivation callbacks all fire', () => {
        const s = new Sounds();
        const a = vi.fn();
        const b = vi.fn();
        s.onActivation(a);
        s.onActivation(b);
        s.onUserInteraction();
        expect(a).toHaveBeenCalledOnce();
        expect(b).toHaveBeenCalledOnce();
    });

    it('a tap before init still unlocks sound once init runs', () => {
        const tap = tappableWindow();
        const s = new Sounds();

        tap();
        expect(s.activated).toBe(true);

        vi.mocked(Howler.mute).mockClear();
        s.init(makeManifest([]));
        expect(Howler.mute).toHaveBeenLastCalledWith(false);
    });

    it('a tap after dispose still unlocks sound for the next init', () => {
        const tap = tappableWindow();
        const s = new Sounds();
        s.init(makeManifest([]));
        s.dispose();

        tap();
        s.init(makeManifest([]));
        expect(s.activated).toBe(true);
    });

    it('activates once, whether the tap or the game reports the interaction first', () => {
        const tap = tappableWindow();
        const s = new Sounds();
        const cb = vi.fn();
        s.onActivation(cb);

        s.onUserInteraction();
        tap();
        expect(cb).toHaveBeenCalledOnce();
    });

    it('onActivation callback registered after onUserInteraction does not fire retroactively', () => {
        const s = new Sounds();
        s.onUserInteraction();
        const late = vi.fn();
        s.onActivation(late);
        expect(late).not.toHaveBeenCalled();
    });
});

// ─── playFX ───────────────────────────────────────────────────────────────────

describe('Sounds – playFX', () => {
    it('does nothing when fx is undefined', async () => {
        const s = new Sounds();
        s.init(makeManifest(['coin']));
        s.onUserInteraction();
        await s.playFX(undefined);
        expect(Howl).not.toHaveBeenCalled();
    });

    it('does nothing when not initialized', async () => {
        const s = new Sounds();
        s.onUserInteraction();
        await s.playFX('coin');
        expect(Howl).not.toHaveBeenCalled();
    });

    it('plays before user interaction (audio is globally muted until the first one)', async () => {
        // playFX intentionally does not gate on user interaction: init-animation
        // sounds start immediately while Howler is muted, and the first
        // interaction unmutes them.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        vi.mocked(Howler.mute).mockClear();
        s.init(makeManifest(['coin']));
        await s.playFX('coin');
        expect(Howl).toHaveBeenCalledOnce();
        expect(Howler.mute).not.toHaveBeenCalledWith(false);
    });

    it('does nothing when the sound is not in the manifest', async () => {
        const s = new Sounds();
        s.init(makeManifest([]));
        s.onUserInteraction();
        await s.playFX('coin');
        expect(Howl).not.toHaveBeenCalled();
    });

    it('creates a Howl instance when all conditions are met', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['coin']));
        s.onUserInteraction();
        await s.playFX('coin');
        expect(Howl).toHaveBeenCalledOnce();
    });

    it('reuses the existing Howl instance on a second call (no new Howl)', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['coin']));
        s.onUserInteraction();
        await s.playFX('coin');
        const callsBefore = vi.mocked(Howl).mock.calls.length;
        passDuplicateWindow();
        await s.playFX('coin');
        expect(vi.mocked(Howl).mock.calls.length).toBe(callsBefore);
        expect(fakeHowl.play).toHaveBeenCalledTimes(2);
    });

    it('does not restart a looping fx that is already playing', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['spin']));
        s.onUserInteraction();

        await s.playFX('spin', true);
        fakeHowl.playing.mockReturnValue(true);
        fakeHowl.play.mockClear();
        passDuplicateWindow();

        // a looping FX re-fires on every cycle of its animation — it must not stack
        await s.playFX('spin', true);

        expect(fakeHowl.play).not.toHaveBeenCalled();
    });

    it('replays a finished looping fx', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['spin']));
        s.onUserInteraction();

        await s.playFX('spin', true);
        fakeHowl.playing.mockReturnValue(false);
        fakeHowl.play.mockClear();
        passDuplicateWindow();

        await s.playFX('spin', true);

        expect(fakeHowl.play).toHaveBeenCalledOnce();
    });

    it('treats a _loop suffix as a looping fx', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['spin']));
        s.onUserInteraction();

        await s.playFX('spin_loop');

        expect(fakeHowl.loop).toHaveBeenCalledWith(true, 1);
    });

    it('picks randomly from an array argument', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['sfx_a', 'sfx_b']));
        s.onUserInteraction();
        await s.playFX(['sfx_a', 'sfx_b']);
        expect(Howl).toHaveBeenCalledOnce();
    });
});

// ─── Duplicate FX ─────────────────────────────────────────────────────────────

describe('Sounds – duplicate fx', () => {
    it('plays the same fx once when several places ask for it at the same moment', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['coin']));
        s.onUserInteraction();

        // three spines firing the same animation event on one frame: one coin, not one at
        // triple volume
        await s.playFX('coin');
        await s.playFX('coin');
        await s.playFX('coin');

        expect(Howl).toHaveBeenCalledOnce();
        expect(fakeHowl.play).toHaveBeenCalledOnce();
    });

    it('plays again once the window has passed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['coin']));
        s.onUserInteraction();

        await s.playFX('coin');
        vi.advanceTimersByTime(49);
        await s.playFX('coin');
        expect(fakeHowl.play).toHaveBeenCalledOnce();

        vi.advanceTimersByTime(1);
        await s.playFX('coin');
        expect(fakeHowl.play).toHaveBeenCalledTimes(2);
    });

    it('drops a duplicate request for the same set of variants', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['sfx_a', 'sfx_b']));
        s.onUserInteraction();

        // two different random picks stack just as loudly as the same one twice
        await s.playFX(['sfx_a', 'sfx_b']);
        await s.playFX(['sfx_a', 'sfx_b']);

        expect(Howl).toHaveBeenCalledOnce();
    });

    it('keeps different fx independent', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['coin', 'thud']));
        s.onUserInteraction();

        await s.playFX('coin');
        await s.playFX('thud');

        expect(Howl).toHaveBeenCalledTimes(2);
    });

    it('lets an fx replay right after it was stopped', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['coin']));
        s.onUserInteraction();

        await s.playFX('coin');
        s.stopFX('coin');
        await s.playFX('coin');

        expect(fakeHowl.play).toHaveBeenCalledTimes(2);
    });
});

// ─── Variants ─────────────────────────────────────────────────────────────────

describe('Sounds – variants', () => {
    it('plays one of the files the sound ID stands for', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const s = new Sounds({ soundVariants: { stop: ['stop_1', 'stop_2'] } });
        s.init(makeManifest(['stop', 'stop_1', 'stop_2']));
        s.onUserInteraction();

        await s.playFX('stop');

        expect(Howl).toHaveBeenCalledWith(
            expect.objectContaining({ src: [expect.stringContaining('stop_2')] }),
        );
    });

    it('picks a different file the next time', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.9);
        const s = new Sounds({ soundVariants: { stop: ['stop_1', 'stop_2'] } });
        s.init(makeManifest(['stop_1', 'stop_2']));
        s.onUserInteraction();

        await s.playFX('stop');
        passDuplicateWindow();
        await s.playFX('stop');

        expect(Howl).toHaveBeenCalledTimes(2);
        expect(Howl).toHaveBeenCalledWith(
            expect.objectContaining({ src: [expect.stringContaining('stop_1')] }),
        );
        expect(Howl).toHaveBeenCalledWith(
            expect.objectContaining({ src: [expect.stringContaining('stop_2')] }),
        );
    });

    it('skips a variant the manifest does not have', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Math, 'random').mockReturnValue(0.99);
        const s = new Sounds({ soundVariants: { stop: ['stop_1', 'stop_2', 'stop_3'] } });
        s.init(makeManifest(['stop_1']));
        s.onUserInteraction();

        await s.playFX('stop');

        expect(Howl).toHaveBeenCalledWith(
            expect.objectContaining({ src: [expect.stringContaining('stop_1')] }),
        );
    });

    it('plays nothing when none of the variants is in the manifest', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds({ soundVariants: { stop: ['stop_1', 'stop_2'] } });
        s.init(makeManifest(['stop']));
        s.onUserInteraction();

        await s.playFX('stop');

        expect(Howl).not.toHaveBeenCalled();
    });

    it('stops the variant that is playing when the ID is stopped', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Math, 'random').mockReturnValue(0);
        const s = new Sounds({ soundVariants: { stop: ['stop_1', 'stop_2'] } });
        s.init(makeManifest(['stop_1', 'stop_2']));
        s.onUserInteraction();

        await s.playFX('stop');
        s.stopFX('stop');

        expect(fakeHowl.stop).toHaveBeenCalledOnce();
    });

    it('does not start a second variant while one is looping', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.9);
        const s = new Sounds({ soundVariants: { spin: ['spin_1', 'spin_2'] } });
        s.init(makeManifest(['spin_1', 'spin_2']));
        s.onUserInteraction();

        await s.playFX('spin', true);
        fakeHowl.playing.mockReturnValue(true);
        passDuplicateWindow();
        await s.playFX('spin', true);

        expect(Howl).toHaveBeenCalledOnce();
    });

    it('mixes a variant at the volume authored for its ID', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Math, 'random').mockReturnValue(0);
        const s = new Sounds({
            fxVolume: 0.8,
            soundsVolumes: { stop: 0.5 },
            soundVariants: { stop: ['stop_1', 'stop_2'] },
        });
        s.init(makeManifest(['stop_1', 'stop_2']));
        s.onUserInteraction();

        await s.playFX('stop');

        expect(fakeHowl.volume).toHaveBeenCalledWith(0.5, 1);
    });

    it('lets a variant name its own volume', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Math, 'random').mockReturnValue(0);
        const s = new Sounds({
            fxVolume: 0.8,
            soundsVolumes: { stop: 0.5, stop_1: 0.2 },
            soundVariants: { stop: ['stop_1', 'stop_2'] },
        });
        s.init(makeManifest(['stop_1', 'stop_2']));
        s.onUserInteraction();

        await s.playFX('stop');

        expect(fakeHowl.volume).toHaveBeenCalledWith(0.2, 1);
    });
});

// ─── stopFX ───────────────────────────────────────────────────────────────────

describe('Sounds – stopFX', () => {
    it('calls stop() on a previously played fx sound', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['coin']));
        s.onUserInteraction();
        await s.playFX('coin');
        s.stopFX('coin');
        expect(fakeHowl.stop).toHaveBeenCalledOnce();
    });

    it('is a no-op when the sound was never played', () => {
        const s = new Sounds();
        expect(() => s.stopFX('coin')).not.toThrow();
    });
});

// ─── playMusic ────────────────────────────────────────────────────────────────

describe('Sounds – playMusic', () => {
    it('does nothing when the track is not in the manifest', async () => {
        const s = new Sounds();
        s.init(makeManifest([]));
        s.onUserInteraction();
        await s.playMusic('bgm');
        expect(Howl).not.toHaveBeenCalled();
    });

    it('is a no-op when the same track is already playing', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['bgm']));
        s.onUserInteraction();
        await s.playMusic('bgm');
        const callsBefore = vi.mocked(Howl).mock.calls.length;
        await s.playMusic('bgm');
        expect(vi.mocked(Howl).mock.calls.length).toBe(callsBefore);
    });

    it('stops existing music before starting a new track', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['bgm', 'bgm2']));
        s.onUserInteraction();
        await s.playMusic('bgm');
        await s.playMusic('bgm2');
        expect(fakeHowl.stop).toHaveBeenCalled();
    });

    it('keeps the current track playing when the requested one cannot be resolved', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['bgm']));
        s.onUserInteraction();
        await s.playMusic('bgm');
        fakeHowl.stop.mockClear();

        // only other music stops music — a missing track must not silence the game
        await s.playMusic('missing');

        expect(fakeHowl.stop).not.toHaveBeenCalled();
    });

    it('resumes a previously played track and stops the outgoing one', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['bgm', 'bgm2']));
        s.onUserInteraction();
        await s.playMusic('bgm');
        await s.playMusic('bgm2');
        fakeHowl.stop.mockClear();
        fakeHowl.play.mockClear();

        await s.playMusic('bgm');

        expect(fakeHowl.stop).toHaveBeenCalled();
        expect(fakeHowl.play).toHaveBeenCalled();
    });
});

// ─── updateSettings ──────────────────────────────────────────────────────────

describe('Sounds – setFXVolume / authoredFXVolume', () => {
    it('authoredFXVolume returns the per-sound override, unscaled by fxLevel', () => {
        const s = new Sounds({ fxVolume: 0.5, fxLevel: 0.5, soundsVolumes: { counterLoop: 0.3 } });
        expect(s.authoredFXVolume('counterLoop')).toBe(0.3);
    });

    it('authoredFXVolume falls back to fxVolume for an unlisted sound', () => {
        const s = new Sounds({ fxVolume: 0.5 });
        expect(s.authoredFXVolume('coin')).toBe(0.5);
    });

    it('setFXVolume moves a playing fx, scaled by fxLevel', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds({ fxLevel: 0.5 });
        s.init(makeManifest(['coin']));
        s.onUserInteraction();
        await s.playFX('coin');
        fakeHowl.volume.mockClear();

        s.setFXVolume('coin', 1);

        expect(fakeHowl.volume).toHaveBeenCalledWith(0.5);
    });

    it('setFXVolume moves whichever variant of an fx is playing', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds({ soundVariants: { stop: ['stop_1', 'stop_2'] } });
        s.init(makeManifest(['stop_1', 'stop_2']));
        s.onUserInteraction();
        await s.playFX('stop');
        fakeHowl.volume.mockClear();

        s.setFXVolume('stop', 1);

        expect(fakeHowl.volume).toHaveBeenCalledWith(1);
    });

    it('is a no-op when the fx is not currently playing', () => {
        const s = new Sounds();
        expect(() => s.setFXVolume('coin', 1)).not.toThrow();
    });
});

describe('Sounds – updateSettings', () => {
    it('muted:true calls Howler.mute(true)', () => {
        const s = new Sounds();
        vi.mocked(Howler.mute).mockClear();
        s.updateSettings({ muted: true });
        expect(Howler.mute).toHaveBeenCalledWith(true);
    });

    it('muted:false calls Howler.mute(false) when initialized and interacted', () => {
        const s = new Sounds({ muted: true });
        s.init(makeManifest([]));
        s.onUserInteraction();
        vi.mocked(Howler.mute).mockClear();
        s.updateSettings({ muted: false });
        expect(Howler.mute).toHaveBeenCalledWith(false);
    });

    it('fxMuted:true calls mute(true) on all active fx sounds', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['sfx']));
        s.onUserInteraction();
        await s.playFX('sfx');
        s.updateSettings({ fxMuted: true });
        expect(fakeHowl.mute).toHaveBeenCalledWith(true);
    });

    it('musicMuted:true calls mute(true) on all active music tracks', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds();
        s.init(makeManifest(['bgm']));
        s.onUserInteraction();
        await s.playMusic('bgm');
        s.updateSettings({ musicMuted: true });
        expect(fakeHowl.mute).toHaveBeenCalledWith(true);
    });
});

// ─── Volume levels ───────────────────────────────────────────────────────────

describe('Sounds – volume levels', () => {
    it('scales a new fx by the authored volume times fxLevel', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds({ fxVolume: 0.5, fxLevel: 0.5 });
        s.init(makeManifest(['coin']));
        s.onUserInteraction();
        await s.playFX('coin');
        expect(fakeHowl.volume).toHaveBeenCalledWith(0.25, 1);
    });

    it('scales a per-sound override by fxLevel too', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds({ fxVolume: 0.5, fxLevel: 0.5, soundsVolumes: { coin: 0.1 } });
        s.init(makeManifest(['coin']));
        s.onUserInteraction();
        await s.playFX('coin');
        expect(fakeHowl.volume).toHaveBeenCalledWith(0.1 * 0.5, 1);
    });

    it('scales music by musicLevel', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds({ musicVolume: 0.2, musicLevel: 0.5 });
        s.init(makeManifest(['bgm']));
        s.onUserInteraction();
        await s.playMusic('bgm');
        expect(fakeHowl.volume).toHaveBeenCalledWith(0.2 * 0.5, 1);
    });

    it('updateSettings retunes playing sounds, per-sound overrides intact', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const s = new Sounds({ fxVolume: 0.5, soundsVolumes: { coin: 0.1 } });
        s.init(makeManifest(['coin', 'bgm']));
        s.onUserInteraction();
        await s.playFX('coin');
        await s.playMusic('bgm');
        fakeHowl.volume.mockClear();

        s.updateSettings({ fxLevel: 0.5, musicLevel: 0.5 });

        expect(fakeHowl.volume).toHaveBeenCalledWith(0.1 * 0.5);
        expect(fakeHowl.volume).toHaveBeenCalledWith(0.8 * 0.5);
    });
});

// ─── Visibility change ────────────────────────────────────────────────────────

describe('Sounds – visibility change', () => {
    it('mutes when the page becomes hidden', () => {
        new Sounds().init(makeManifest([]));
        vi.mocked(Howler.mute).mockClear();
        Object.defineProperty(globalThis.document, 'hidden', { value: true, configurable: true });
        visibilityHandler?.();
        expect(Howler.mute).toHaveBeenCalledWith(true);
    });

    it('unmutes when the page becomes visible (if initialized and interacted)', () => {
        const s = new Sounds();
        s.init(makeManifest([]));
        s.onUserInteraction();
        vi.mocked(Howler.mute).mockClear();
        Object.defineProperty(globalThis.document, 'hidden', { value: false, configurable: true });
        visibilityHandler?.();
        expect(Howler.mute).toHaveBeenCalledWith(false);
    });

    it('does not unmute on visibility-visible when globally muted', () => {
        const s = new Sounds({ muted: true });
        s.init(makeManifest([]));
        s.onUserInteraction();
        vi.mocked(Howler.mute).mockClear();
        Object.defineProperty(globalThis.document, 'hidden', { value: false, configurable: true });
        visibilityHandler?.();
        expect(Howler.mute).not.toHaveBeenCalledWith(false);
    });
});

describe('Sounds – preload and load', () => {
    const fetched = () =>
        vi
            .mocked(Howl)
            .mock.calls.map(
                ([options]) =>
                    (options as { src: string[] }).src[0].split('/').pop()!.split('.')[0],
            );

    beforeEach(() => {
        Object.assign(fakeHowl, { once: vi.fn() });
    });

    it('fetches every sound but the ones it is told to leave', () => {
        const s = new Sounds();
        s.init(makeManifest(['music', 'fs_music', 'spin']));

        void s.preload({ except: ['fs_music'] });

        expect(fetched()).toEqual(['music', 'spin']);
    });

    it('fetches a sound it left out once it is asked to load it, and nothing twice', () => {
        const s = new Sounds();
        s.init(makeManifest(['music', 'fs_music']));

        void s.preload({ except: ['fs_music'] });
        void s.load(['fs_music', 'music']);

        expect(fetched()).toEqual(['music', 'fs_music']);
    });
});
