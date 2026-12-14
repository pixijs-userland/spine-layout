// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { BoneLayoutController } from '../../../src/core/controllers/BoneLayout.controller.js';
import { SpineLayoutCore } from '../../../src/core/SpineLayout.js';
import { createPixi4Engine, type Pixi4Engine } from '../../../src/engines/pixi4/index.js';
import { loadPixi4 } from './loadPixi4.js';

let engine: Pixi4Engine;
beforeAll(() => {
    engine = createPixi4Engine(loadPixi4());
});

function chestPair() {
    const source = {
        skeleton: { spine: '3.8.99' },
        bones: [
            { name: 'root' },
            {
                name: 'spine_chest',
                parent: 'root',
                x: 10,
                y: 216,
                scaleX: 1.22,
                scaleY: 1.22,
            },
            { name: 'TR', parent: 'spine_chest', x: 20, y: 100 },
        ],
        slots: [],
        skins: [],
        events: { land: {} },
        animations: {
            portrait: { bones: { spine_chest: { scale: [{ x: 1, y: 1 }] } } },
            landscape: { bones: { spine_chest: { scale: [{ x: 0.7, y: 0.7 }] } } },
            pulse: {
                bones: {
                    spine_chest: {
                        scale: [
                            { x: 1, y: 1 },
                            { time: 0.5, x: 1.2, y: 1.2 },
                            { time: 1, x: 1, y: 1 },
                        ],
                        rotate: [{ angle: 0 }, { time: 1, angle: 20 }],
                        translate: [{ y: 0 }, { time: 1, y: 50 }],
                    },
                },
                events: [{ time: 0.5, name: 'land' }],
            },
        },
    };
    const data = engine.spine.readSkeleton(source, '', {});
    const spine = engine.spine.create(data);
    const control = engine.spine.create(data);
    spine.autoUpdate = control.autoUpdate = false;
    const layout = new BoneLayoutController(engine, new Map([['root', spine]]));
    const bone = spine.skeleton.findBone('spine_chest')!;
    return {
        spine,
        control,
        layout,
        bone,
        pose: engine.spine.bonePose(bone),
        data,
    };
}

const options = { referenceHeight: 488, maxHeight: '50%' as const };

