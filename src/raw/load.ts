import {
    matchRegions,
    type MatchRegionsOptions,
    type RawFile,
    type RawSpineUnit,
    type RegionReport,
} from './match.js';
import {
    packRawAtlas,
    type ImageBackend,
    type PackedRawAtlas,
    type RawAtlasOptions,
} from './pack.js';

export type LoadRawSpineOptions = RawAtlasOptions & MatchRegionsOptions;

export interface LoadedRawSpine<Page> {
    /** The parsed skeleton JSON, as exported. */
    skeleton: unknown;
    report: RegionReport;
    /** Empty, with no pages, for a JSON that is no skeleton or a skeleton that attaches no image. */
    atlas: PackedRawAtlas<Page>;
}

/**
 * {@link matchRegions} and {@link packRawAtlas} in one call, for callers that need no step in
 * between. Regions no image supplies are in `report.missing`, not thrown: the caller decides
 * whether a skeleton missing some is worth showing.
 */
export async function loadRawSpine<Image, Page>(
    unit: RawSpineUnit,
    files: readonly RawFile[],
    backend: ImageBackend<Image, Page>,
    options: LoadRawSpineOptions = {},
): Promise<LoadedRawSpine<Page>> {
    const skeleton: unknown = JSON.parse(new TextDecoder().decode(await unit.skeleton.read()));
    const report = matchRegions(unit, skeleton, files, options);
    const atlas = await packRawAtlas(unit.name, report.matches, backend, options);

    return { skeleton, report, atlas };
}
