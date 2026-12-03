import type { EngineTypes } from './engine/Engine';
import type { SpineInstanceData as CoreSpineInstanceData } from './core/config/types';
import type { Pixi8Types } from './engines/pixi8';

export { SpineLayout, type SpineLayoutPixi8Options } from './engines/pixi8/SpineLayout';
export {
    pixi8Engine,
    createPixi8Engine,
    type LazyEsotericRuntime,
    type Pixi8EngineOptions,
    type Pixi8Runtime,
    type Pixi8Spine,
    type Pixi8Types,
} from './engines/pixi8';
export * from './core/config/types';
export type SpineInstanceData<T extends EngineTypes = Pixi8Types> = CoreSpineInstanceData<T>;
export {
    Sounds,
    sounds,
    type MusicOptions,
    type PlayOptions,
    type SoundSettings,
    type SoundSource,
} from './core/controllers/Sounds.controller';
export { ParticlesController } from './core/controllers/Particles.controller';
export {
    SpineLayoutCore,
    type SpineLayoutCoreOptions,
    type SpineLayoutView,
} from './core/SpineLayout';
export { skeletonVersion } from './core/utils/skeletonVersion';
export * from './core/versions';
export {
    MixedSpineVersionsError,
    UnsupportedSpineVersionError,
    type UnsupportedSpineVersion,
} from './engine/errors';
export type * from './engine/Engine';
export type * from './engine/runtime';
export { isBinarySkeleton } from './engine/runtime';
