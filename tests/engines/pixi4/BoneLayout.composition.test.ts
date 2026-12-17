// @vitest-environment happy-dom
import { beforeAll, expect, it, vi } from 'vitest';
import { BoneLayoutController } from '../../../src/core/controllers/BoneLayout.controller.js';
import type { BoneLayoutSettings } from '../../../src/core/config/boneLayout.js';
import { createPixi4Engine, type Pixi4Engine } from '../../../src/engines/pixi4/index.js';
import { loadPixi4 } from './loadPixi4.js';

let engine: Pixi4Engine;
beforeAll(() => {
    engine = createPixi4Engine(loadPixi4());
});

function composition() {
    const data = engine.spine.readSkeleton(
        {
            skeleton: { spine: '3.8.99' },
            bones: [
                { name: 'root' },
                { name: 'board', parent: 'root', x: -119, y: -150 },
                { name: 'header', parent: 'root', x: -250, y: 80 },
                { name: 'logo', parent: 'root', x: -220, y: 100 },
                { name: 'button', parent: 'root', x: -119, y: -250 },
            ],
            slots: [],
            skins: [],
            animations: {
                pulse: {
                    bones: {
                        header: {
                            scale: [
                                { x: 1, y: 1 },
                                { time: 1, x: 2, y: 2 },
                            ],
                            translate: [{ x: 0 }, { time: 1, x: 10 }],
                        },
                    },
                },
            },
        },
        '',
        {},
    );
    const spine = engine.spine.create(data);
    spine.autoUpdate = false;
    const layout = new BoneLayoutController(engine, new Map([['root', spine]]));
    const settings: BoneLayoutSettings = {
        version: 1,
        bindings: [
            {
                spine: 'root',
                bone: 'header',
                fit: 'contain',
                viewport: 'game',
                above: 'board',
                referenceBounds: { x: -100, y: 0, width: 200, height: 100 },
                referencePose: { x: -250, y: 80, scaleX: 1, scaleY: 1 },
                align: { x: 0.5, y: 0 },
            },
            {
                spine: 'root',
                bone: 'board',
                fit: 'width',
                viewport: 'game',
                referenceBounds: { x: -100, y: -120, width: 200, height: 240 },
                referencePose: { x: -119, y: -150, scaleX: 1, scaleY: 1 },
                align: { x: 0.5, y: 0 },
            },
            { spine: 'root', bone: 'logo', follow: { sources: ['header'], scale: true } },
            { spine: 'root', bone: 'button', follow: { sources: ['board'], scale: true } },
        ],
    };
    layout.configure(settings);
    const pose = (name: string) => engine.spine.bonePose(spine.skeleton.findBone(name)!);
    const resize = (height: number) => {
        layout.setViewport('game', { x: 0, y: 0, width: 600, height });
        engine.spine.update(spine, 0);
    };
    return { data, spine, layout, settings, pose, resize };
}

it('keeps board/buttons at full width and fits header/logo in the remainder without drift or setup edits', () => {
    const { data, pose, resize } = composition();
    const original = JSON.stringify(data.bones);
    for (let cycle = 0; cycle < 30; cycle++) {
        resize(1000);
        expect(pose('board').scaleX * 200).toBeCloseTo(600);
        expect(pose('button').scaleX).toBeCloseTo(3);
        expect(pose('button').y).toBeCloseTo(60);
        expect(pose('header').y).toBeCloseTo(720);
        expect(pose('header').scaleY).toBeCloseTo(2.8);
        expect(pose('logo').scaleX).toBeCloseTo(2.8);
        expect(pose('logo').x).toBeCloseTo(384);
        resize(800);
        expect(pose('board').scaleX * 200).toBeCloseTo(600);
        expect(pose('header').scaleY).toBeCloseTo(0.8);
        resize(600);
        expect(pose('header').scaleY).toBe(0);
        expect(pose('logo').scaleY).toBe(0);
    }
    expect(JSON.stringify(data.bones)).toBe(original);
});

