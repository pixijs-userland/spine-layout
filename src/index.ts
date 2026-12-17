import type { EngineTypes } from './engine/Engine.js';
import type { SpineInstanceData as CoreSpineInstanceData } from './core/config/types.js';
import type { Pixi8Types } from './engines/pixi8/index.js';

export { SpineLayout, type SpineLayoutPixi8Options } from './engines/pixi8/SpineLayout.js';
export {
    pixi8Engine,
    createPixi8Engine,
    type LazyEsotericRuntime,
    type Pixi8EngineOptions,
    type Pixi8Runtime,
    type Pixi8Spine,
    type Pixi8Types,
} from './engines/pixi8/index.js';
export * from './core/config/types.js';
export type SpineInstanceData<T extends EngineTypes = Pixi8Types> = CoreSpineInstanceData<T>;
export {
    Sounds,
    sounds,
    type MusicOptions,
    type PlayOptions,
    type SoundSettings,
    type SoundSource,
} from './core/controllers/Sounds.controller.js';
export { ParticlesController } from './core/controllers/Particles.controller.js';
export {
    SpineLayoutCore,
    type SpineLayoutCoreOptions,
    type SpineLayoutView,
} from './core/SpineLayout.js';
export { skeletonVersion } from './core/utils/skeletonVersion.js';
export * from './core/versions/index.js';
export {
    MixedSpineVersionsError,
    UnsupportedSpineVersionError,
    type UnsupportedSpineVersion,
} from './engine/errors.js';
export type * from './engine/Engine.js';
export type * from './engine/runtime.js';
export { isBinarySkeleton } from './engine/runtime.js';

export {
    BoneLayoutController,
    type BoneLayoutOptions,
} from './core/controllers/BoneLayout.controller.js';

export {
    BONE_LAYOUT_SETTINGS_FILE,
    type BoneLayoutBinding,
    type BoneLayoutBounds,
    type BoneLayoutLength,
    type BoneLayoutReferencePose,
    type BoneLayoutSettings,
} from './core/config/boneLayout.js';
