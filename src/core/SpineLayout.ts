import type { Engine, EngineTypes, PointLike } from '../engine/Engine.js';
import { UnsupportedSpineVersionError } from '../engine/errors.js';
import { isBinarySkeleton, type SkeletonSource } from '../engine/runtime.js';
import type {
    ManifestLike,
    ResetOptions,
    SpineID,
    SpineLayoutOptions,
    SpineInstanceData,
    TextSetOptions,
    ParticlesJson,
    TextsJson,
} from './config/types.js';
import type { BoneDataOf, SlotDataOf, SlotOf, TextStyleOf } from './types.js';
import { LOG } from './config/logs.js';
import { log } from './utils/Log.js';
import { ManifestParser, type SpineAssetData } from './utils/ManifestParser.js';
import { skeletonVersion } from './utils/skeletonVersion.js';
import { minorOf } from './versions/minorOf.js';
import { oneSpineVersion } from './versions/oneSpineVersion.js';
import { UNVERSIONED } from './versions/pickRuntime.js';
import { planMultipleInstances, spinePointerBases } from './utils/multiInstance.js';
import { AnimationsController } from './controllers/Animations.controller.js';
import { SkinsController } from './controllers/Skins.controller.js';
import { TextsController } from './controllers/Texts.controller.js';
import { ParticlesController } from './controllers/Particles.controller.js';
import { SceneController } from './controllers/Scene.controller.js';
import { SpineController } from './controllers/Spine.controller.js';
import { BoneLayoutController } from './controllers/BoneLayout.controller.js';
import { PointerController } from './controllers/Pointer.controller.js';
import { OrientationController } from './controllers/Orientation.controller.js';
import { LayoutHost } from './LayoutHost.js';

export type SpineLayoutCoreOptions<T extends EngineTypes> = SpineLayoutOptions & {
    engine: Engine<T>;
};

/** The spine the scene is built from, unless the options name another. */
const DEFAULT_ROOT = 'root';

const spineIDOf = (skeletonFile: string): SpineID => skeletonFile.replace(/\.[^.]+$/, '');

/**
 * How one loaded skeleton is turned into an instance — retained per id, so a spine the tree
 * never asked for can still be built later ({@link SpineLayout.createInstance}), and so a
 * template's clones are read from the skeleton rather than copied off the template.
 */
type SpineSource<T extends EngineTypes> = {
    create: () => T['Spine'];
    /** What the source knows about a fresh instance once it is registered: its skins. */
    registered?: (spineID: SpineID, spine: T['Spine']) => void;
};

/**
 * The layout, rendered through whichever engine it is given. It is that engine's own container
 * (see {@link LayoutHost}): {@link SpineLayoutView} is the type to hold one by.
 */
export class SpineLayoutCore<T extends EngineTypes = EngineTypes> extends LayoutHost {
    protected readonly engine: Engine<T>;
    #spines: Map<SpineID, T['Spine']> = new Map();
    /** Every skeleton that was loaded, built or not, by the id it would be registered under. */
    #sources: Map<SpineID, SpineSource<T>> = new Map();
    /** Ids of spines created as multiple instances (e.g. `counter_1`). */
    #multipleInstanceIDs: Set<string> = new Set();
    /** The skeleton each instance was built from, by instance id (`symbol_0_reel_1` -> `symbol`). */
    #instanceSources: Map<SpineID, SpineID> = new Map();
    #animations: AnimationsController<T>;
    #skins: SkinsController<T>;
    #texts: TextsController<T>;
    #particles: ParticlesController<T>;
    #spine: SpineController<T>;
    #scene: SceneController<T>;
    #boneLayout: BoneLayoutController<T>;
    #pointer: PointerController<T>;
    #orientation: OrientationController<T>;
    /** Bumped by every reset, so a build that waited on `prepare` sees the layout moved on. */
    #generation = 0;
    /** Whether this layout `init`ed its sound adapter — then its `destroy` disposes it. */
    #ownsSounds = false;
    private options?: SpineLayoutOptions;

