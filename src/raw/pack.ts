import {
    atlasPageRoom,
    findTrim,
    fitAtlasPage,
    fitsAtlasPage,
    imageHasAlpha,
    layoutAtlas,
    serializeAtlasPage,
    serializeLegacyAtlasPage,
    SPINE_ATLAS_DEFAULTS,
    type AtlasRegionSize,
    type PlacedRegion,
    type SpineAtlasOptions,
} from './atlas.js';
import type { RawFile, RegionMatch } from './match.js';

export interface RawAtlasOptions extends SpineAtlasOptions {
    /**
     * `modern` writes what Spine 4 writes (`bounds:`, `offsets:`); `legacy` what Spine 3.8 writes,
     * which every runtime reads, 4.x too. Default `modern`.
     */
    atlasFormat?: 'modern' | 'legacy';
    /** The file name of page `index` of the atlas `name`. Default `name.png`, `name-1.png`, … */
    pageName?: (name: string, index: number) => string;
}

/** A rectangle of an image, in its pixels. */
export interface ImageBox {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** One image's place on a page; `crop` is the part of it drawn there. */
export interface Placement<Image> {
    image: Image;
    x: number;
    y: number;
    crop: ImageBox;
    /** Turned a quarter counterclockwise, which is what `rotate:90` in an atlas means. */
    rotated: boolean;
}

/**
 * Where pixels are decoded and composited: the only platform-specific part. Trimming is not
 * among them: it is worked out here from {@link ImageBackend.pixels}, so every backend trims an
 * image to the same box and writes the same atlas text.
 */
export interface ImageBackend<Image, Page> {
    decode(bytes: Uint8Array, path: string): Promise<Image>;
    size(image: Image): { width: number; height: number };
    /** The image as straight-alpha RGBA, four bytes a pixel, row by row. */
    pixels(image: Image): Promise<ArrayLike<number>>;
    compose(width: number, height: number, placements: Placement<Image>[]): Promise<Page>;
    /** `crop` of the image, resampled to `width` × `height`; needed for a scale other than 1. */
    resize?(image: Image, crop: ImageBox, width: number, height: number): Promise<Image>;
    /** Frees an image once no page needs it any more. */
    release?(image: Image): void;
}

/** A matched image, decoded and trimmed, as the packer places it. */
export type RawRegion<Image> = AtlasRegionSize & { image: Image; file: RawFile };

/** An image too large for a page: it was given a page of its own. */
export interface OversizedRegion {
    region: string;
    width: number;
    height: number;
    /** The largest image a page holds under the options it was packed with. */
    room: number;
}

/** Where every image goes, before any page is drawn: the same for the same input on any backend. */
export interface RawAtlasLayout<Image> {
    options: Required<SpineAtlasOptions>;
    bins: { rects: PlacedRegion<RawRegion<Image>>[] }[];
    oversized: OversizedRegion[];
}

export interface PackedRawPage<Page> {
    name: string;
    width: number;
    height: number;
    page: Page;
    /** The regions on the page as the atlas lists them. */
    rects: PlacedRegion[];
}

export interface PackedRawAtlas<Page> {
    /** libgdx atlas text, a page per block. Empty when nothing was matched. */
    text: string;
    pages: PackedRawPage<Page>[];
    /** Images too large for a page, given a page of their own. */
    oversized: OversizedRegion[];
}

export interface RenderRawAtlasOptions extends Pick<RawAtlasOptions, 'atlasFormat' | 'pageName'> {
    /**
     * Shrinks every region by this much, on the layout made at full size, so every scale has the
     * same pages under the same names. Each region is resampled on its own: shrinking a finished
     * page would drag a region's neighbours in over its edges. Default 1.
     */
    scale?: number;
}

export const defaultPageName = (name: string, index: number) =>
    `${name}${index === 0 ? '' : `-${index}`}.png`;

/**
 * Decodes and trims the matched images and lays them out on pages (see `layoutAtlas`). Meshes are
 * never trimmed: a mesh samples the region's original rectangle.
 */
export async function layoutRawAtlas<Image, Page>(
    matches: readonly RegionMatch[],
    backend: ImageBackend<Image, Page>,
    options: SpineAtlasOptions = {},
): Promise<RawAtlasLayout<Image>> {
    const opts = { ...SPINE_ATLAS_DEFAULTS, ...options };
    const settled = await Promise.allSettled(
        matches.map((match) => prepareRegion(match, backend, opts)),
    );
    const failed = settled.find((result) => result.status === 'rejected');

    // An image that will not decode fails the pack, so no layout is left to free the ones that
    // did: they are freed here.
    if (failed) {
        for (const result of settled) {
            if (result.status === 'fulfilled') backend.release?.(result.value.image);
        }

        throw failed.reason;
    }

    const regions = settled.map(
        (result) => (result as PromiseFulfilledResult<RawRegion<Image>>).value,
    );
    const bins = layoutAtlas(regions, opts);
    const room = atlasPageRoom(opts);
    const oversized = regions
        .filter((region) => !fitsAtlasPage(region, opts))
        .map(({ name, width, height }) => ({ region: name, width, height, room }))
        .sort((a, b) => (a.region < b.region ? -1 : a.region > b.region ? 1 : 0));

    return { options: opts, bins, oversized };
}

/** Draws the pages of a layout and writes their atlas text. */
export async function renderRawAtlas<Image, Page>(
    name: string,
    layout: RawAtlasLayout<Image>,
    backend: ImageBackend<Image, Page>,
    options: RenderRawAtlasOptions = {},
): Promise<PackedRawAtlas<Page>> {
    const { scale = 1, atlasFormat = 'modern', pageName = defaultPageName } = options;
    const serialize = atlasFormat === 'legacy' ? serializeLegacyAtlasPage : serializeAtlasPage;
    const padding =
        scale === 1
            ? layout.options.padding
            : Math.max(1, Math.round(layout.options.padding * scale));
    const pages: PackedRawPage<Page>[] = [];

    for (const [index, bin] of layout.bins.entries()) {
        const placed = await Promise.all(bin.rects.map((rect) => scaleRect(rect, scale, backend)));
        const rects = placed.map(({ rect }) => rect);
        const { width, height } = fitAtlasPage(rects, layout.options.powerOfTwo, padding);
        const page = await backend.compose(
            width,
            height,
            placed.map(({ rect, image, crop }) => ({
                image,
                x: rect.x,
                y: rect.y,
                crop,
                rotated: rect.rot,
            })),
        );

        for (const { image, resized } of placed) if (resized) backend.release?.(image);

        pages.push({ name: pageName(name, index), width, height, page, rects });
    }

    return {
        text: pages
            .map((page) => serialize(page.name, page.width, page.height, page.rects))
            .join('\n'),
        pages,
        oversized: layout.oversized,
    };
}

/** Frees the images a layout decoded. */
export function releaseRawAtlas<Image>(
    layout: RawAtlasLayout<Image>,
    backend: Pick<ImageBackend<Image, unknown>, 'release'>,
) {
    for (const bin of layout.bins) for (const rect of bin.rects) backend.release?.(rect.image);
}

/** Packs one unit's matched images. Same input, same layout and atlas text, on any backend. */
export async function packRawAtlas<Image, Page>(
    name: string,
    matches: readonly RegionMatch[],
    backend: ImageBackend<Image, Page>,
    options: RawAtlasOptions = {},
): Promise<PackedRawAtlas<Page>> {
    const layout = await layoutRawAtlas(matches, backend, options);

    try {
        return await renderRawAtlas(name, layout, backend, options);
    } finally {
        releaseRawAtlas(layout, backend);
    }
}

async function prepareRegion<Image, Page>(
    match: RegionMatch,
    backend: ImageBackend<Image, Page>,
    opts: Required<SpineAtlasOptions>,
): Promise<RawRegion<Image>> {
    const bytes = await match.file.read();
    let image: Image;

    try {
        image = await backend.decode(bytes, match.file.path);
    } catch (error) {
        throw new Error(
            `[spine-packer] Could not read image "${match.file.path}" for region "${match.region}"`,
            { cause: error },
        );
    }

    const { width, height } = backend.size(image);
    const whole = {
        name: match.region,
        image,
        file: match.file,
        width,
        height,
        originalWidth: width,
        originalHeight: height,
        trimLeft: 0,
        trimTop: 0,
        trimmed: false,
    };

    // Too small to trim to anything useful, and the trim of a 1–2px image is the image.
    if (match.mesh || !opts.allowTrim || width < 3 || height < 3) return whole;

    let pixels: ArrayLike<number>;

    try {
        pixels = await backend.pixels(image);
    } catch (error) {
        backend.release?.(image);
        throw error;
    }

    const box = findTrim(pixels, width, height, imageHasAlpha(bytes), opts.alphaThreshold);

    if (!box || (box.width === width && box.height === height)) return whole;

    return {
        ...whole,
        width: box.width,
        height: box.height,
        trimLeft: box.left,
        trimTop: box.top,
        trimmed: true,
    };
}

async function scaleRect<Image, Page>(
    rect: PlacedRegion<RawRegion<Image>>,
    scale: number,
    backend: ImageBackend<Image, Page>,
): Promise<{ rect: PlacedRegion; image: Image; crop: ImageBox; resized: boolean }> {
    const crop = { x: rect.trimLeft, y: rect.trimTop, width: rect.width, height: rect.height };
    const plain: PlacedRegion = {
        name: rect.name,
        width: rect.width,
        height: rect.height,
        originalWidth: rect.originalWidth,
        originalHeight: rect.originalHeight,
        trimLeft: rect.trimLeft,
        trimTop: rect.trimTop,
        trimmed: rect.trimmed,
        x: rect.x,
        y: rect.y,
        rot: rect.rot,
    };

    if (scale === 1) return { rect: plain, image: rect.image, crop, resized: false };

    if (!backend.resize) {
        throw new Error(
            '[spine-packer] This image backend cannot resize, so it packs at scale 1 only',
        );
    }

    const width = shrink(rect.width, scale);
    const height = shrink(rect.height, scale);
    const image = await backend.resize(rect.image, crop, width, height);

    return {
        rect: {
            ...plain,
            width,
            height,
            x: Math.round(rect.x * scale),
            y: Math.round(rect.y * scale),
            originalWidth: shrink(rect.originalWidth, scale),
            originalHeight: shrink(rect.originalHeight, scale),
            trimLeft: Math.round(rect.trimLeft * scale),
            trimTop: Math.round(rect.trimTop * scale),
        },
        image,
        crop: { x: 0, y: 0, width, height },
        resized: true,
    };
}

function shrink(value: number, scale: number): number {
    return Math.max(1, Math.round(value * scale));
}
