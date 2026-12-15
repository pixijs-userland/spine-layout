// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { BoneLayoutController } from '../../../src/core/controllers/BoneLayout.controller.js';
import type { BoneLayoutSettings } from '../../../src/core/config/boneLayout.js';
import { createPixi4Engine, type Pixi4Engine } from '../../../src/engines/pixi4/index.js';
import { canvasTexture, loadPixi4 } from './loadPixi4.js';

let engine: Pixi4Engine;
beforeAll(() => {
    engine = createPixi4Engine(loadPixi4());
});

function scene(rotation = 0, scaleX = 1, shearY = 0) {
    const source = {
        skeleton: { spine: '3.8.99' },
        bones: [
            { name: 'root' },
            { name: 'background', parent: 'root', x: -119, y: -150, rotation, scaleX, shearY },
            { name: 'other', parent: 'root' },
            { name: 'counter', parent: 'root', x: -250, y: 80 },
            { name: 'meter', parent: 'root', x: -220, y: 100 },
            { name: 'popup', parent: 'root' },
        ],
        slots: [
            { name: 'background', bone: 'background', attachment: 'point' },
            { name: 'other', bone: 'other' },
        ],
        skins: [
            {
                name: 'default',
                attachments: {
                    background: { point: { type: 'point' } },
                    other: { point: { type: 'point' } },
                },
            },
        ],
        animations: {
            move: { bones: { background: { translate: [{ x: 0 }, { time: 1, x: 90 }] } } },
        },
    };
    const data = engine.spine.readSkeleton(source, '', {});
    const spine = engine.spine.create(data);
    spine.autoUpdate = false;
    const layout = new BoneLayoutController(engine, new Map([['root', spine]]));
    const pose = (name: string) => engine.spine.bonePose(spine.skeleton.findBone(name)!);
    return { spine, data, layout, pose };
}
const bounds = { x: -400, y: -300, width: 800, height: 600 };
const screen = { x: -750, y: -350, width: 1400, height: 800 };
const background = {
    spine: 'root',
    bone: 'background',
    fit: 'cover' as const,
    viewport: 'screen',
    referenceBounds: bounds,
    when: { slot: 'background' },
};

function assertCoverage(
    spine: ReturnType<typeof scene>['spine'],
    name: string,
    area = screen,
    reference = bounds,
) {
    const rootPose = engine.spine.bonePose(spine.skeleton.findBone('root')!);
    const bone = spine.skeleton.findBone(name) as unknown as {
        worldToLocal(point: { x: number; y: number }): { x: number; y: number };
    };
    for (let corner = 0; corner < 4; corner++) {
        const point = rootPose.localToSkeleton({
            x: area.x + (corner & 1 ? area.width : 0),
            y: area.y + (corner & 2 ? area.height : 0),
        });
        bone.worldToLocal(point);
        expect(point.x).toBeGreaterThanOrEqual(reference.x - 1e-4);
        expect(point.x).toBeLessThanOrEqual(reference.x + reference.width + 1e-4);
        expect(point.y).toBeGreaterThanOrEqual(reference.y - 1e-4);
        expect(point.y).toBeLessThanOrEqual(reference.y + reference.height + 1e-4);
    }
}

