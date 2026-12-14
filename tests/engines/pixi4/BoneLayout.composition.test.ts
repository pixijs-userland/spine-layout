// @vitest-environment happy-dom
import { beforeAll, expect, it } from 'vitest';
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