    constructor(options: SpineLayoutCoreOptions<T>) {
        const { engine } = options;
        super(engine as unknown as Engine);

        this.engine = engine;
        this.options = options;

        log.enabled = !!options.debug;
        this.#animations = new AnimationsController(engine, this.#spines);
        this.#animations.soundAdapter = options.sounds || null;
        this.#skins = new SkinsController(engine, this.#spines);
        this.#texts = new TextsController(
            engine,
            this.#spines,
            this.#multipleInstanceIDs,
            this.#animations,
            (spineID) => this.#instanceSources.get(spineID),
        );
        this.#particles = new ParticlesController(engine, this.#spines, this.#multipleInstanceIDs);
        this.#animations.particles = this.#particles;
        this.#spine = new SpineController(engine, this.#spines, this.#animations);
        this.#scene = new SceneController(
            engine,
            this.#spines,
            this.#texts,
            this.#animations,
            this.#spine,
            options,
        );
        this.#boneLayout = new BoneLayoutController(engine, this.#spines);
        this.#pointer = new PointerController(engine, this.#spines, this.view);
        this.#orientation = new OrientationController(this.#animations);

        if (options.manifest) {
            const loading = this.createInstancesFromManifest(options.manifest);

            if (loading instanceof Promise) {
                loading.catch((error) =>
                    console.error('[SpineLayout] Error loading the manifest:', error),
                );
            }
        }
    }

    /** The layout as the engine's container it is. */
    private get view(): T['Container'] {
        return this as unknown as T['Container'];
    }

    // ─── setters / getters ───────────────────────────────────────────────────────

    get spines(): Map<SpineID, T['Spine']> {
        return this.#spines;
    }
    /** Ids of spines created as multiple instances (e.g. `counter_1`, `counter_2`). */
    get multipleInstanceIds(): string[] {
        return [...this.#multipleInstanceIDs];
    }
    get animations(): AnimationsController<T> {
        return this.#animations;
    }
    get skins(): SkinsController<T> {
        return this.#skins;
    }
    get scene(): SceneController<T> {
        return this.#scene;
    }
    get texts(): TextsController<T> {
        return this.#texts;
    }
    get particles(): ParticlesController<T> {
        return this.#particles;
    }
    get spine(): SpineController<T> {
        return this.#spine;
    }
    get boneLayout(): BoneLayoutController<T> {
        return this.#boneLayout;
    }
    get pointer(): PointerController<T> {
        return this.#pointer;
    }
    get orientation(): OrientationController<T> {
        return this.#orientation;
    }

    set textSettings(settings: TextsJson) {
        this.#texts.settings = settings;
    }
    get textSettings(): TextsJson | undefined {
        return this.#texts.settings;
    }

    set particleSettings(settings: ParticlesJson) {
        this.#particles.settings = settings;
    }
    get particleSettings(): ParticlesJson | undefined {
        return this.#particles.settings;
    }

    // TODO: UI
    // get ui(): PixiUI {}

    set debug(value: boolean) {
        if (this.options) this.options.debug = value;
        log.enabled = value;
    }

    get debug(): boolean {
        return log.enabled;
    }

    set speed(value: number) {
        this.#animations.speed = value;
    }
    get speed(): number {
        return this.#animations.speed;
    }

    /**
     * Runs one spine faster or slower than the rest of the layout — a multiplier on
     * {@link speed}. See {@link AnimationsController.setSpineSpeed}.
     */
    setSpineSpeed(spineID: SpineID, value: number) {
        this.#animations.setSpineSpeed(spineID, value);
    }

    // ─── Instance creation ───────────────────────────────────────────────────────

    /**
     * Builds the layout from the skeletons a manifest put in the engine's asset cache — at once,
     * unless the engine loads runtimes lazily (`SpinePort.prepare`): then once they are in, and
     * the promise of that is returned. {@link loadInstancesFromManifest} always returns one.
     */
    createInstancesFromManifest(manifest: ManifestLike, folderName?: string): void | Promise<void> {
        const assets = ManifestParser.getSpineAssets(manifest);

        return this.afterPrepare(this.loadedSkeletons(assets, folderName), () =>
            this.buildFromManifest(manifest, assets, folderName),
        );
    }

    private loadedSkeletons(assets: SpineAssetData[], folderName?: string) {
        return assets.map((asset) => {
            const key = alias(asset.skel, folderName);
            return {
                file: asset.skel,
                skeleton: this.engine.assets.has(key) ? this.engine.assets.get(key) : undefined,
            };
        });
    }

    async loadInstancesFromManifest(manifest: ManifestLike, folderName?: string): Promise<void> {
        await this.createInstancesFromManifest(manifest, folderName);
    }

    /**
     * Builds skeletons loaded after the scene was: art a game fetches once it is playable rather
     * than before. Building the tree passed over every `spine_<id>` slot whose skeleton had not
     * been loaded, so each one arriving here goes into the slots naming it, with everything it
     * embeds, wired like the rest of the scene and posed in its `init`. A skeleton the layout
     * already holds is left alone, so the whole manifest may be passed.
     */
    addInstancesFromManifest(manifest: ManifestLike, folderName?: string): void | Promise<void> {
        const assets = ManifestParser.getSpineAssets(manifest).filter(
            (asset) => !this.#sources.has(spineIDOf(asset.skel)),
        );

        return this.afterPrepare(this.loadedSkeletons(assets, folderName), () =>
            this.grow(this.manifestSources(assets, folderName)),
        );
    }

    /** {@link addInstancesFromManifest}, from skeletons the caller read itself. */
    addInstancesFromDataArray(data: SpineInstanceData<T>[]): void | Promise<void> {
        const late = data.filter((item) => !this.#sources.has(item.name));

        return this.afterPrepare(
            late.map((item) => ({ file: item.name, skeleton: item.skeleton })),
            () => this.grow(this.dataSources(late)),
        );
    }

    /** {@link createInstancesFromManifest}, from skeletons the caller read itself. */
    createInstancesFromDataArray(data: SpineInstanceData<T>[]): void | Promise<void> {
        return this.afterPrepare(
            data.map((item) => ({ file: item.name, skeleton: item.skeleton })),
            () => this.buildFromDataArray(data),
        );
    }

    async loadInstancesFromDataArray(data: SpineInstanceData<T>[]): Promise<void> {
        await this.createInstancesFromDataArray(data);
    }

    /** Builds nothing, and throws `MixedSpineVersionsError`, where the skeletons name two Spine versions. */
    private afterPrepare(
        skeletons: { file: string; skeleton: unknown }[],
        build: () => void,
    ): void | Promise<void> {
        const versions = skeletons
            .filter(({ skeleton }) => skeleton && typeof skeleton === 'object')
            .map(({ file, skeleton }) => ({
                file,
                version: skeletonVersion(skeleton as SkeletonSource),
            }));
        const minor = oneSpineVersion(versions);

        const { spine } = this.engine;
        if (!spine.prepare) return build();

        const unversioned = versions.some(({ version }) => !minorOf(version));
        const minors = [...(minor ? [minor] : []), ...(unversioned ? [UNVERSIONED] : [])];
        const generation = this.#generation;

        return spine.prepare(minors).then(() => {
            if (generation === this.#generation) build();
        });
    }

    private buildFromManifest(
        manifest: ManifestLike,
        assets: SpineAssetData[],
        folderName?: string,
    ) {
        this.openRegistryLogs();

        const rootID = this.build(this.manifestSources(assets, folderName));

        this.closeRegistryLogs();

        this.#mount(rootID);

        const adapter = this.#animations.soundAdapter;
        if (adapter?.init) {
            adapter.init(manifest);
            this.#ownsSounds = !this.options?.sharedSounds;
        }

        this.#animations.playState('init');
        this.#animations.playByName('init');
        this.#orientation.attach();
    }

    private manifestSources(assets: SpineAssetData[], folderName?: string) {
        const sources = new Map<SpineID, SpineSource<T>>();

        assets.forEach((asset) => {
            sources.set(spineIDOf(asset.skel), {
                create: () => this.spineFromAsset(asset, folderName),
            });
        });

        return sources;
    }

    private dataSources(data: SpineInstanceData<T>[]) {
        const sources = new Map<SpineID, SpineSource<T>>();

        data.forEach((item) => {
            sources.set(item.name, {
                create: () =>
                    this.engine.spine.create(
                        this.engine.spine.readSkeleton(
                            item.skeleton,
                            item.atlasText,
                            item.textures,
                            {
                                file: item.name,
                            },
                        ),
                    ),
                registered: (spineID, spine) => this.registerDataSkins(spineID, spine, item),
            });
        });

        return sources;
    }

    private buildFromDataArray(data: SpineInstanceData<T>[]) {
        this.openRegistryLogs();

        const rootID = this.build(this.dataSources(data));

        this.closeRegistryLogs();

        this.#mount(rootID);

        this.#animations.playState('init');
        this.#animations.playByName('init');
        this.#orientation.attach();
    }

    /**
     * Creates a spine the tree does not reach, and everything that one embeds in turn.
     *
     * Building starts at the root and follows the `spine_<id>` slots down, so a skeleton that
     * was loaded but is embedded nowhere is never instanced. This is the way to one anyway: a
     * spine positioned by the game rather than by a slot, a popup the layout never names. It is
     * registered and wired like any other — nested children, texts, buttons — but it is given
     * no place on screen, since nothing named one: attach it with `scene.addSlotChild()`, or
     * `addChild()` it into the layout. Nor is anything played — the tree's `init` ran when the
     * tree was built — so pose it with `animations.play(spineID, 'init')` if it needs it. The
     * screen is the exception: the orientation state is played again once this frame is over,
     * so an instance that authors `state_portrait/` or `state_landscape/` is posed for the
     * screen it was built on rather than waiting for the next turn of it.
     *
     * @returns the instance, already-built ones included, or `undefined` when no skeleton by
     * that name was loaded.
     */
    createInstance(spineID: SpineID): T['Spine'] | undefined {
        const existing = this.#spines.get(spineID);

        if (existing) return existing;

        if (!this.#sources.has(spineID)) {
            console.error(
                `[SpineLayout] Cannot create "${spineID}": no skeleton by that name was loaded`,
            );
            return undefined;
        }

        this.openRegistryLogs();

        const built = this.multiplyInstances(this.buildTree(spineID));

        this.closeRegistryLogs();

        this.#wire(built);

        return this.#spines.get(spineID);
    }

    /** {@link addInstancesFromManifest}'s build: the new sources, into the slots waiting for them. */
    private grow(sources: Map<SpineID, SpineSource<T>>) {
        if (sources.size === 0) return;

        const standing = [...this.#spines];

        sources.forEach((source, spineID) => this.#sources.set(spineID, source));

        this.openRegistryLogs();

        const built = new Set<SpineID>();
        const placements: { parentID: SpineID; slot: string; childID: SpineID }[] = [];

        standing.forEach(([parentID, parent]) => {
            parent.state.data.skeletonData.slots.forEach((slot) => {
                spinePointerBases(slot.name, (id) => this.#sources.has(id))
                    .filter((base) => sources.has(base))
                    .forEach((base) => {
                        const shared = this.#spines.has(base);
                        const childID = shared ? `${base}_${parentID}` : base;

                        if (this.#spines.has(childID)) return;
                        if (shared) this.#multipleInstanceIDs.add(childID);

                        this.buildTree(childID, base).forEach((id) => built.add(id));
                        if (!this.skipsAttaching(slot.name)) {
                            placements.push({ parentID, slot: slot.name, childID });
                        }
                    });
            });
        });

        const ids = this.multiplyInstances(built);

        this.closeRegistryLogs();

        placements.forEach(({ parentID, slot, childID }) => {
            const child = this.#spines.get(childID);

            if (child) this.engine.spine.attachSlotObject(this.#spines.get(parentID)!, slot, child);
        });

        this.#wire(ids);
        this.#scene.syncSlotObjectsWithDrawOrder(new Set(placements.map((p) => p.parentID)));

        ids.forEach((spineID) => void this.#animations.playByName('init', false, spineID));
    }

    private skipsAttaching(slotName: string): boolean {
        return (
            this.options?.skipAttachingSpinesPatterns?.some((pattern) =>
                slotName.startsWith(`spine_${pattern}`),
            ) ?? false
        );
    }

    /** Everything a freshly built set of spines needs from the scene: what {@link #mount} does for the tree. */
    #wire(built: Set<SpineID>) {
        this.#texts.loadSettings();
        this.#particles.loadSettings();
        this.#scene.attachBones(built);
        this.#scene.attachLayers(built);
        this.#scene.attachTexts(built);
        this.#particles.attach(built);
        this.#scene.activateButtonBones(built);
        this.#scene.syncSlotObjectsWithDrawOrder(built);
        this.#pointer.attach();
        this.#orientation.attach();
        // bone layout rules that were waiting for one of these spines take hold now
        try {
            this.#boneLayout.refresh();
        } catch (e) {
            console.error('[SpineLayout] Bone layout rules for the new spines were rejected:', e);
        }
    }

    /**
     * Builds the scene from its root: the root spine itself, then every spine a `spine_<id>`
     * slot beneath it asks for, down the whole tree. What no slot points at stays unbuilt.
     *
     * With no root to start from there is no tree either, so every loaded skeleton is built and
     * each one nothing embedded is rooted in the layout — what the layout did before it had a
     * root, kept for a project whose entry point is not named yet.
     *
     * @returns the id the scene is rooted at, or `undefined` when there was no root to build.
     */
    private build(sources: Map<SpineID, SpineSource<T>>): SpineID | undefined {
        this.#sources = sources;

        const rootID = this.options?.root ?? DEFAULT_ROOT;

        if (sources.has(rootID)) {
            this.multiplyInstances(this.buildTree(rootID));
            return rootID;
        }

        console.warn(
            `[SpineLayout] No root spine "${rootID}" among ${[...sources.keys()].join(', ')} — ` +
                'building every skeleton instead. Name the entry point in the layout options ' +
                '(`{ root: "…" }`) to build only what it embeds.',
        );

        sources.forEach((_, spineID) => this.instantiate(spineID));
        this.multiplyInstances();

        return undefined;
    }

    /**
     * Builds `rootID` and everything the tree beneath it embeds, breadth-first: a spine's slots
     * are read once it exists, and each `spine_<id>` among them names the next spine to build.
     *
     * A pointer at a pool (`spine_symbol0`) builds the template it is cloned from; the clones
     * themselves are {@link multiplyInstances}' work, once the tree is known and the parents
     * carrying those slots are all final.
     *
     * Nothing already built is built again — which only comes up for a tree grown later
     * ({@link createInstance}), where a spine that is already standing in the scene keeps its
     * place and the newcomer pointing at it gets a copy of its own.
     *
     * @returns the ids built, `rootID` included.
     */
    private buildTree(rootID: SpineID, rootBaseID: SpineID = rootID): Set<SpineID> {
        const built = new Set<SpineID>();
        const queue: { spineID: SpineID; baseID: SpineID }[] = [
            { spineID: rootID, baseID: rootBaseID },
        ];

        while (queue.length) {
            const { spineID, baseID } = queue.shift()!;

            if (built.has(spineID)) continue;
            built.add(spineID);

            const spine = this.instantiate(spineID, baseID);
            if (!spine) continue;

            spine.state.data.skeletonData.slots.forEach((slot) => {
                spinePointerBases(slot.name, (id) => this.#sources.has(id)).forEach((base) => {
                    // A spine can only live in one slot, so a pointer at one that is already
                    // embedded gets an instance of its own — under the `<child>_<parent>` name
                    // a child shared by several parents is given anyway.
                    const shared = !!this.#spines.get(base)?.parent;
                    const childID = shared ? `${base}_${spineID}` : base;

                    if (built.has(childID) || this.#spines.has(childID)) return;
                    if (shared) this.#multipleInstanceIDs.add(childID);

                    queue.push({ spineID: childID, baseID: base });
                });
            });
        }

        return built;
    }

    /** Builds one instance from its source and registers it under `spineID`. */
    private instantiate(spineID: SpineID, baseID: SpineID = spineID): T['Spine'] | undefined {
        const source = this.#sources.get(baseID);

        if (!source) return undefined;

        try {
            const spine = source.create();

            this.addSpineInstance(spineID, spine);
            if (baseID !== spineID) this.#instanceSources.set(spineID, baseID);
            source.registered?.(spineID, spine);

            return spine;
        } catch (e) {
            if (e instanceof UnsupportedSpineVersionError) {
                console.warn(`[SpineLayout] Skipped spine "${spineID}": ${e.message}`);
            } else {
                console.error(`[SpineLayout] Error loading spine "${spineID}":`, e);
            }
            return undefined;
        }
    }

    /** Registers the skins a raw-data skeleton exported, and applies its default one. */
    private registerDataSkins(spineID: SpineID, spine: T['Spine'], data: SpineInstanceData<T>) {
        skinsOf(data.skeleton).forEach((skin) => {
            const defaultSkin =
                spine.skeleton.data.findSkin('default') ?? spine.skeleton.data.findSkin('basic');
            if (defaultSkin) this.#skins.applyBySpineID(spineID, defaultSkin.name);
            this.#skins.registerSkin(spineID, skin.name);
        });
    }

    /** Creates a Spine instance from a manifest asset entry. */
    private spineFromAsset(asset: SpineAssetData, folderName?: string): T['Spine'] {
        const skeleton = alias(asset.skel, folderName);
        const atlas = asset.atlas ? alias(asset.atlas, folderName) : undefined;

        return this.engine.spine.create(this.engine.spine.readSkeletonFromAssets(skeleton, atlas));
    }

    /**
     * Expands spines that act as multiple-instance templates into their full instance set (see
     * {@link planMultipleInstances} for the supported pointer conventions). Each planned base is
     * removed and replaced by its instances, which are tracked in {@link #multipleInstanceIDs}
     * and built from the base's own source.
     *
     * @param built the ids to plan over — the spines a build just produced. Omit for the whole
     * registry.
     * @returns those ids as the registry now holds them: an expanded base swapped for its
     * instances.
     */
    private multiplyInstances(built?: Set<SpineID>): Set<SpineID> {
        const ids = built ?? new Set(this.#spines.keys());
        const bases = [...this.#spines.entries()]
            .filter(([id]) => ids.has(id))
            .map(([id, spine]) => ({
                id,
                slots: spine.state.data.skeletonData.slots.map((slot) => slot.name),
            }));

        planMultipleInstances(bases).forEach(({ baseID, instanceIDs }) => {
            if (!this.#sources.has(baseID)) return;

            this.removeSpineInstance(baseID);
            ids.delete(baseID);

            instanceIDs.forEach((instanceID) => {
                this.#multipleInstanceIDs.add(instanceID);
                ids.add(instanceID);
                this.instantiate(instanceID, baseID);
            });
        });

        return ids;
    }

    private addSpineInstance(spineID: string, spine: T['Spine']) {
        if (this.#spines.has(spineID)) {
            this.#particles.detachSpine(spineID);
            this.#spines.get(spineID)?.destroy({ children: true });
            this.#spines.delete(spineID);
        }

        this.#spines.set(spineID, spine);
        // the instance carries its id (pixi's `label`, v4's `name`), so a spine handed on
        // without it — a slot child, a debugger's tree — still says which one it is
        this.engine.display.setLabel(spine, spineID);
        this.#animations.registerSpine(spineID, spine);
        this.onSpineRegistered(spineID, spine);
    }

    private removeSpineInstance(spineID: string) {
        const spine = this.#spines.get(spineID);
        if (!spine) return;

        this.#particles.detachSpine(spineID);
        spine.destroy({ children: true });
        this.#spines.delete(spineID);
        this.#animations.unregisterSpine(spineID);
    }

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    protected onSpineRegistered(_spineID: string, _spine: T['Spine']) {}

    /**
     * Registration is done — flush its tables before anything is played, so the console reads in
     * load order (what was registered, then what `init` did with it) instead of showing
     * `Play State [init]` above the registries it was built from.
     */
    private openRegistryLogs() {
        log.open(LOG.SPINES);
        log.open(LOG.STATES);
        log.open(LOG.EVENTS);
        log.open(LOG.SPINE_EVENTS);
    }

    private closeRegistryLogs() {
        log.close(LOG.SPINES);
        log.close(LOG.STATES);
        log.close(LOG.EVENTS);
        log.close(LOG.SPINE_EVENTS);
    }

    #mount(rootID?: SpineID) {
        this.#texts.loadSettings();
        this.#particles.loadSettings();
        this.#scene.attachBones();
        this.layoutChildren(rootID).forEach((spine) => this.view.addChild(spine));
        this.#scene.attachLayers();
        this.#scene.attachTexts();
        this.#particles.attach();
        this.#scene.activateButtonBones();
        this.#scene.syncSlotObjectsWithDrawOrder();
        this.#pointer.attach();
    }

    /**
     * What the layout container itself holds: the root, the one spine the scene hangs from.
     *
     * A spine the tree embeds is a child of the spine embedding it, not of the layout — even
     * one whose slot `skipAttachingSpinesPatterns` held back, which is built and left for the
     * game to place. Without a root, every spine nothing embedded is one.
     */
    private layoutChildren(rootID?: SpineID): T['Spine'][] {
        if (!rootID) return [...this.#spines.values()].filter((spine) => !spine.parent);

        const root = this.#spines.get(rootID);

        return root ? [root] : [];
    }

    // ─── Lifecycle ───────────────────────────────────────────────────────────────

    /**
     * Takes the scene down and leaves the layout empty, ready to build again.
     *
     * Everything the layout made goes with the spines — text nodes and their textures, button
     * overlays, particle containers, the listeners on all of them — which is why the spines are
     * destroyed *with* their children. What the game hung on them through `addSlotChild` is
     * handed back first, detached and intact (see `SceneController.addSlotChild`).
     *
     * The game's `animations.addEventListener` subscriptions go with the rest unless
     * `keepListeners` is set — a scene rebuilt in place keeps firing at the same subscribers.
     */
    reset(options?: ResetOptions) {
        this.#generation++;

        // the game's own slot children come off whole, and the emitters detach their containers,
        // while the spines they hang off still exist
        this.#scene.clear();
        this.#particles.clear();
        this.#boneLayout.clear();
        this.#pointer.clear();
        this.#texts.clear();
        this.#animations.clear(options);
        this.#skins.clear();
        this.#orientation.clear();

        // A nested spine is a child of the spine embedding it, and a destroyed `Spine` cannot be
        // destroyed again: every spine is lifted out of its parent first, so each is destroyed
        // exactly once, as a tree of only what it owns.
        this.#spines.forEach((spine) => this.engine.display.removeFromParent(spine));
        this.#spines.forEach((spine) => spine.destroy({ children: true }));
        this.#spines.clear();
        this.#sources.clear();
        this.#multipleInstanceIDs.clear();
        this.#instanceSources.clear();

        this.view.removeChildren();
        log.clear();
    }

    /**
     * {@link reset}, then the layout itself. The sound adapter is disposed too when this layout
     * was the one to `init` it — a layout built from a manifest — so a page that mounts and
     * unmounts a layout does not keep every sound it ever played (every `Howl`, for the
     * built-in player).
     */
    destroy() {
        this.reset();

        if (this.#ownsSounds) {
            this.#animations.soundAdapter?.dispose?.();
            this.#ownsSounds = false;
        }

        this.destroyHost();
    }

    // ─── deprecated methods ──────────────────────────────────────────────────────

    // ─── Spine registry ──────────────────────────────────────────────────────────

    getSpines(): Map<SpineID, T['Spine']> {
        return this.#spines;
    }
    getSpine(spineID: string): T['Spine'] | undefined {
        return this.#spines.get(spineID);
    }
    getSpineByID(spineID: string): T['Spine'] | undefined {
        return this.#spines.get(spineID);
    }
    getSpinesByNamePattern(pattern: string, options?: { not?: string[] }): Map<string, T['Spine']> {
        return this.#spine.getSpinesByNamePattern(pattern, options);
    }

    // ─── Animation queries ───────────────────────────────────────────────────────

    /** @deprecated Use `animations.getAll()` instead. */
    getAnimations(): string[] {
        return this.#animations.getAll();
    }
    /** @deprecated Use `animations.getStates()` instead. */
    getAnimationsStates(): string[] {
        return this.#animations.getStates();
    }
    /** @deprecated Use `animations.getEvents()` instead. */
    getAnimationsEvents(): string[] {
        return this.#animations.getEvents();
    }
    /** @deprecated Use `animations.getActive()` instead. */
    getActiveAnimations(): string[] {
        return this.#animations.getActive();
    }
    /** @deprecated Use `animations.getLooping()` instead. */
    getLoopingAnimations(): string[] {
        return this.#animations.getLooping();
    }

    // ─── Animation playback ──────────────────────────────────────────────────────

    /** @deprecated Use `animations.playState()` instead. */
    async playState(stateName: string) {
        return this.#animations.playState(stateName);
    }
    /** @deprecated Use `animations.playEvent()` instead. */
    async playEvent(eventName: string, spineID: string) {
        return this.#animations.playEvent(eventName, spineID);
    }
    /** @deprecated Use `animations.playByName()` instead. */
    async playAnimationByName(animationName: string, playSolo = false) {
        return this.#animations.playByName(animationName, playSolo);
    }
    /** @deprecated Use `animations.play()` instead. */
    async playInstanceAnimation(spineID: string, animation: string, playSolo = false) {
        return this.#animations.play(spineID, animation, playSolo);
    }
    /** @deprecated Use `animations.playSolo()` instead. */
    async playSolo(animationName: string) {
        return this.#animations.playSolo(animationName);
    }
    /** @deprecated Use `animations.playInstanceAnimationLastFrame()` instead. */
    async playInstanceAnimationLastFrame(spineID: string, animation: string, playSolo = false) {
        return this.#animations.playLastFrame(spineID, animation, playSolo);
    }
    /** @deprecated Use `animations.stopAnimation()` instead. */
    stopAnimation(spineID: string, animation: string) {
        this.#animations.stop(spineID, animation);
    }
    /** @deprecated Use `animations.stopAll()` instead. */
    stopAll() {
        this.#animations.stopAll();
    }
    /** @deprecated Use `animations.stopAllBySpineID()` instead. */
    stopAllBySpineID(spineID: string) {
        this.#animations.stopAllForSpine(spineID);
    }
    /** @deprecated Use `animations.pauseState()` instead. */
    pauseState(stateName: string) {
        this.#animations.pauseState(stateName);
    }
    /** @deprecated Use `animations.stopState()` instead. */
    stopState(stateName: string, resetPose = true) {
        this.#animations.stopState(stateName, resetPose);
    }
    /** @deprecated Use `animations.pauseSpineByID()` instead. */
    pauseSpineByID(spineID: string) {
        this.#animations.pauseBySpineID(spineID);
    }
    /** @deprecated Use `animations.pauseAnimation()` instead. */
    pauseAnimation(spineID: string, animation: string) {
        this.#animations.pause(spineID, animation);
    }
    /** @deprecated Use `animations.resetAnimation()` instead. */
    resetAnimation(spineID: string, animation: string) {
        this.#animations.reset(spineID, animation);
    }
    /** @deprecated Use `animations.addEventListener()` instead. */
    addEventListener(event: string, fn: (event: unknown) => void) {
        this.#animations.addEventListener(event, fn);
    }

    // ─── Skin management ─────────────────────────────────────────────────────────

    /** @deprecated Use `skins.getAll()` instead. */
    getAllSkins(): Set<string> {
        return this.#skins.getAll();
    }
    /** @deprecated Use `skins.apply()` instead. */
    applySkin(skin: string) {
        this.#skins.apply(skin);
    }
    /** @deprecated Use `skins.applyBySpineID()` instead. */
    applySpineSkin(spineID: string, skinName: string) {
        this.#skins.applyBySpineID(spineID, skinName);
    }
    /** @deprecated Use `skins.getSpineSkinsBySkinID()` instead. */
    getSpineSkins(skinID: string): string[] {
        return this.#skins.getSpineSkinsBySkinID(skinID);
    }

    // ─── Text management ─────────────────────────────────────────────────────────

    /** @deprecated Use `texts.getInstances()` instead. */
    getTextInstances(): Map<SpineID, T['Text'] | T['BitmapText']> {
        return this.#texts.getInstances();
    }
    /** @deprecated Use `texts.getBitmapInstances()` instead. */
    getBitmapTextInstances(): Map<SpineID, T['BitmapText']> {
        return this.#texts.getBitmapInstances();
    }
    /** @deprecated Use `texts.getBySpine()` instead. */
    getTextsBySpine(): Map<string, string[]> {
        return this.#texts.getBySpine();
    }
    /** @deprecated Use `texts.getVal()` instead. */
    getTextVal(textID: string): string | undefined {
        return this.#texts.getVal(textID);
    }
    /** @deprecated Use `texts.set()` instead. */
    async setText(
        boneName: string,
        text: string,
        options: boolean | TextSetOptions = false,
        duration = 0,
    ) {
        await this.#texts.set(boneName, text, options, duration);
    }
    /** @deprecated Use `texts.setOffset()` instead. */
    setTextOffset(boneName: string, offset: { x: number; y: number }) {
        this.#texts.setOffset(boneName, offset);
    }
    /** @deprecated Use `texts.setMaxWidth()` instead. */
    setTextMaxWidth(boneName: string, maxWidth: number) {
        this.#texts.setMaxWidth(boneName, maxWidth);
    }
    /** @deprecated Use `texts.setStyle()` instead. */
    setTextStyle(boneName: string, style: TextStyleOf<T>) {
        this.#texts.setStyle(boneName, style);
    }
    /** @deprecated Use `texts.setBySpineID()` instead. */
    setSlotTextBySpineID(spineID: string, slotName: string, text: T['Text'] | T['BitmapText']) {
        this.#texts.addTextToSlot(spineID, slotName, text);
    }

    // ─── Spine management ─────────────────────────────────────────────────────────

    /** @deprecated Use `SpineController.getBonesByNamePattern()` directly instead. */
    getBonesByNamePattern(pattern: string): BoneDataOf<T>[] {
        return this.#spine.getBonesByNamePattern(pattern);
    }
    /** @deprecated Use `SpineController.getSlotsByNamePattern()` directly instead. */
    getSlotsByNamePattern(pattern: string): SlotDataOf<T>[] {
        return this.#spine.getSlotsByNamePattern(pattern);
    }
    /** @deprecated Use `SpineController.getSlotByName()` directly instead. */
    getSlotByName(name: string): SlotOf<T> | undefined {
        return this.#spine.getSlotByName(name);
    }
    /** @deprecated Use `SpineController.getBoneGlobalPosition()` directly instead. */
    getSpineBoneGlobalPosition(spineID: string, boneName: string): PointLike | undefined {
        return this.#spine.getBoneGlobalPosition(spineID, boneName);
    }
    /** @deprecated Use `SpineController.getBonesGlobalPositionsByNamePattern()` directly instead. */
    getBonesGlobalPositionsByNamePattern(pattern: string): Record<string, PointLike> {
        return this.#spine.getBonesGlobalPositionsByNamePattern(pattern);
    }
    /** @deprecated Use `SpineController.getSlotsGlobalPositionsByNamePattern()` directly instead. */
    getSlotsGlobalPositionsByNamePattern(pattern: string): Record<string, PointLike> {
        return this.#spine.getSlotsGlobalPositionsByNamePattern(pattern);
    }
    /** @deprecated Use `SpineController.getSlotTexture()` directly instead. */
    getSpineSlotTexture(spineName: string, slotName: string): T['Texture'] | null {
        return this.#spine.getSlotTexture(spineName, slotName);
    }

    // ─── Manual slot/child wiring ────────────────────────────────────────────────

    /** @deprecated Use `scene.addSlotChild()` instead. */
    addSlotChild(spineID: string, slotName: string, child: T['Container']) {
        this.#scene.addSlotChild(spineID, slotName, child);
    }

    /** @deprecated Use `spine.clone()` instead. */
    cloneSpine(spine: T['Spine'], newSpineID: string): T['Spine'] {
        return this.#spine.clone(spine, newSpineID);
    }

    /**
     * Detaches what hangs off a spine slot — or the given container, wherever it hangs — without
     * destroying it: the way a game takes an `addSlotChild` object back by hand.
     */
    removeSlotAttachments(
        spineID: string,
        slotOrContainer: number | string | SlotOf<T> | T['Container'],
    ) {
        const spine = this.#spines.get(spineID);
        if (!spine) {
            console.error(`Spine ${spineID} not found`);
            return;
        }

        const slots = spine.skeleton.slots;
        const target =
            typeof slotOrContainer === 'number'
                ? slots[slotOrContainer]?.data.name
                : slots.includes(slotOrContainer as SlotOf<T>)
                ? (slotOrContainer as SlotOf<T>).data.name
                : (slotOrContainer as string | T['Container']);

        if (target !== undefined) this.#scene.removeSlotChild(spine, target);
    }
}

/** The layout as it is held: the core and the engine's container in one. */
export type SpineLayoutView<T extends EngineTypes = EngineTypes> = SpineLayoutCore<T> &
    T['Container'];

/** The skins a skeleton exported. A skeleton that attaches no image carries no `skins` key. */
function skinsOf(skeleton: SkeletonSource): { name: string }[] {
    if (isBinarySkeleton(skeleton)) return [];

    const skins = skeleton.skins ?? [];
    return Array.isArray(skins) ? skins : Object.keys(skins).map((name) => ({ name }));
}

function alias(filename: string, folderName?: string): string {
    return folderName ? `${folderName}/${filename}` : filename;
}
