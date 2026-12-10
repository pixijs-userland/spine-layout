import { describe, expect, it } from 'vitest';
import {
    findRawSpines,
    matchRegions,
    type RawFile,
    type RawSpineUnit,
} from '../../src/raw/index.js';
import { fixtureFiles, readJson } from './helpers.js';

const unitsOf = (files: RawFile[]) =>
    findRawSpines(files).map(({ name, skeleton, imageFolder, siblings }) => ({
        name,
        skeleton: skeleton.path,
        imageFolder,
        siblings,
    }));

async function reportOf(folder: string, name: string, options = {}) {
    const files = fixtureFiles(folder);
    const unit = findRawSpines(files).find((found) => found.name === name)!;
    const report = matchRegions(unit, await readJson(unit.skeleton), files, options);

    return {
        ...report,
        matches: report.matches.map(({ region, file, mesh }) => ({
            region,
            file: file.path,
            mesh,
        })),
    };
}

/** An in-memory file; only its path matters to matching. */
const file = (path: string, contents = '{}'): RawFile => ({
    path,
    size: contents.length,
    stamp: '',
    read: async () => new TextEncoder().encode(contents),
});

describe('findRawSpines', () => {
    it('finds the skeletons of a flat skin and the image folder they share', () => {
        expect(unitsOf(fixtureFiles('flat'))).toEqual([
            {
                name: 'bg',
                skeleton: 'spine/bg.json',
                imageFolder: 'spine/img',
                siblings: ['root', 'symbol'],
            },
            {
                name: 'root',
                skeleton: 'spine/root.json',
                imageFolder: 'spine/img',
                siblings: ['bg', 'symbol'],
            },
            {
                name: 'symbol',
                skeleton: 'spine/symbol.json',
                imageFolder: 'spine/img',
                siblings: ['bg', 'root'],
            },
        ]);
    });

    it('takes a folder named after the skeleton over a shared one', () => {
        const files = ['a/hero.json', 'a/hero/torso.png', 'a/img/x.png', 'a/other.json'].map((p) =>
            file(p),
        );

        expect(unitsOf(files)).toEqual([
            { name: 'hero', skeleton: 'a/hero.json', imageFolder: 'a/hero', siblings: [] },
            { name: 'other', skeleton: 'a/other.json', imageFolder: 'a/img', siblings: [] },
        ]);
    });

    it('skips a JSON with its atlas beside it, which is a packed export', () => {
        const files = ['hero.json', 'hero.atlas', 'hero.png', 'bg.json'].map((p) => file(p));

        expect(unitsOf(files)).toEqual([
            { name: 'bg', skeleton: 'bg.json', imageFolder: null, siblings: [] },
        ]);
    });

    it('filters nothing itself: a caller drops ignored folders before calling', () => {
        const files = fixtureFiles('ignored');
        const ignored = (path: string) =>
            path.split('/').some((part) => part.includes('{ignore}') || part.startsWith('.'));

        expect(unitsOf(files).map((unit) => unit.skeleton)).toEqual([
            '.editor{ignore}/.ai/skeletons/root.json',
            'spine/root.json',
        ]);
        expect(unitsOf(files.filter((f) => !ignored(f.path))).map((unit) => unit.skeleton)).toEqual(
            ['spine/root.json'],
        );
    });
});

