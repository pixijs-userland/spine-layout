import { compareRegionClaimRank, regionClaimRank } from './atlas.js';
import { collectSkeletonRegions, matchRegionName, pickImageFolderName } from './regions.js';

/** One file of the folder, however the caller reads it. Paths are relative to the folder, `/`-separated. */
export interface RawFile {
    path: string;
    size: number;
    /** Changes whenever the bytes do: mtime, a content hash, a version id. */
    stamp: string;
    read(): Promise<Uint8Array>;
}

/** A skeleton in a raw export and the images it may draw from. */
export interface RawSpineUnit {
    /** The skeleton's id: its file name without the extension (`bg`). */
    name: string;
    skeleton: RawFile;
    /** The image folder this unit matches against (`spine/img`), or null for images beside it. */
    imageFolder: string | null;
    /**
     * The other skeletons drawing from the same image folder. A folder named after one of them
     * is theirs, and {@link matchRegions} does not step over it.
     */
    siblings: string[];
}

/** The extensions an image of a raw export may have. */
export const RAW_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const baseOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const stemOf = (name: string) => name.replace(/\.[^./]*$/, '');
const extOf = (name: string) => /\.[^./]*$/.exec(name)?.[0].toLowerCase() ?? '';
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const isImage = (path: string, extensions: readonly string[]) => extensions.includes(extOf(path));

/**
 * The skeletons of a raw export: every `.json` with no `.atlas` of the same name beside it, and the
 * image folder each draws from (see {@link pickImageFolderName}). The caller drops what it ignores
 * before calling; a JSON that turns out to be no skeleton is reported by {@link matchRegions}.
 */
export function findRawSpines(
    files: readonly RawFile[],
    options: { imageExtensions?: readonly string[] } = {},
): RawSpineUnit[] {
    const extensions = options.imageExtensions ?? RAW_IMAGE_EXTENSIONS;
    const byDir = new Map<string, RawFile[]>();
    const imageDirs = new Set<string>();

    for (const file of files) {
        const dir = dirOf(file.path);

        const here = byDir.get(dir);

        if (here) here.push(file);
        else byDir.set(dir, [file]);

        if (!isImage(file.path, extensions)) continue;

        // Every folder above an image holds images.
        for (let up = dir; up; up = dirOf(up)) imageDirs.add(up);
    }

    const skeletonsIn = (dir: string) => {
        const here = byDir.get(dir) ?? [];
        const atlases = new Set(
            here
                .filter((file) => extOf(file.path) === '.atlas')
                .map((file) => stemOf(baseOf(file.path)).toLowerCase()),
        );

        return here
            .filter((file) => extOf(file.path) === '.json')
            .filter((file) => !atlases.has(stemOf(baseOf(file.path)).toLowerCase()));
    };

    const units: RawSpineUnit[] = [];

    for (const dir of [...byDir.keys()].sort(byString)) {
        const skeletons = skeletonsIn(dir).sort((a, b) => byString(a.path, b.path));
        const names = skeletons.map((file) => stemOf(baseOf(file.path)));
        const prefix = dir ? `${dir}/` : '';
        const folders = [...imageDirs]
            .filter(
                (folder) => folder.startsWith(prefix) && !folder.slice(prefix.length).includes('/'),
            )
            .map((folder) => folder.slice(prefix.length));

        const found = skeletons.map((skeleton, index) => {
            const picked = pickImageFolderName(names[index], folders, names);

            return {
                name: names[index],
                skeleton,
                imageFolder: picked === undefined ? null : join(dir, picked),
            };
        });

        for (const unit of found) {
            units.push({
                ...unit,
                siblings: found
                    .filter((other) => other !== unit && other.imageFolder === unit.imageFolder)
                    .map((other) => other.name),
            });
        }
    }

    return units;
}

export interface RegionMatch {
    region: string;
    file: RawFile;
    /** Packed untrimmed: a mesh samples the region's original rectangle. */
    mesh: boolean;
}

/** Two images answering to one region. */
export interface RegionDuplicate {
    region: string;
    /** Path of the image packed. */
    kept: string;
    /** Path of the image left out. */
    dropped: string;
    /**
     * Neither ranks above the other (see `regionClaimRank`), so the first by path was kept: a
     * mistake to fix. Otherwise the rank decided, which may be deliberate.
     */
    tie: boolean;
}

