import type {
    AnimationLike,
    BoneLike,
    SkeletonDataLike,
    SkeletonLike,
    SkeletonSource,
    SlotLike,
    AnimationStateLike,
} from './runtime.js';
import type { TextsJsonEntry } from '../core/config/types.js';

/**
 * Everything the layout core needs from a rendering stack, as one object with five ports.
 *
 * The core (`SpineLayout` and its controllers) imports nothing from `pixi.js` or a Spine
 * runtime; it calls these. `engines/pixi8` is pixi.js v8 + spine-pixi-v8, `engines/pixi4`
 * is PIXI v4 + pixi-spine (spine-ts 3.8) + pixi-particles. A port that is `undefined` is a
 * feature the engine does not have — the core degrades instead of throwing.
 */
export interface Engine<T extends EngineTypes = EngineTypes> {
    readonly name: EngineName;
    readonly spine: SpinePort<T>;
    readonly display: DisplayPort<T>;
    readonly text: TextPort<T>;
    readonly assets: AssetsPort;
    readonly particles?: ParticlesPort<T>;
}

export type EngineName = 'pixi4' | 'pixi5' | 'pixi6' | 'pixi7' | 'pixi8';

export type PixiMajor = 4 | 5 | 6 | 7 | 8;

/** One Spine runtime an engine reads and renders with, as it is logged. */
export interface SpineRuntimeInfo {
    /** The export major.minor it reads, e.g. `'3.8'`, `'4.2'`. */
    minor: string;
    /** The port family that drives it, e.g. `'esoteric'` (see `SpineRuntimeFamily`). */
    family: string;
    packageName: string;
    packageVersion: string;
}

/**
 * One Spine runtime as an engine with several drives it: its own port, and which objects are
 * its. The port reads whatever skeleton it is handed as this runtime's export — picking the
 * runtime, running the pre-passes and warning are the engine's.
 */
export interface SpineRuntimeAdapter<T extends EngineTypes = EngineTypes> extends SpineRuntimeInfo {
    readonly port: SpinePort<T>;
    /**
     * Whether this runtime made `object`: a skeleton data, spine, skeleton, bone, slot, animation
     * or attachment of its own classes.
     */
    owns(object: unknown): boolean;
    /** Whether it reads a binary `.skel`; no 3.7 runtime does. */
    readonly readsBinary: boolean;
}

/**
 * An adapter loaded on demand, its `import()` in the caller's code: it names the runtime it
 * will be, and `SpinePort.prepare` calls it once an export needs that runtime.
 */
export interface LazySpineRuntimeAdapter<
    T extends EngineTypes = EngineTypes,
> extends SpineRuntimeInfo {
    (): Promise<SpineRuntimeAdapter<T>>;
}

export interface ReadSkeletonOptions {
    /** The skeleton's file, for the warnings and errors. */
    file?: string;
}

/** The concrete classes an engine renders with. `Spine` doubles as a container. */
export interface EngineTypes {
    Spine: SpineLike;
    Container: ContainerLike;
    Text: TextLike;
    BitmapText: TextLike;
    Texture: object;
}

export interface PointLike {
    x: number;
    y: number;
}

export interface RectLike extends PointLike {
    width: number;
    height: number;
}

/** A display object, as both Pixi v4 and v8 spell the parts the core touches. */
export interface ContainerLike {
    parent: ContainerLike | null;
    children: ContainerLike[];
    visible: boolean;
    alpha: number;
    x: number;
    y: number;
    rotation: number;
    position: PointLike & { set(x: number, y?: number): void; copyFrom(point: PointLike): unknown };
    scale: PointLike & { set(x: number, y?: number): void; copyFrom(point: PointLike): unknown };
    addChild(child: ContainerLike): unknown;
    removeChild(child: ContainerLike): unknown;
    removeChildren(): ContainerLike[];
    destroy(options?: unknown): void;
    toGlobal<P extends PointLike>(position: PointLike, point?: P, skipUpdate?: boolean): P;
    toLocal<P extends PointLike>(
        position: PointLike,
        from?: ContainerLike,
        point?: P,
        skipUpdate?: boolean,
    ): P;
}

export interface SpineLike extends ContainerLike {
    state: AnimationStateLike;
    skeleton: SkeletonLike;
}

