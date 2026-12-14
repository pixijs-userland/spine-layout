import type { ManifestAssetLike, ManifestLike } from '../config/types.js';

type Bundle = ManifestLike['bundles'][number];

/** A `PIXI.loader` resource, down to what tells a pixi-spine skeleton from any other file. */
export type LoaderResourceLike = { url?: string; data?: unknown; spineData?: unknown };

export type SpineAssetData = {
    skel: string;
    /**
     * The skeleton's atlas, absent for a skeleton that attaches no image.
     *
     * Spine exports such a skeleton as the JSON alone — there is nothing for an atlas to
     * describe — and it is read with an empty one. A skeleton whose whole job is to place and
     * drive other spines is exactly that: bones, slots and animations, no art.
     */
    atlas?: string;
    texture?: string;
};

export class ManifestParser {
    static getSpineAssets(manifest: ManifestLike): SpineAssetData[] {
        const result: SpineAssetData[] = [];
        const amongSpines = ManifestParser.spineFolders(manifest);

        manifest.bundles.forEach((bundle: Bundle) => {
            const skeletons = ManifestParser.getAssetByType(bundle, 'skel') ?? [];
            const jsons = ManifestParser.getAssetByType(bundle, 'json') ?? [];
            const atlases = ManifestParser.getAssetByType(bundle, 'atlas') ?? [];
            const pngs = ManifestParser.getAssetByType(bundle, 'png') ?? [];
            const packed = new Set<string>();

            atlases.forEach((atlas) => {
                const atlasID = trimExtension(atlas);
                const hasJSON = jsons.includes(`${atlasID}.json`);
                const hasSKEL = skeletons.includes(`${atlasID}.skel`);
                const hasPNG = pngs.includes(`${atlasID}.png`);

                packed.add(atlasID);

                if ((hasJSON || hasSKEL) && hasPNG) {
                    result.push({
                        atlas,
                        skel: hasJSON ? `${atlasID}.json` : `${atlasID}.skel`,
                        texture: `${atlasID}.png`,
                    });
                }
            });

            // The atlas-less skeletons, which a manifest cannot tell from any other file of the
            // same extension — a `texts.json` is not a skeleton. What separates them is where
            // they sit: where the atlases are.
            ManifestParser.aliasesByType(bundle, 'skel')
                .concat(ManifestParser.aliasesByType(bundle, 'json'))
                .forEach((alias) => {
                    const skel = basename(alias);

                    if (packed.has(trimExtension(skel))) return;
                    if (!amongSpines(alias)) return;

                    result.push({ skel });
                });
        });

        return result;
    }

    /**
     * A manifest over what a `PIXI.loader` holds. pixi-spine's middleware reads a skeleton's
     * atlas and pages under names of its own, so a skeleton it parsed is listed with the
     * `.atlas` and `.png` aliases the pairing looks for; the assets port answers them from the
     * `spineData` the loader already built. A skeleton added under a bare name, as pixi-spine's
     * own examples do (`loader.add('hero', 'hero.json')`), is listed under that name with the
     * extension its data has.
     */
    static fromLoaderResources(resources: Record<string, LoaderResourceLike>): ManifestLike {
        const assets: ManifestAssetLike[] = [];

        Object.entries(resources).forEach(([name, resource]) => {
            if (/_atlas($|_page_)/.test(name)) return;

            if (!resource.spineData) {
                assets.push({ alias: [name], src: resource.url });
                return;
            }

            const skeleton = /\.[^./]+$/.test(name)
                ? name
                : `${name}.${skeletonExtension(resource)}`;
            const id = trimExtension(skeleton);

            assets.push({ alias: [skeleton], src: resource.url });

            ['atlas', 'png'].forEach((type) => {
                const alias = `${id}.${type}`;

                if (!(alias in resources)) assets.push({ alias: [alias], src: resource.url });
            });
        });

        return { bundles: [{ name: 'loader', assets }] };
    }

    static getAssetByType(bundle: Bundle, type: string): string[] | undefined {
        if (Array.isArray(bundle.assets)) {
            return ManifestParser.aliasesByType(bundle, type).map(basename);
        }
    }

    /**
     * Where the spines live, read off the atlases across the whole manifest: whether an alias is
     * in a folder an atlas is in — or, when the atlases each have a folder of their own name
     * (`spine/bg/bg.atlas`), in a folder of its own name beside those (`spine/root/root.json`).
     * A `settings/settings.json` is beside no such folder.
     */
    private static spineFolders(manifest: ManifestLike): (alias: string) => boolean {
        const withAtlas = new Set<string>();
        const aroundOwnFolders = new Set<string>();

        manifest.bundles.forEach((bundle: Bundle) => {
            ManifestParser.aliasesByType(bundle, 'atlas').forEach((alias) => {
                withAtlas.add(directory(alias));
                if (inOwnFolder(alias)) aroundOwnFolders.add(directory(directory(alias)));
            });
        });

        return (alias) =>
            withAtlas.has(directory(alias)) ||
            (inOwnFolder(alias) && aroundOwnFolders.has(directory(directory(alias))));
    }

    private static aliasesByType(bundle: Bundle, type: string): string[] {
        if (!Array.isArray(bundle.assets)) return [];

        return bundle.assets.map(({ alias }) => alias![0]).filter((alias) => alias.endsWith(type));
    }
}

function basename(alias: string): string {
    return alias.split('/').pop()!;
}

function directory(alias: string): string {
    return alias.includes('/') ? alias.slice(0, alias.lastIndexOf('/')) : '';
}

/** `spine/bg/bg.atlas`: the file sits in a folder named after it. */
function inOwnFolder(alias: string): boolean {
    return basename(directory(alias)) === trimExtension(basename(alias));
}

function skeletonExtension({ data }: LoaderResourceLike): string {
    return data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? 'skel' : 'json';
}

function trimExtension(filename: string): string {
    return filename.replace(/\.[^.]+$/, '');
}