it('retains authored animation relative to the fixed reference rather than cancelling scale pulses', () => {
    const { spine, pose, resize } = composition();
    resize(1000);
    spine.state.setAnimation(0, 'pulse', false);
    engine.spine.update(spine, 1);
    expect(pose('header').scaleX).toBeCloseTo(5.6);
    expect(pose('header').x).toBeCloseTo(310);
    expect(pose('logo').scaleX).toBeCloseTo(2.8);
});

it('rejects cyclic or missing area dependencies before replacing working bindings', () => {
    const { layout, settings, pose, resize } = composition();
    const cyclic = structuredClone(settings);
    cyclic.bindings[1].above = 'header';
    expect(() => layout.configure(cyclic)).toThrow('Cyclic');
    const missing = structuredClone(settings);
    missing.bindings[0].above = 'missing';
    expect(() => layout.configure(missing)).toThrow('fitted sibling');
    resize(1000);
    expect(pose('header').scaleY).toBeCloseTo(2.8);
});

it('pins a custom bottom point and gives the logo its own left-centered, shrink-only region', () => {
    const { layout, settings, pose, resize, data } = composition();
    const original = JSON.stringify(data.bones);
    settings.bindings[0].referenceBounds = { x: -100, y: 50, width: 200, height: 100 };
    settings.bindings[0].pivot = { x: 0, y: 50 };
    settings.bindings[2] = {
        spine: 'root',
        bone: 'logo',
        fit: 'contain',
        above: 'board',
        viewport: 'game',
        referenceBounds: { x: -20, y: -10, width: 40, height: 20 },
        referencePose: { x: -220, y: 100, scaleX: 1, scaleY: 1 },
        region: { x: 0, y: 0, width: 0.2, height: 1 },
        align: { x: 0, y: 0.5 },
        maxScale: { bone: 'board' },
    };
    layout.configure(settings);
    for (let cycle = 0; cycle < 30; cycle++) {
        for (const height of [1000, 800, 750, 720, 1000]) {
            resize(height);
            expect(pose('header').y + 50 * pose('header').scaleY).toBeCloseTo(720);
            expect(pose('logo').x - 20 * pose('logo').scaleX).toBeCloseTo(0);
            expect(pose('logo').y).toBeCloseTo((height + 720) / 2);
            expect(pose('logo').scaleY).toBeCloseTo(Math.min(3, (height - 720) / 20));
        }
    }
    settings.bindings[0].referenceBounds = { x: -100, y: 50, width: 200, height: 400 };
    layout.configure(settings);
    resize(1000);
    expect(pose('header').scaleY).toBeCloseTo(0.7);
    expect(pose('logo').scaleY).toBeCloseTo(3);
    expect(JSON.stringify(data.bones)).toBe(original);
});

it('validates independent regions and scale-cap dependencies before replacing bindings', () => {
    const { layout, settings, resize, pose } = composition();
    const invalid = structuredClone(settings);
    invalid.bindings[0].region = { x: 0.8, y: 0, width: 0.3, height: 1 };
    expect(() => layout.configure(invalid)).toThrow('region');
    const cyclic = structuredClone(settings);
    cyclic.bindings[1].maxScale = { bone: 'header' };
    expect(() => layout.configure(cyclic)).toThrow('Cyclic');
    resize(1000);
    expect(pose('header').scaleY).toBeCloseTo(2.8);
});

it('supports size ceilings and authored overlap scaled with the board while keeping the pivot stable', () => {
    const { layout, settings, pose, resize } = composition();
    settings.bindings[0].maxWidth = '50%';
    settings.bindings[0].maxHeight = '50%';
    settings.bindings[0].offset = { x: 0, y: -10, scaleWith: 'board' };
    layout.configure(settings);
    for (let cycle = 0; cycle < 30; cycle++) {
        resize(1000);
        expect(pose('header').scaleY).toBeCloseTo(1.4);
        expect(pose('header').y).toBeCloseTo(690);
        resize(800);
        expect(pose('header').scaleY).toBeCloseTo(0.4);
        expect(pose('header').y).toBeCloseTo(690);
    }
});