export interface TextLike extends ContainerLike {
    text: string;
    anchor: PointLike & { set(x: number, y?: number): void };
    width: number;
    height: number;
}

/**
 * The parts of a bone's pose the core reads and writes: where it is in its parent, where it
 * landed in the world, and the way back from world space to its parent's.
 */
export interface BonePose extends PointLike {
    readonly rotation: number;
    readonly shearX: number;
    readonly shearY: number;
    localToSkeleton<P extends PointLike>(point: P): P;
    scaleX: number;
    scaleY: number;
    readonly worldX: number;
    readonly worldY: number;
    /**
     * Converts `point` from skeleton space into this bone's parent's space, in place. A root
     * bone's parent space is `skeleton`'s own, before its position and scale (y flip included).
     */
    worldToParent<P extends PointLike>(point: P, skeleton: SkeletonLike): P;
}

export type PoseScope = 'all' | 'bones' | 'slots' | 'drawOrder';

/**
 * The one value a timeline keys for its whole length — a colour, an attachment name, a draw
 * order — in the order its runtime stores it.
 */
export type PoseHold = readonly (number | string | null)[];

/**
 * What one timeline of an animation writes to. `index` is the bone/slot/constraint index, and
 * `id` the runtime's own label for the property: two claims compete when an `id` is in both,
 * so a bone's rotation and its translation do not collide. `hold` is set when the timeline
 * keys one value throughout; two animations holding the same value there do not compete.
 */
export type PoseClaimEntry =
    | { kind: 'bone'; index: number; id: string; hold?: PoseHold }
    | { kind: 'slot'; index: number; id: string; hold?: PoseHold }
    | { kind: 'constraint'; index: number; id: string; hold?: PoseHold }
    | { kind: 'drawOrder'; id: string; hold?: PoseHold }
    | { kind: 'event' };

export interface RegionTextureInfo<Texture> {
    /** The atlas page the region is cut from. */
    page: Texture;
    x: number;
    y: number;
    width: number;
    height: number;
    /** Degrees the region is rotated on the page: 0, 90 or 270. */
    rotate: number;
    /** The page's resolution, which its pixel coordinates are in. */
    resolution: number;
}

/**
 * Operations on the Spine runtime and on the engine's `Spine` display object.
 *
 * An engine may read with more than one runtime, picked per skeleton from its export version
 * (`pickRuntime`). Every call that takes a runtime object routes to the runtime that made it.
 */
export interface SpinePort<T extends EngineTypes> {
    /** The runtimes this port reads with, one per export minor. */
    readonly runtimes: readonly SpineRuntimeInfo[];
    /** The runtime that read a skeleton, or built a spine; `undefined` for anything else. */
    runtimeOf(spineOrData: T['Spine'] | SkeletonDataLike): SpineRuntimeInfo | undefined;
    /**
     * Loads the runtimes that reading these export minors takes (`'*'` for the exports that name no
     * version), where the engine loads them lazily. The core awaits it before it reads or builds
     * anything.
     */
    prepare?(minors: string[]): Promise<void>;

    /**
     * Reads a skeleton against its atlas; `textures` by page name. Empty atlas text is fine.
     * Throws `UnsupportedSpineVersionError` when no runtime of the port reads its export.
     */
    readSkeleton(
        source: SkeletonSource,
        atlasText: string,
        textures: Record<string, T['Texture']>,
        options?: ReadSkeletonOptions,
    ): SkeletonDataLike;
    /** Reads a skeleton that the engine's asset cache already holds under those aliases. */
    readSkeletonFromAssets(skeletonAlias: string, atlasAlias?: string): SkeletonDataLike;
    create(data: SkeletonDataLike): T['Spine'];
    /** Advances the spine by `dt` seconds; 0 re-applies the tracks and re-syncs slot objects. */
    update(spine: T['Spine'], dt: number): void;

    bonePose(bone: BoneLike): BonePose;
    /** Where the bone sits in its parent when nothing poses it. */
    boneSetup(bone: BoneLike): PointLike;
    slotAttachment(slot: SlotLike): unknown;
    slotAlpha(slot: SlotLike): number;
    setupPose(skeleton: SkeletonLike, scope: PoseScope): void;
    boneToSetup(bone: BoneLike): void;
    slotToSetup(slot: SlotLike): void;
    constraintToSetup(skeleton: SkeletonLike, index: number): void;
    updateWorldTransform(skeleton: SkeletonLike): void;
    drawOrder(skeleton: SkeletonLike): SlotLike[];

