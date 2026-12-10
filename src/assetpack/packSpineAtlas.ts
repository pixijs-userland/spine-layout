import type { SpineAtlasOptions } from '../raw/atlas.js';
import type { RegionMatch } from '../raw/match.js';
import { nodeBackend } from '../raw/node.js';
import { layoutRawAtlas, releaseRawAtlas, renderRawAtlas } from '../raw/pack.js';

export type { SpineAtlasOptions };

export type SpineRegionInput = {
    name: string;
    contents: Buffer;
    allowTrim?: boolean;
};

export type SpineAtlasPage = {
    name: string;
    buffer: Buffer;
};

export type SpineAtlasPack = {
    scale: number;
    atlasText: string;
    pages: SpineAtlasPage[];
};

/**
 * One rung of the resolution ladder: `scale` shrinks every region, `suffix` goes into the page and
 * atlas filenames so Pixi's resolver can tell the rungs apart (`@0.7x`).
 */
export type SpineAtlasScale = {
    scale: number;
    suffix: string;
};

const FULL_SCALE: SpineAtlasScale[] = [{ scale: 1, suffix: '' }];

/**
 * **Every rung is the same packing, shrunk.** The regions are trimmed and packed once, at full
 * size, and each smaller rung reuses that layout with every coordinate multiplied through — so a
 * skeleton has the same number of pages under the same names at every resolution, whatever the
 * packer decided. That matters twice over: the Pixi manifest pairs the rungs up by filename, and
 * `ManifestParser` looks a spine's page up as `<name>.png`, so a rung that packed into four pages
 * where another took five would leave an entry with nothing to pair with and a page fetched by a
 * mobile that never draws it.
 *
 * The packing itself is `@pixi/spine-layout/raw`'s, with its Node backend.
 */
export async function packSpineAtlas(
    name: string,
    regions: SpineRegionInput[],
    options: SpineAtlasOptions = {},
    scales: SpineAtlasScale[] = FULL_SCALE,
): Promise<SpineAtlasPack[]> {
    const matches: RegionMatch[] = regions.map((region) => ({
        region: region.name,
        file: {
            path: region.name,
            size: region.contents.length,
            stamp: '',
            read: async () => region.contents,
        },
        mesh: region.allowTrim === false,
    }));
    const layout = await layoutRawAtlas(matches, nodeBackend, options);

    // No regions packs to no pages and no atlas text, rather than to a page of nothing: a skeleton
    // that attaches no image has nothing for an atlas to describe. See `spinePacker`.
    try {
        return await Promise.all(
            scales.map(async ({ scale, suffix }) => {
                const { text, pages } = await renderRawAtlas(
                    `${name}${suffix}`,
                    layout,
                    nodeBackend,
                    { scale },
                );

                return {
                    scale,
                    atlasText: text,
                    pages: pages.map((page) => ({ name: page.name, buffer: page.page })),
                };
            }),
        );
    } finally {
        releaseRawAtlas(layout, nodeBackend);
    }
}