it('combines standalone maxWidth/maxHeight limits and exposes validation without changing the pose', () => {
    const { layout, pose, resize } = composition();
    const settings: BoneLayoutSettings = {
        version: 1,
        bindings: [
            {
                spine: 'root',
                bone: 'header',
                referenceWidth: 200,
                referenceHeight: 100,
                maxWidth: 100,
                maxHeight: 25,
            },
        ],
    };
    layout.validateSettings(settings);
    resize(1000);
    expect(pose('header').scaleY).toBeCloseTo(2.8);
    layout.configure(settings);
    resize(1000);
    expect(pose('header').scaleX).toBeCloseTo(0.25);
    expect(pose('header').scaleY).toBeCloseTo(0.25);
});

it('disables adaptation without losing settings and restores it without accumulating scale', () => {
    const { layout, settings, resize, pose } = composition();
    const enabled = structuredClone(settings);
    resize(800);
    const fitted = { ...pose('header') };
    for (let i = 0; i < 10; i++) {
        settings.bindings[0].enabled = false;
        layout.configure(settings);
        resize(800);
        expect(pose('header').x).toBe(-250);
        expect(pose('header').y).toBe(80);
        expect(pose('header').scaleX).toBe(1);
        layout.configure(enabled);
        resize(800);
        expect(pose('header').x).toBeCloseTo(fitted.x);
        expect(pose('header').scaleX).toBeCloseTo(fitted.scaleX);
    }
    expect(() =>
        layout.validateSettings({
            version: 1,
            bindings: [
                { ...enabled.bindings[0], enabled: 'yes' as unknown as boolean },
                ...enabled.bindings.slice(1),
            ],
        }),
    ).toThrow(/enabled/);
});

it('shrinks the block above to its minimum first, then makes the block beneath yield', () => {
    const { layout, settings, pose, resize, data } = composition();
    const original = JSON.stringify(data.bones);
    settings.bindings[0].maxScale = { bone: 'board' };
    settings.bindings[0].shrink = { min: 0.5 };
    layout.configure(settings);
    for (let cycle = 0; cycle < 30; cycle++) {
        resize(1000);
        expect(pose('board').scaleX).toBeCloseTo(3);
        expect(pose('header').scaleY).toBeCloseTo(2.8);
        resize(800);
        expect(pose('board').scaleX).toBeCloseTo(800 / 290);
        expect(pose('button').scaleX).toBeCloseTo(800 / 290);
        expect(pose('header').scaleY).toBeCloseTo(400 / 290);
        expect(pose('header').y + 100 * pose('header').scaleY).toBeCloseTo(800);
        resize(600);
        expect(pose('board').scaleX).toBeCloseTo(600 / 290);
        expect(pose('header').scaleY).toBeCloseTo(300 / 290);
    }
    expect(JSON.stringify(data.bones)).toBe(original);
});

it('keeps the yielding block centered and stops it at its own minimum', () => {
    const { layout, settings, pose, resize } = composition();
    settings.bindings[0].maxScale = { bone: 'board' };
    settings.bindings[0].shrink = { min: 0.5 };
    settings.bindings[1].shrink = { min: 0.8 };
    layout.configure(settings);
    resize(800);
    expect(pose('board').scaleX).toBeCloseTo(800 / 290);
    expect(pose('board').x).toBeCloseTo(300);
    resize(600);
    expect(pose('board').scaleX).toBeCloseTo(2.4);
    expect(pose('board').x).toBeCloseTo(300);
    expect(pose('header').scaleY).toBeCloseTo(0.24);
    resize(1000);
    expect(pose('board').scaleX).toBeCloseTo(3);
    expect(pose('header').scaleY).toBeCloseTo(2.8);
});