    /** `data` is the skeleton the animation belongs to: 4.2 and older index constraints per type. */
    claimOf(animation: AnimationLike, data: SkeletonDataLike): PoseClaimEntry[];

    /** Runs before animation application, including updates with no active tracks. */
    beforeAnimations(spine: T['Spine'], hook: () => void): () => void;

    /**
     * Runs `hook` after the animations are applied and before the world transforms are
     * computed, after whatever ran there already. Returns what removes the hook.
     */
    beforeWorldTransforms(spine: T['Spine'], hook: () => void): () => void;

    /**
     * Runs `hook` after every update of the spine, with the seconds it was advanced by before
     * its `timeScale`. Returns what removes the hook.
     */
    onUpdate(spine: T['Spine'], hook: (dt: number) => void): () => void;

    /**
     * `attachment`'s outline as the slot shows it now, in the space of an object hung off that
     * slot, as flat `x, y` pairs — a region's four corners (a sequence's current frame), a mesh's
     * hull, a bounding box's polygon. A weighted mesh or box is read in its bones' current pose.
     * `undefined` for anything without one.
     */
    hitPolygon(slot: SlotLike, attachment: unknown): number[] | undefined;
    /**
     * A region or mesh attachment's image on its page, or `null` for anything else. With the
     * `slot` showing it, a sequence gives the frame the slot is on; without, its first.
     */
    regionTexture(attachment: unknown, slot?: SlotLike): RegionTextureInfo<T['Texture']> | null;

    /** After a skin change, before the next draw: forgets what the renderer kept of the old skin. */
    skinChanged?(spine: T['Spine']): void;

    /**
     * Takes the runtime's own shapes — what it draws the skeleton with — out of hit-testing, those
     * it creates later included, so a click passes through the skeleton to what lies behind it.
     * Objects hung off its slots stay hittable. `DisplayPort.shieldFromHitTesting` delegates here
     * for a spine.
     */
    shieldShapes(spine: T['Spine']): void;
    /** Undoes {@link shieldShapes}. */
    exposeShapes(spine: T['Spine']): void;

    /**
     * Hangs `child` off the slot: it follows the bone, the slot's alpha and visibility. Where the
     * slot holds a point attachment, it also shows only while the slot has an attachment.
     */
    attachSlotObject(spine: T['Spine'], slotName: string, child: T['Container']): void;
    getSlotObject(spine: T['Spine'], slotName: string): T['Container'] | undefined;
    detachSlotObject(spine: T['Spine'], slotOrChild: string | T['Container']): void;
    /** Orders the slot objects like the slots they hang off. A no-op where the engine does it. */
    syncSlotObjectsWithDrawOrder(spine: T['Spine']): void;
}

export type InteractiveMode = 'static' | 'none';

/** What Pixi asks for a hit test, in the view's own space. */
export interface HitArea {
    contains(x: number, y: number): boolean;
}
export type PointerEventName =
    | 'pointerover'
    | 'pointerout'
    | 'pointerdown'
    | 'pointerup'
    | 'pointerupoutside';

export interface PointerEventLike {
    global: PointLike;
    pointerType?: string;
}

/** Display objects, textures and interaction. */
export interface DisplayPort<T extends EngineTypes> {
    /** The engine's container class, which the layout itself is an instance of. */
    readonly containerClass: new () => T['Container'];
    container(options?: { label?: string; interactive?: InteractiveMode }): T['Container'];
    localBounds(view: T['Container']): RectLike;
    sprite(texture: T['Texture'], anchor?: number): T['Container'];
    setLabel(view: T['Container'], label: string): void;
    setInteractive(view: T['Container'], mode: InteractiveMode): void;
    setCursor(view: T['Container'], cursor: string): void;
    setHitArea(view: T['Container'], hitArea: HitArea | undefined): void;
    on(view: T['Container'], event: PointerEventName, fn: (event: PointerEventLike) => void): void;
    off(view: T['Container'], event: PointerEventName, fn: (event: PointerEventLike) => void): void;
    /** Every pointer move on the stage, hit or not. Returns the unsubscribe. */
    onGlobalPointerMove(root: T['Container'], fn: (global: PointLike) => void): () => void;
    /**
     * Takes the view's own shape out of hit-testing, so an interactive ancestor stops seeing it;
     * for a spine, its runtime's shapes ({@link SpinePort.shieldShapes}).
     */
    shieldFromHitTesting(view: T['Container']): void;
    exposeToHitTesting(view: T['Container']): void;
    removeFromParent(view: T['Container']): void;
    /** Holds a property at `value` whatever the engine writes to it each frame. */
    pin(view: T['Container'], property: 'alpha' | 'visible', value: number | boolean): void;
    /**
     * A container that draws the views moved into it with {@link drawIn} at its own place in the
     * scene, while they keep their parents' transforms. Pixi 8's `RenderLayer`; engines without
     * one leave both out, and the scene's `layer_` slots stay empty.
     */
    renderLayer?(label: string): T['Container'];
    /** Draws `view` in `layer`'s place, or back in its parent's with no `layer`. */
    drawIn?(view: T['Container'], layer?: T['Container']): void;