describe('bone layout on Pixi 4 / Spine 3.8', () => {
    it('does not accumulate scale over repeated resizes, including unkeyed bones and zero height', () => {
        const { spine, control, layout, pose, data } = chestPair();
        const setup = JSON.stringify(data.bones);
        layout.set('root', 'spine_chest', options);
        for (let cycle = 0; cycle < 100; cycle++) {
            for (const height of [488, 976, 0, 1952, 488]) {
                layout.resize(height);
                for (let frame = 0; frame < 5; frame++) {
                    engine.spine.update(spine, 0);
                    expect(pose.scaleX).toBeCloseTo(1.22 * Math.min(1, height / 976));
                    expect(pose.scaleY).toBeCloseTo(pose.scaleX);
                }
            }
        }
        expect(engine.spine.bonePose(control.skeleton.findBone('spine_chest')!).scaleX).toBe(1.22);
        expect(JSON.stringify(data.bones)).toBe(setup);
        layout.clear();
        engine.spine.update(spine, 0);
        expect(pose.scaleX).toBe(1.22);
    });

    it('preserves animation, mixing, rotation, translation, events and a descendant target', () => {
        const { spine, control, layout, pose } = chestPair();
        let events = 0;
        let controlEvents = 0;
        spine.state.addListener({
            event: () => {
                events++;
            },
        });
        control.state.addListener({
            event: () => {
                controlEvents++;
            },
        });
        spine.state.setAnimation(0, 'pulse', true);
        control.state.setAnimation(0, 'pulse', true);
        layout.set('root', 'spine_chest', options);
        layout.resize(488);
        const controlBone = control.skeleton.findBone('spine_chest')!;
        const controlPose = engine.spine.bonePose(controlBone);
        for (let frame = 0; frame < 120; frame++) {
            if (frame === 45) {
                spine.state.setAnimation(0, 'landscape', false);
                control.state.setAnimation(0, 'landscape', false);
            }
            engine.spine.update(spine, 1 / 60);
            engine.spine.update(control, 1 / 60);
            expect(pose.scaleX).toBeCloseTo(controlPose.scaleX * 0.5);
            expect(pose.scaleY).toBeCloseTo(controlPose.scaleY * 0.5);
            expect(pose.x).toBeCloseTo(controlPose.x);
            expect(pose.y).toBeCloseTo(controlPose.y);
            const target = engine.spine.bonePose(spine.skeleton.findBone('TR')!);
            const controlTarget = engine.spine.bonePose(control.skeleton.findBone('TR')!);
            expect(target.worldX - pose.worldX).toBeCloseTo(
                (controlTarget.worldX - controlPose.worldX) * 0.5,
            );
            expect(target.worldY - pose.worldY).toBeCloseTo(
                (controlTarget.worldY - controlPose.worldY) * 0.5,
            );
        }
        expect(events).toBeGreaterThan(0);
        expect(events).toBe(controlEvents);
    });

    it('preserves a mirrored/nonuniform animated pose and restores a zero layout factor', () => {
        const { spine, layout, pose } = chestPair();
        pose.scaleX = -2;
        pose.scaleY = 3;
        layout.set('root', 'spine_chest', { referenceHeight: 600, maxHeight: 300 });
        engine.spine.update(spine, 0);
        expect(pose.scaleX).toBe(-1);
        expect(pose.scaleY).toBe(1.5);
        layout.set('root', 'spine_chest', { referenceHeight: 600, maxHeight: 0 });
        engine.spine.update(spine, 0);
        expect(pose.scaleX).toBe(-0);
        expect(pose.scaleY).toBe(0);
        layout.remove('root', 'spine_chest');
        engine.spine.update(spine, 0);
        expect(pose.scaleX).toBe(-2);
        expect(pose.scaleY).toBe(3);
    });

    it('keeps orientation changes reversible over repeated portrait/landscape cycles', () => {
        const { spine, control, layout, pose } = chestPair();
        layout.set('root', 'spine_chest', options);
        for (let cycle = 0; cycle < 50; cycle++) {
            for (const [name, height] of [
                ['portrait', 488],
                ['landscape', 1952],
            ] as const) {
                layout.resize(height);
                spine.state.setAnimation(0, name, false);
                control.state.setAnimation(0, name, false);
                engine.spine.update(spine, 0.2);
                engine.spine.update(control, 0.2);
                const expected = engine.spine.bonePose(control.skeleton.findBone('spine_chest')!);
                expect(pose.scaleY).toBeCloseTo(expected.scaleY * Math.min(1, height / 976));
            }
        }
    });

    it('removes its hooks in either order with other pose hooks still attached', () => {
        const { spine, layout, pose } = chestPair();
        let calls = 0;
        const before = engine.spine.beforeAnimations(spine, () => {
            calls++;
        });
        layout.set('root', 'spine_chest', { referenceHeight: 400, maxHeight: 200 });
        const after = engine.spine.beforeWorldTransforms(spine, () => {
            calls++;
        });
        before();
        engine.spine.update(spine, 0);
        expect(calls).toBe(1);
        layout.clear();
        engine.spine.update(spine, 0);
        expect(calls).toBe(2);
        expect(pose.scaleX).toBe(1.22);
        after();
        engine.spine.update(spine, 0);
        expect(calls).toBe(2);
    });

    it('clears bindings and restores scales when the layout resets', () => {
        const { spine } = chestPair();
        const view = new SpineLayoutCore({ engine });
        view.spines.set('root', spine);
        view.boneLayout.set('root', 'spine_chest', {
            referenceHeight: 400,
            maxHeight: 200,
        });
        const pose = engine.spine.bonePose(spine.skeleton.findBone('spine_chest')!);
        engine.spine.update(spine, 0);
        view.reset();
        expect(pose.scaleX).toBe(1.22);
        expect(view.spines.size).toBe(0);
    });

    it('rejects invalid constraints and missing bindings before changing the skeleton', () => {
        const { layout } = chestPair();
        expect(() => layout.set('missing', 'root', options)).toThrow('no spine');
        expect(() => layout.set('root', 'missing', options)).toThrow('no bone');
        for (const referenceHeight of [0, -1, NaN, Infinity]) {
            expect(() => layout.set('root', 'spine_chest', { referenceHeight })).toThrow(
                'referenceHeight',
            );
        }
        for (const maxHeight of [-1, NaN, Infinity, 'bad%', '-5%']) {
            expect(() =>
                layout.set('root', 'spine_chest', {
                    referenceHeight: 400,
                    maxHeight: maxHeight as number,
                }),
            ).toThrow('maxHeight');
        }
    });
});