it('shrinks a chain top-down, each block yielding only after the one above reaches its minimum', () => {
    const { layout, settings, pose, resize } = composition();
    settings.bindings[0].maxScale = { bone: 'board' };
    settings.bindings[0].shrink = { min: 0.5 };
    settings.bindings[2] = {
        spine: 'root',
        bone: 'logo',
        fit: 'contain',
        above: 'header',
        viewport: 'game',
        referenceBounds: { x: -20, y: 0, width: 40, height: 20 },
        referencePose: { x: -220, y: 100, scaleX: 1, scaleY: 1 },
        align: { x: 0.5, y: 0 },
        maxScale: { bone: 'header' },
        shrink: { min: 1 },
    };
    layout.configure(settings);
    resize(1200);
    expect(pose('board').scaleX).toBeCloseTo(3);
    expect(pose('header').scaleY).toBeCloseTo(3);
    expect(pose('logo').scaleY).toBeCloseTo(3);
    resize(1000);
    expect(pose('board').scaleX).toBeCloseTo(3);
    expect(pose('header').scaleY).toBeCloseTo(280 / 120);
    expect(pose('logo').scaleY).toBeCloseTo(280 / 120);
    resize(800);
    expect(pose('board').scaleX).toBeCloseTo(800 / 300);
    expect(pose('header').scaleY).toBeCloseTo(400 / 300);
    expect(pose('logo').scaleY).toBeCloseTo(400 / 300);
    expect(pose('logo').y + 20 * pose('logo').scaleY).toBeCloseTo(800);
});

it('validates shrink before replacing bindings', () => {
    const { layout, settings, pose, resize } = composition();
    const range = structuredClone(settings);
    range.bindings[0].maxScale = { bone: 'board' };
    range.bindings[0].shrink = { min: 1.5 };
    expect(() => layout.configure(range)).toThrow('shrink.min');
    const uncapped = structuredClone(settings);
    uncapped.bindings[0].shrink = { min: 0.5 };
    expect(() => layout.configure(uncapped)).toThrow('maxScale');
    const unrelated = structuredClone(settings);
    unrelated.bindings[0].maxScale = { bone: 'header' };
    unrelated.bindings[0].shrink = { min: 0.5 };
    expect(() => layout.configure(unrelated)).toThrow();
    const cover = structuredClone(settings);
    cover.bindings[1] = {
        ...cover.bindings[1],
        fit: 'cover',
        align: undefined,
        shrink: { min: 0.5 },
    };
    expect(() => layout.configure(cover)).toThrow();
    resize(1000);
    expect(pose('header').scaleY).toBeCloseTo(2.8);
});

it('keeps a spanAbove region on the yielding block rather than the whole viewport', () => {
    const { layout, settings, pose, resize } = composition();
    settings.bindings[0].maxScale = { bone: 'board' };
    settings.bindings[0].shrink = { min: 0.5 };
    settings.bindings[2] = {
        spine: 'root',
        bone: 'logo',
        fit: 'contain',
        above: 'board',
        spanAbove: true,
        viewport: 'game',
        referenceBounds: { x: -20, y: -10, width: 40, height: 20 },
        referencePose: { x: -220, y: 100, scaleX: 1, scaleY: 1 },
        region: { x: 0, y: 0, width: 0.2, height: 1 },
        align: { x: 0, y: 0.5 },
        maxScale: { bone: 'board' },
    };
    layout.configure(settings);
    for (const height of [1000, 800, 600, 1000]) {
        resize(height);
        const board = pose('board').scaleX;
        expect(pose('logo').x - 20 * pose('logo').scaleX).toBeCloseTo(300 - 100 * board);
    }
    const invalid = structuredClone(settings);
    delete invalid.bindings[2].above;
    expect(() => layout.configure(invalid)).toThrow('spanAbove');
});

it('replaces bindings per orientation, named by the game or read from the game viewport', () => {
    const { spine, data, settings, pose } = composition();
    const layout = new BoneLayoutController(engine, new Map([['root', spine]]));
    const document: BoneLayoutSettings = {
        ...structuredClone(settings),
        orientations: { portrait: [{ spine: 'root', bone: 'button', enabled: false }] },
    };
    layout.configure(document);
    const frame = (width: number, height: number) => {
        layout.setViewport('game', { x: 0, y: 0, width, height });
        engine.spine.update(spine, 0);
    };
    frame(600, 1200);
    // the viewport is taller than wide: the portrait override (button left alone) applies
    expect(pose('button').scaleX).toBeCloseTo(1);
    frame(600, 500);
    expect(pose('button').scaleX).toBeCloseTo(3);

    // the game's own decision wins over the viewport's shape, and turning back restores it
    layout.setOrientation('portrait');
    frame(600, 500);
    expect(pose('button').scaleX).toBeCloseTo(1);
    layout.setOrientation('landscape');
    frame(600, 1200);
    expect(pose('button').scaleX).toBeCloseTo(3);
    expect(data).toBeDefined();
});