export interface RegionReport {
    /** Whether the JSON is a skeleton at all: a folder holds `package.json`s and the like too. */
    skeleton: boolean;
    /** Every region the skeleton asks for, sequence frames expanded, sorted. */
    regions: string[];
    /** One per region an image supplies, sorted by region. */
    matches: RegionMatch[];
    /** Regions the skeleton names that no image supplies: Spine will refuse the skeleton. */
    missing: string[];
    duplicates: RegionDuplicate[];
    /** Paths of the images in reach that no region of this skeleton claims. */
    unclaimed: string[];
}

export interface MatchRegionsOptions {
    /** Overrides `unit.siblings`. */
    siblings?: Iterable<string>;
    /** Default {@link RAW_IMAGE_EXTENSIONS}. */
    imageExtensions?: readonly string[];
    /**
     * Counts a region as supplied when only its `_<n>` frames are (`wing` by `wing_00`), as the
     * games' packers did before sequences were read. Off by default: Spine looks the region up by
     * its own name and refuses a skeleton without it.
     */
    framesCoverBase?: boolean;
}

/** The images a unit may draw from: below its image folder, or beside its skeleton. */
export function unitImages(
    unit: RawSpineUnit,
    files: readonly RawFile[],
    imageExtensions: readonly string[] = RAW_IMAGE_EXTENSIONS,
): { file: RawFile; regionPath: string; sourcePath: string }[] {
    const folder = unit.imageFolder;
    const beside = dirOf(unit.skeleton.path);
    const prefix = folder === null ? (beside ? `${beside}/` : '') : `${folder}/`;

    return files
        .filter((file) => isImage(file.path, imageExtensions) && file.path.startsWith(prefix))
        .map((file) => ({ file, sourcePath: file.path.slice(prefix.length) }))
        .filter(({ sourcePath }) => folder !== null || !sourcePath.includes('/'))
        .map(({ file, sourcePath }) => ({ file, sourcePath, regionPath: stemOf(sourcePath) }))
        .sort((a, b) => byString(a.sourcePath, b.sourcePath));
}

/**
 * Which image supplies which region. Pure: no decoding, safe on a main thread.
 *
 * An image's path below the image folder is matched to a region by {@link matchRegionName};
 * when two images answer to one region the better by `regionClaimRank` is kept, and of two of
 * one rank the first by path, so every file system and every caller resolves a folder the same.
 */
export function matchRegions(
    unit: RawSpineUnit,
    skeleton: unknown,
    files: readonly RawFile[],
    options: MatchRegionsOptions = {},
): RegionReport {
    const collected = collectSkeletonRegions(skeleton);
    const regions = [...collected.names].sort(byString);

    if (!collected.isSkeleton) {
        return {
            skeleton: false,
            regions,
            matches: [],
            missing: [],
            duplicates: [],
            unclaimed: [],
        };
    }

    const siblings = new Set(options.siblings ?? unit.siblings);
    const claims = new Map<string, { image: { file: RawFile }; rank: [boolean, number] }>();
    const duplicates: RegionDuplicate[] = [];
    const unclaimed: string[] = [];

    for (const image of unitImages(unit, files, options.imageExtensions)) {
        const region = matchRegionName(image.regionPath, collected.names, siblings);

        if (region === undefined) {
            unclaimed.push(image.file.path);
            continue;
        }

        const rank = regionClaimRank(unit.name, image.regionPath, region);
        const claim = claims.get(region);
        const order = claim && compareRegionClaimRank(claim.rank, rank);

        if (claim !== undefined && order! <= 0) {
            duplicates.push({
                region,
                kept: claim.image.file.path,
                dropped: image.file.path,
                tie: order === 0,
            });
            continue;
        }

        if (claim !== undefined) {
            duplicates.push({
                region,
                kept: image.file.path,
                dropped: claim.image.file.path,
                tie: false,
            });
        }

        claims.set(region, { image, rank });
    }

    const supplied = new Set(claims.keys());

    if (options.framesCoverBase) {
        for (const region of claims.keys()) supplied.add(region.replace(/_\d+$/, ''));
    }

    return {
        skeleton: true,
        regions,
        matches: [...claims]
            .sort(([a], [b]) => byString(a, b))
            .map(([region, { image }]) => ({
                region,
                file: image.file,
                // A frame matched by its `_<n>` is a mesh when the region it is a frame of is.
                mesh:
                    collected.meshNames.has(region) ||
                    collected.meshNames.has(region.replace(/_\d+$/, '')),
            })),
        missing: regions.filter((region) => !supplied.has(region)),
        duplicates,
        unclaimed,
    };
}