describe('matchRegions', () => {
    it('drops leading folders until the rest is a region the skeleton names', async () => {
        const report = await reportOf('flat', 'symbol');

        expect(report.matches).toEqual([
            { region: 'H1', file: 'spine/img/symbol/H1.png', mesh: false },
            { region: 'blur/H1', file: 'spine/img/symbol/blur/H1.png', mesh: false },
        ]);
        expect(report.missing).toEqual([]);
        expect(report.unclaimed).toEqual([
            'spine/img/bg/bg.png',
            'spine/img/bg/cloth.png',
            'spine/img/unused.png',
        ]);
    });

    it('marks a mesh, which is packed untrimmed', async () => {
        expect((await reportOf('flat', 'bg')).matches).toEqual([
            { region: 'bg', file: 'spine/img/bg/bg.png', mesh: false },
            { region: 'cloth', file: 'spine/img/bg/cloth.png', mesh: true },
        ]);
    });

    it('reports a skeleton that attaches no image as having nothing to match', async () => {
        const report = await reportOf('flat', 'root');

        expect(report).toMatchObject({ skeleton: true, regions: [], matches: [], missing: [] });
    });

    it('matches every frame of a sequence', async () => {
        const report = await reportOf('sequence', 'bg');
        const frames = Array.from(
            { length: 12 },
            (_, i) => `hooded_dagger/frame_${String(i + 1).padStart(2, '0')}`,
        );

        expect(report.missing).toEqual([]);
        expect(report.duplicates).toEqual([]);
        expect(report.unclaimed).toEqual([]);
        expect(report.matches.map((match) => match.region)).toEqual([
            'bg',
            'flag/wave0',
            'flag/wave1',
            'flag/wave2',
            ...frames,
        ]);
        expect(report.matches.filter((match) => match.mesh).map((match) => match.region)).toEqual([
            'flag/wave0',
            'flag/wave1',
            'flag/wave2',
        ]);
    });

    it('reports a frame no image supplies, rather than throwing', async () => {
        const files = fixtureFiles('sequence').filter((f) => !f.path.endsWith('frame_07.png'));
        const unit = findRawSpines(files)[0];
        const report = matchRegions(unit, await readJson(unit.skeleton), files);

        expect(report.missing).toEqual(['hooded_dagger/frame_07']);
    });

    it('never steps over a folder named after a sibling skeleton', async () => {
        expect((await reportOf('siblings', 'heroBlue')).matches).toEqual([
            { region: 'torso', file: 'spine/img/heroBlue/torso.png', mesh: false },
        ]);
        expect((await reportOf('siblings', 'hero')).matches[0]).toEqual({
            region: 'torso',
            file: 'spine/img/hero/torso.png',
            mesh: false,
        });
    });

    it('reads a trailing _<n> as a frame and keeps the first of two of one rank', async () => {
        const report = await reportOf('siblings', 'hero');

        expect(report.matches.map(({ region, file }) => [region, file])).toEqual([
            ['torso', 'spine/img/hero/torso.png'],
            ['wing_00', 'spine/img/a/wing_00.png'],
            ['wing_01', 'spine/img/fx/wing_01.png'],
        ]);
        expect(report.duplicates).toEqual([
            {
                region: 'wing_00',
                kept: 'spine/img/a/wing_00.png',
                dropped: 'spine/img/fx/wing_00.png',
                tie: true,
            },
        ]);
        // Spine looks `wing` up by its own name, and no image is called that.
        expect(report.missing).toEqual(['wing']);
    });

    it("counts a region's frames as the region when asked, as the games' packers did", async () => {
        expect((await reportOf('siblings', 'hero', { framesCoverBase: true })).missing).toEqual([]);
    });

    it("prefers the image in the skeleton's own folder, then the shallower one", () => {
        const files = ['img/deep/x/torso.png', 'img/x/torso.png', 'img/hero/deep/torso.png'].map(
            (p) => file(p),
        );
        const unit: RawSpineUnit = {
            name: 'hero',
            skeleton: file('hero.json'),
            imageFolder: 'img',
            siblings: [],
        };
        const skeleton = { bones: [], skins: [{ attachments: { s: { torso: {} } } }] };
        const report = matchRegions(unit, skeleton, files);

        expect(report.matches[0].file.path).toBe('img/hero/deep/torso.png');
        expect(matchRegions(unit, skeleton, files.slice(0, 2)).matches[0].file.path).toBe(
            'img/x/torso.png',
        );
        expect(report.duplicates.map(({ kept, dropped, tie }) => [kept, dropped, tie])).toEqual([
            ['img/hero/deep/torso.png', 'img/deep/x/torso.png', false],
            ['img/hero/deep/torso.png', 'img/x/torso.png', false],
        ]);
    });

    it('matches only the images beside a skeleton that has no image folder', () => {
        const files = ['hero.json', 'torso.png', 'sub/torso.png', 'other/hero.png'].map((p) =>
            file(p),
        );
        const unit = findRawSpines(files)[0];
        const skeleton = { bones: [], skins: [{ attachments: { s: { torso: {} } } }] };

        expect(unit.imageFolder).toBeNull();
        expect(matchRegions(unit, skeleton, files).matches.map((m) => m.file.path)).toEqual([
            'torso.png',
        ]);
    });

    it('says when a JSON is no skeleton', () => {
        const unit = findRawSpines([file('package.json')])[0];

        expect(matchRegions(unit, { name: 'game' }, []).skeleton).toBe(false);
    });
});