it('keeps rules for unregistered spines pending and binds them once the spine exists', () => {
    const { spine, data, settings } = composition();
    const spines = new Map([['root', spine]]);
    const layout = new BoneLayoutController(engine, spines);
    const late = engine.spine.create(data);
    late.autoUpdate = false;
    const document: BoneLayoutSettings = structuredClone(settings);
    // a board of the late spine, and a button placed by it: both wait for that spine
    document.bindings.push(
        { ...structuredClone(settings.bindings[1]), spine: 'late' },
        { spine: 'late', bone: 'button', follow: { sources: ['board'], scale: true } },
    );
    expect(() => layout.configure(document)).not.toThrow();
    expect(layout.pending.sort()).toEqual(['late/board', 'late/button']);
    expect(layout.getScale('root', 'board')).toBeDefined();
    expect(layout.getScale('late', 'board')).toBeUndefined();

    spines.set('late', late);
    layout.refresh();
    expect(layout.pending).toEqual([]);
    layout.setViewport('game', { x: 0, y: 0, width: 600, height: 1200 });
    engine.spine.update(late, 0);
    const button = engine.spine.bonePose(late.skeleton.findBone('button')!);
    expect(layout.getScale('late', 'board')).toBeCloseTo(3);
    expect(button.scaleX).toBeCloseTo(3);
});

it('binds new rules without disturbing the standing ones', () => {
    const { spine, data, settings } = composition();
    const spines = new Map([['root', spine]]);
    const layout = new BoneLayoutController(engine, spines);
    const document: BoneLayoutSettings = structuredClone(settings);
    document.bindings.push({
        spine: 'late',
        bone: 'logo',
        referenceHeight: 100,
        maxHeight: 50,
    });
    layout.configure(document);
    const standing = (
        layout as unknown as { bindings: Map<string, { bones: Map<string, unknown> }> }
    ).bindings
        .get('root')!
        .bones.get('board');
    spines.set('late', engine.spine.create(data));
    layout.refresh();
    const after = (
        layout as unknown as { bindings: Map<string, { bones: Map<string, unknown> }> }
    ).bindings
        .get('root')!
        .bones.get('board');
    expect(after).toBe(standing);
    expect(layout.pending).toEqual([]);
});

it('drops a clamp meant for the other orientation before waiting for its bounds', () => {
    const { spine, settings } = composition();
    const layout = new BoneLayoutController(engine, new Map([['root', spine]]));
    const document: BoneLayoutSettings = structuredClone(settings);
    document.bindings[2].follow!.clamp = {
        viewport: 'game',
        marginLeft: 0,
        referenceBounds: { spine: 'late' },
        orientation: 'portrait',
    };
    layout.setOrientation('landscape');
    layout.configure(document);
    expect(layout.pending).toEqual([]);
    layout.setOrientation('portrait');
    expect(layout.pending).toEqual(['root/logo']);
    expect(layout.getScale('root', 'logo')).toBeUndefined();
});

it('rejects malformed orientation overrides before replacing working bindings', () => {
    const { layout, settings } = composition();
    const stray: BoneLayoutSettings = {
        ...structuredClone(settings),
        orientations: { portrait: [{ spine: 'root', bone: 'root', enabled: false }] },
    };
    expect(() => layout.configure(stray)).toThrow('override has no binding');
    const unknown = { ...structuredClone(settings), orientations: { upright: [] } };
    expect(() => layout.configure(unknown as unknown as BoneLayoutSettings)).toThrow(
        'Unknown bone layout orientation',
    );
    const twice: BoneLayoutSettings = {
        ...structuredClone(settings),
        orientations: {
            portrait: [
                { spine: 'root', bone: 'logo', enabled: false },
                { spine: 'root', bone: 'logo', enabled: true },
            ],
        },
    };
    expect(() => layout.configure(twice)).toThrow('Duplicate');
    expect(() => layout.setOrientation('upright' as never)).toThrow('orientation');
    expect(layout.getScale('root', 'board')).toBeDefined();
});