describe('declarative background layout', () => {
    it('matches off-center legacy cover and does not change setup data or accumulate scale', () => {
        const { spine, data, layout, pose } = scene();
        const setup = JSON.stringify(data.bones);
        layout.configure({ version: 1, bindings: [background] });
        layout.setViewport('screen', screen);
        const expected = Math.max(
            1,
            (-119 - screen.x) / 400,
            (screen.x + screen.width + 119) / 400,
            (-150 - screen.y) / 300,
            (screen.y + screen.height + 150) / 300,
        );
        for (let frame = 0; frame < 100; frame++) {
            engine.spine.update(spine, 0);
            expect(pose('background').scaleX).toBeCloseTo(expected);
            expect(pose('background').scaleY).toBeCloseTo(expected);
            assertCoverage(spine, 'background');
        }
        expect(JSON.stringify(data.bones)).toBe(setup);
        layout.clear();
        engine.spine.update(spine, 0);
        expect(pose('background').scaleX).toBe(1);
    });

    it.each([
        [35, 1, 0],
        [0, -1, 0],
        [20, 1, 17],
    ])('covers corners with rotation=%s, scaleX=%s, shearY=%s', (rotation, scaleX, shearY) => {
        const { spine, layout } = scene(rotation, scaleX, shearY);
        layout.configure({ version: 1, bindings: [background] });
        layout.setViewport('screen', screen);
        engine.spine.update(spine, 0);
        assertCoverage(spine, 'background');
    });

    it('follows animated origin movement in the same frame and keeps all viewport corners covered', () => {
        const { spine, layout } = scene();
        layout.configure({ version: 1, bindings: [background] });
        layout.setViewport('screen', screen);
        spine.state.setAnimation(0, 'move', false);
        for (let frame = 0; frame < 60; frame++) {
            engine.spine.update(spine, 1 / 60);
            assertCoverage(spine, 'background');
        }
    });

    it('keeps sibling followers at the scaled background positions, with shared left-edge correction', () => {
        const { spine, data, layout, pose } = scene();
        const setup = JSON.stringify(data.bones);
        const clamp = {
            viewport: 'screen',
            marginLeft: 12,
            referenceBounds: { x: -30, y: -10, width: 60, height: 20 },
            group: 'counters',
        };
        layout.configure({
            version: 1,
            bindings: [
                { spine: 'root', bone: 'counter', follow: { sources: ['background'], clamp } },
                background,
                { spine: 'root', bone: 'meter', follow: { sources: ['background'], clamp } },
            ],
        });
        layout.setViewport('screen', { x: -200, y: -350, width: 1400, height: 800 });
        layout.setViewport('game', { x: 0, y: 0, width: 1200, height: 700 });
        for (let frame = 0; frame < 100; frame++) {
            engine.spine.update(spine, 0);
            const factor = layout.getScale('root', 'background')!;
            const originalCounter = -119 + (-250 + 119) * factor;
            const originalMeter = -119 + (-220 + 119) * factor;
            const shift = Math.max(
                0,
                -200 + 12 + 30 - originalCounter,
                -200 + 12 + 30 - originalMeter,
            );
            expect(pose('counter').x).toBeCloseTo(originalCounter + shift);
            expect(pose('meter').x).toBeCloseTo(originalMeter + shift);
            expect(pose('counter').y).toBeCloseTo(-150 + (80 + 150) * factor);
            expect(pose('counter').scaleX).toBe(1);
        }
        expect(JSON.stringify(data.bones)).toBe(setup);
    });

    it('switches active background sources using the current attachment and alpha', () => {
        const { spine, layout, pose } = scene();
        layout.configure({
            version: 1,
            bindings: [
                background,
                { ...background, bone: 'other', when: { slot: 'other' } },
                { spine: 'root', bone: 'counter', follow: { sources: ['background', 'other'] } },
            ],
        });
        layout.setViewport('screen', screen);
        engine.spine.update(spine, 0);
        const first = pose('counter').x;
        const slot = spine.skeleton.findSlot('background') as unknown as { color: { a: number } };
        slot.color.a = 0;
        const other = spine.skeleton.findSlot('other') as unknown as {
            setAttachment(value: unknown): void;
        };
        const attachment = spine.skeleton.data.defaultSkin!.attachments![1]!.point;
        other.setAttachment(attachment);
        engine.spine.update(spine, 0);
        expect(pose('counter').x).not.toBeCloseTo(first);
    });

    it('anchors popup setup origin to game viewport while screen and game remain independent', () => {
        const { spine, layout, pose } = scene();
        layout.configure({
            version: 1,
            bindings: [
                background,
                { spine: 'root', bone: 'popup', viewport: 'game', anchor: { x: 0.5, y: 0.5 } },
            ],
        });
        layout.setViewport('screen', screen);
        for (const rect of [
            { x: -300, y: -400, width: 600, height: 800 },
            { x: 30, y: 70, width: 400, height: 200 },
        ]) {
            layout.setViewport('game', rect);
            engine.spine.update(spine, 0);
            expect(pose('popup').x).toBe(rect.x + rect.width / 2);
            expect(pose('popup').y).toBe(rect.y + rect.height / 2);
            assertCoverage(spine, 'background');
        }
        layout.clear();
        engine.spine.update(spine, 0);
        expect(pose('popup').x).toBe(0);
        expect(pose('popup').y).toBe(0);
    });

    it('measures a referenced Spine view once, rather than scanning bounds on every frame', () => {
        const PIXI = loadPixi4();
        const data = engine.spine.readSkeleton(
            {
                skeleton: { spine: '3.8.99' },
                bones: [{ name: 'root' }],
                slots: [],
                skins: [],
                animations: {},
            },
            '',
            {},
        );
        const view = engine.spine.create(data);
        view.addChild(new PIXI.Sprite(canvasTexture(PIXI, 200, 100)));
        const target = scene();
        const layout = new BoneLayoutController(
            engine,
            new Map([
                ['root', target.spine],
                ['art', view],
            ]),
        );
        let reads = 0;
        const original = view.getLocalBounds.bind(view);
        view.getLocalBounds = (...args) => {
            reads++;
            return original(...args);
        };
        layout.set('root', 'background', {
            fit: 'cover',
            viewport: 'screen',
            referenceBounds: { spine: 'art' },
        });
        layout.setViewport('screen', { x: -100, y: -250, width: 100, height: 50 });
        const initial = reads;
        for (let frame = 0; frame < 100; frame++) engine.spine.update(target.spine, 0);
        expect(reads).toBe(initial);
    });

    it('shifts one-sided portrait art only when explicitly permitted, without scale or position drift', () => {
        const { spine, layout, pose, data } = scene();
        pose('background').x = 0;
        pose('background').y = -369;
        const reference = { x: -500, y: 79, width: 1000, height: 1002 };
        const area = { x: -690, y: -1196, width: 1380, height: 2070 };
        layout.configure({
            version: 1,
            bindings: [{ ...background, referenceBounds: reference, coverFallback: 'shift' }],
        });
        layout.setViewport('screen', area);
        const setup = JSON.stringify(data.bones);
        for (let frame = 0; frame < 100; frame++) {
            engine.spine.update(spine, 0);
            assertCoverage(spine, 'background', area, reference);
            expect(pose('background').scaleX).toBeCloseTo(2070 / 1002);
        }
        expect(JSON.stringify(data.bones)).toBe(setup);
        layout.clear();
        engine.spine.update(spine, 0);
        expect(pose('background').x).toBe(0);
        expect(pose('background').y).toBe(-369);
        expect(pose('background').scaleX).toBe(1);
    });

    it('selects the most visible source during a crossfade and resolves equal alpha by declared order', () => {
        const { spine, layout, pose } = scene();
        const other = spine.skeleton.findSlot('other') as unknown as {
            setAttachment(value: unknown): void;
            color: { a: number };
        };
        other.setAttachment(spine.skeleton.data.defaultSkin!.attachments![1]!.point);
        const first = spine.skeleton.findSlot('background') as unknown as { color: { a: number } };
        layout.configure({
            version: 1,
            bindings: [
                background,
                { ...background, bone: 'other', when: { slot: 'other' } },
                {
                    spine: 'root',
                    bone: 'counter',
                    follow: { sources: ['background', 'other'], selection: 'mostVisible' },
                },
            ],
        });
        layout.setViewport('screen', screen);
        for (const [firstAlpha, otherAlpha] of [
            [0.8, 0.2],
            [0.2, 0.8],
            [0.5, 0.5],
        ]) {
            first.color.a = firstAlpha;
            other.color.a = otherAlpha;
            engine.spine.update(spine, 0);
            const sourceName = firstAlpha >= otherAlpha ? 'background' : 'other';
            const sourceX = sourceName === 'background' ? -119 : 0;
            expect(pose('counter').x).toBeCloseTo(
                sourceX + (-250 - sourceX) * layout.getScale('root', sourceName)!,
            );
        }
    });

    it('rejects invalid replacement settings without removing the last valid rules', () => {
        const { spine, layout } = scene();
        layout.configure({ version: 1, bindings: [background] });
        layout.setViewport('screen', screen);
        expect(() =>
            layout.configure({ version: 2, bindings: [] } as unknown as BoneLayoutSettings),
        ).toThrow('version');
        expect(() => layout.configure({ version: 1, bindings: [background, background] })).toThrow(
            'Duplicate',
        );
        expect(() =>
            layout.configure({ version: 1, bindings: [{ ...background, bone: 'missing' }] }),
        ).toThrow('no bone');
        engine.spine.update(spine, 0);
        assertCoverage(spine, 'background');
    });
});