    readonly emptyTexture: T['Texture'];
    readonly whiteTexture: T['Texture'];
    /** Cuts `frame` (page pixels) out of a page texture; `rotate` in degrees. */
    subTexture(page: T['Texture'], frame: RectLike, rotate: number): T['Texture'];
    textureFromImage(image: ImageBitmap | HTMLImageElement | HTMLCanvasElement): T['Texture'];
    point(x?: number, y?: number): PointLike;
}

/** The glyphs a bitmap node draws, in its own pixels with its anchor applied, before its scale. */
export interface BitmapInk {
    height: number;
    /** The middle of the glyph box, relative to the node's origin. */
    centre: PointLike;
}

export interface TextCapabilities {
    justify: boolean;
    maxHeight: boolean;
}

/** `Text` and `BitmapText` nodes, and the `texts.json` entry → engine style translation. */
export interface TextPort<T extends EngineTypes> {
    readonly capabilities: TextCapabilities;
    createText(): T['Text'];
    createBitmapText(): T['BitmapText'];
    isBitmapText(view: T['Container']): view is T['BitmapText'];
    /** Applies a `texts.json` entry as the engine's own style; keys it has no match for are dropped. */
    applyEntry(text: T['Text'] | T['BitmapText'], entry: TextsJsonEntry): void;
    /** Replaces the style with one in the engine's own terms, as `texts.setStyle` is called with. */
    applyStyle(text: T['Text'] | T['BitmapText'], style: Record<string, unknown>): void;
    /** Writes the given keys over the current style, leaving the rest. */
    mergeStyle(text: T['Text'] | T['BitmapText'], style: Record<string, unknown>): void;
    getStyle(text: T['Text'] | T['BitmapText']): Record<string, unknown>;
    setWordWrapWidth(text: T['Text'] | T['BitmapText'], width: number | undefined): void;
    /** Where the glyphs land; `undefined` when none are drawn (no value, or none in the font). */
    measureBitmap(text: T['BitmapText']): BitmapInk | undefined;
    /** How many laid-out lines carry glyphs. */
    bitmapLineCount(text: T['BitmapText']): number;
    /**
     * One line's ink extent across the characters in use, in the units the style's
     * `lineHeight` is given in; `undefined` when there are no glyphs.
     */
    bitmapLineHeight(text: T['BitmapText']): number | undefined;
    hasBitmapFont(family: string): boolean;
    /** Registers a `.fnt` (text or XML) with its page textures by page file name. */
    registerBitmapFont(fnt: string, pages: Record<string, T['Texture']>): string;
}

/** The engine's asset cache: what a manifest or loader put there, by alias. */
export interface AssetsPort {
    get<A = unknown>(alias: string): A | undefined;
    /** Whether anything is held under `alias`, without the warning a miss in `get` may log. */
    has(alias: string): boolean;
}

export interface EmitterLike {
    emit: boolean;
    update(dtSeconds: number): void;
    /**
     * Starts a burst even when `emit` is off: the config's `emitterLifetime`, or a single spawn
     * wave where that lifetime loops (`<= 0`), after which `emit` is off again.
     */
    playOnce(): void;
    destroy(): void;
}

export interface ParticlesPort<T extends EngineTypes> {
    createEmitter(
        parent: T['Container'],
        textures: T['Texture'][],
        config: Record<string, unknown>,
    ): EmitterLike;
}