it('keeps a removed configured rule off until the document is configured again', () => {
    const { layout, settings } = composition();
    layout.remove('root', 'button');
    layout.refresh();
    layout.setViewport('game', { x: 0, y: 0, width: 600, height: 900 });
    expect(layout.getScale('root', 'button')).toBeUndefined();
    layout.configure(settings);
    expect(layout.getScale('root', 'button')).toBeDefined();
});

it('measures only the rules it binds on refresh, keeping standing bounds', () => {
    const { spine, data, settings } = composition();
    const spines = new Map([['root', spine]]);
    const layout = new BoneLayoutController(engine, spines);
    const document: BoneLayoutSettings = structuredClone(settings);
    document.bindings.push({ ...structuredClone(settings.bindings[1]), spine: 'late' });
    layout.configure(document);
    const measure = vi.spyOn(layout as unknown as { measure: () => unknown }, 'measure');
    spines.set('late', engine.spine.create(data));
    layout.refresh();
    // the late board alone: checked before binding, then checked and measured by set()
    expect(measure).toHaveBeenCalledTimes(3);
    measure.mockClear();
    layout.refresh();
    expect(measure).not.toHaveBeenCalled();
});

it('retries a failed orientation turn instead of keeping the old bindings', () => {
    const { spine, settings } = composition();
    const layout = new BoneLayoutController(engine, new Map([['root', spine]]));
    const document: BoneLayoutSettings = {
        ...structuredClone(settings),
        orientations: {
            portrait: [
                {
                    ...structuredClone(settings.bindings[1]),
                    referenceBounds: { spine: 'root', slot: 'missing' },
                },
            ],
        },
    };
    layout.setOrientation('landscape');
    layout.configure(document);
    expect(() => layout.setOrientation('portrait')).toThrow();
    expect(() => layout.refresh()).toThrow();
});

it('rejects malformed rules and options in every orientation up front', () => {
    const { layout, settings } = composition();
    const nameless = structuredClone(settings) as unknown as { bindings: object[] };
    nameless.bindings.push({ bone: 'root' });
    expect(() => layout.configure(nameless as BoneLayoutSettings)).toThrow('requires a spine');
    const inactive: BoneLayoutSettings = {
        ...structuredClone(settings),
        orientations: { landscape: [{ spine: 'root', bone: 'logo', colour: 'red' } as never] },
    };
    layout.setOrientation('portrait');
    expect(() => layout.configure(inactive)).toThrow('Unknown bone layout option "colour"');
    const waiting: BoneLayoutSettings = structuredClone(settings);
    waiting.bindings.push({
        spine: 'root',
        bone: 'nope',
        fit: 'width',
        viewport: 'game',
        referenceBounds: { spine: 'late' },
        referencePose: { x: 0, y: 0, scaleX: 1, scaleY: 1 },
    });
    expect(() => layout.configure(waiting)).toThrow('no bone "nope"');
    const invalidValue: BoneLayoutSettings = {
        ...structuredClone(settings),
        orientations: { landscape: [{ spine: 'root', bone: 'logo', enabled: 'yes' } as never] },
    };
    expect(() => layout.configure(invalidValue)).toThrow('enabled must be boolean');
    expect(layout.getScale('root', 'board')).toBeDefined();
});

it('checks the bone of a waiting rule once its own spine registers', () => {
    const { spine, data, settings } = composition();
    const spines = new Map([['root', spine]]);
    const layout = new BoneLayoutController(engine, spines);
    const document: BoneLayoutSettings = structuredClone(settings);
    document.bindings.push({
        spine: 'late',
        bone: 'nope',
        fit: 'width',
        viewport: 'game',
        referenceBounds: { spine: 'later' },
        referencePose: { x: 0, y: 0, scaleX: 1, scaleY: 1 },
    });
    layout.configure(document);
    spines.set('late', engine.spine.create(data));
    expect(() => layout.refresh()).toThrow('no bone "nope"');
});
