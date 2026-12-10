import { describe, expect, it } from 'vitest';
import { collectSkeletonRegions, sequencePaths } from '../../src/raw/regions.js';

const skeleton = (attachments: Record<string, unknown>) => ({
    bones: [{ name: 'root' }],
    skins: [{ name: 'default', attachments: { slot: attachments } }],
});

describe('sequencePaths', () => {
    it("names a sequence's frames as Spine's Sequence.getPath does", () => {
        expect(sequencePaths('frame_', { count: 3, digits: 2 })).toEqual([
            'frame_01',
            'frame_02',
            'frame_03',
        ]);
        expect(sequencePaths('wave', { count: 2, start: 0 })).toEqual(['wave0', 'wave1']);
        expect(sequencePaths('f', { count: 2, start: 9, digits: 3 })).toEqual(['f009', 'f010']);
    });

    it('pads no further than the digits asked for', () => {
        expect(sequencePaths('f', { count: 1, start: 123, digits: 2 })).toEqual(['f123']);
    });

    it('is the path itself without a sequence', () => {
        expect(sequencePaths('torso')).toEqual(['torso']);
    });
});

describe('collectSkeletonRegions', () => {
    it("asks for every frame of Cloak and Dagger's hooded_dagger, and not the path they share", () => {
        const { names } = collectSkeletonRegions(
            skeleton({
                hooded_dagger: {
                    path: 'hooded_dagger/frame_',
                    width: 439,
                    height: 1018,
                    sequence: { count: 41, digits: 2 },
                },
            }),
        );

        expect(names.size).toBe(41);
        expect(names.has('hooded_dagger/frame_01')).toBe(true);
        expect(names.has('hooded_dagger/frame_41')).toBe(true);
        expect(names.has('hooded_dagger/frame_')).toBe(false);
        expect(names.has('hooded_dagger/frame_00')).toBe(false);
    });

    it('marks every frame of a mesh sequence a mesh', () => {
        const { names, meshNames } = collectSkeletonRegions(
            skeleton({
                flag: { type: 'mesh', path: 'flag/wave', sequence: { count: 2, start: 0 } },
                cape: { type: 'linkedmesh', parent: 'flag' },
                badge: {},
            }),
        );

        expect([...names].sort()).toEqual(['badge', 'cape', 'flag/wave0', 'flag/wave1']);
        expect([...meshNames].sort()).toEqual(['cape', 'flag/wave0', 'flag/wave1']);
    });
});
