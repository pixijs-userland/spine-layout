import type { BonePose, Engine, EngineTypes, PointLike, RectLike } from '../../engine/Engine.js';
import type { BoneLike, SlotLike } from '../../engine/runtime.js';
import type { Orientation, SpineID } from '../config/types.js';
import type {
    BoneLayoutBinding,
    BoneLayoutBounds,
    BoneLayoutLength,
    BoneLayoutOptions,
    BoneLayoutSettings,
} from '../config/boneLayout.js';
import {
    coverScale,
    fitFactor,
    fitReference,
    referenceGeometry,
    transformedBounds,
} from '../utils/boneLayoutMath.js';
export type {
    BoneLayoutBinding,
    BoneLayoutOptions,
    BoneLayoutSettings,
} from '../config/boneLayout.js';

type Binding = {
    name: string;
    bone: BoneLike;
    pose: BonePose;
    setup: PointLike;
    options: BoneLayoutOptions;
    bounds?: RectLike;
    clampBounds?: RectLike;
    slot?: SlotLike;
    factor: number;
    active: boolean;
    saved?: { x: number; y: number; scaleX: number; scaleY: number };
    result?: { x: number; y: number; scaleX: number; scaleY: number };
};
type SpineBindings = { bones: Map<string, Binding>; unhook: () => void };

const keyOf = (entry: { spine: string; bone: string }) => `${entry.spine}/${entry.bone}`;

const KNOWN_OPTIONS = new Set([
    'spine',
    'bone',
    'enabled',
    'referenceHeight',
    'referenceWidth',
    'maxWidth',
    'offset',
    'maxHeight',
    'referenceBounds',
    'fit',
    'referencePose',
    'align',
    'pivot',
    'region',
    'above',
    'maxScale',
    'shrink',
    'spanAbove',
    'coverFallback',
    'viewport',
    'minScale',
    'anchor',
    'when',
    'follow',
]);

/** The sibling bones a binding is placed or capped by: they must be bound before it. */
const dependenciesOf = (entry: BoneLayoutBinding) => [
    ...(entry.follow?.sources ?? []),
    ...(entry.above ? [entry.above] : []),
    ...(entry.offset?.scaleWith ? [entry.offset.scaleWith] : []),
    ...(typeof entry.maxScale === 'object' ? [entry.maxScale.bone] : []),
];

/** Responsive bone poses, composed between animation application and world transforms. */
export class BoneLayoutController<T extends EngineTypes = EngineTypes> {
    private bindings = new Map<SpineID, SpineBindings>();
    private viewports = new Map<string, RectLike>();
    private height = 0;
    /** The document {@link configure} was given, resolved again as orientation and spines change. */
    private settings?: BoneLayoutSettings;
    /** The bindings bound from {@link settings}, by `spine/bone`, with the options they were bound with. */
    private configured = new Map<string, { spine: SpineID; bone: string; options: string }>();
    /** Configured rules taken off with {@link remove}: they stay off until the next {@link configure}. */
    private removed = new Set<string>();
    /** The orientation the configured rules were last bound for. */
    private resolvedFor?: Orientation;
    /** The orientation {@link setOrientation} named; the game viewport's shape decides without one. */
    private explicitOrientation?: Orientation;

    constructor(
        private engine: Engine<T>,
        private spines: Map<SpineID, T['Spine']>,
    ) {}

    /**
     * Replaces every binding with the document's. The document is kept: its rules are resolved
     * for the current orientation (`orientations` overrides, `clamp.orientation`) and resolved
     * again when the orientation turns. A rule whose spine is not registered yet (nor the spine
     * its bounds measure), and every rule depending on one, waits in {@link pending} and is bound
     * by {@link refresh} once that spine exists. Everything that can be checked is checked before
     * the current scene is disturbed.
     */
    configure(settings: BoneLayoutSettings): void {
        this.validateStructure(settings);
        const orientation = this.orientation();
        const { entries, waiting } = this.resolve(settings, orientation, new Set());
        this.validateBindings(entries, entries);
        this.validateWaiting(waiting);
        this.clearBindings();
        this.configured.clear();
        this.removed.clear();
        this.settings = JSON.parse(JSON.stringify(settings)) as BoneLayoutSettings;
        this.bindEntries(entries);
        this.resolvedFor = orientation;
    }

    /**
     * Checks a candidate document without replacing bindings: its shape, and every rule that
     * could be bound now (rules waiting for an unregistered spine are checked when it arrives).
     */
    validateSettings(settings: BoneLayoutSettings): void {
        this.validateStructure(settings);
        const { entries, waiting } = this.resolve(settings, this.orientation(), new Set());
        this.validateBindings(entries, entries);
        this.validateWaiting(waiting);
    }

    /**
     * The orientation the document's rules are resolved for. A game whose own UI decides
     * portrait/landscape names it here; with none named (`undefined`), the shape of the `game`
     * viewport decides. Rebinds the configured rules when the orientation they depend on turns.
     */
    setOrientation(orientation: Orientation | undefined): void {
        if (orientation !== undefined && orientation !== 'portrait' && orientation !== 'landscape')
            throw new Error(`Bone layout orientation must be "portrait" or "landscape"`);
        this.explicitOrientation = orientation;
        this.sync();
    }

    /**
     * Binds the configured rules that were waiting for a spine which is now registered, without
     * touching the bindings already standing (their animation, pose and measured bounds carry
     * on). Call it once new spines stand in the pose their rules should measure (after `init`
     * or the replayed states have been applied); {@link setOrientation} and the `game`
     * {@link setViewport} do the same.
     */
    refresh(): void {
        this.sync();
    }

    /** The configured rules (`spine/bone`) waiting for a spine that is not registered yet. */
    get pending(): string[] {
        return this.settings
            ? this.resolve(this.settings, this.orientation(), this.removed).waiting.map(keyOf)
            : [];
    }

    /**
     * Brings the bindings up to date with the configured document, orientation and spines. When
     * the orientation a document depends on turns, every configured rule is rebound and its
     * bounds measured again in the new orientation's pose. Otherwise rules that left are taken
     * off, new or changed ones are bound, and standing ones keep their measured bounds. Nothing
     * is touched unless every rule about to be bound passes its checks.
     */
    private sync(): void {
        const settings = this.settings;
        if (!settings) return;
        const orientation = this.orientation();
        const { entries, waiting } = this.resolve(settings, orientation, this.removed);
        this.validateWaiting(waiting);
        const turned = orientation !== this.resolvedFor && this.dependsOnOrientation(settings);
        const wanted = new Set(entries.map(keyOf));
        const fresh = turned
            ? entries
            : entries.filter(
                  (entry) => this.configured.get(keyOf(entry))?.options !== JSON.stringify(entry),
              );
        const leaving = [...this.configured].filter(([key]) => turned || !wanted.has(key));
        if (fresh.length || leaving.length) {
            this.validateBindings(entries, fresh);
            for (const [, { spine, bone }] of leaving) this.remove(spine, bone, false);
            this.bindEntries(fresh);
        }
        // only once bound: a failed turn is attempted again on the next sync
        this.resolvedFor = orientation;
    }

    /** Whether resolving the document for another orientation can give other rules. */
    private dependsOnOrientation(settings: BoneLayoutSettings): boolean {
        return (
            !!settings.orientations?.portrait?.length ||
            !!settings.orientations?.landscape?.length ||
            settings.bindings.some((entry) => entry.follow?.clamp?.orientation)
        );
    }

    private bindEntries(entries: BoneLayoutBinding[]): void {
        for (const entry of entries) {
            const { spine, bone, ...options } = entry;
            this.set(spine, bone, options);
            this.configured.set(keyOf(entry), { spine, bone, options: JSON.stringify(entry) });
        }
    }

    /**
     * The document's rules for an orientation: each binding replaced by its orientation override,
     * a clamp meant for another orientation dropped, then split into the rules that can be bound
     * now and the ones waiting for an unregistered spine (with everything depending on them).
     */
    private resolve(
        settings: BoneLayoutSettings,
        orientation: Orientation | undefined,
        removed: Set<string>,
    ): { entries: BoneLayoutBinding[]; waiting: BoneLayoutBinding[] } {
        const overrides = (orientation && settings.orientations?.[orientation]) || [];
        const kept = settings.bindings.filter((binding) => !removed.has(keyOf(binding)));
        const merged = kept.map((binding) => {
            const entry = overrides.find((item) => keyOf(item) === keyOf(binding)) ?? binding;
            const clamp = entry.follow?.clamp;
            if (!clamp?.orientation || clamp.orientation === orientation) return entry;
            const follow = { ...entry.follow! };
            delete follow.clamp;
            return { ...entry, follow };
        });
        const unregistered = (bounds?: BoneLayoutBounds) =>
            !!bounds && 'spine' in bounds && !this.spines.has(bounds.spine);
        const waiting = new Set(
            merged
                .filter(
                    (entry) =>
                        !this.spines.has(entry.spine) ||
                        unregistered(entry.referenceBounds) ||
                        unregistered(entry.follow?.clamp?.referenceBounds),
                )
                .map(keyOf),
        );
        for (let grown = true; grown; ) {
            grown = false;
            for (const entry of merged) {
                if (waiting.has(keyOf(entry))) continue;
                if (dependenciesOf(entry).some((bone) => waiting.has(`${entry.spine}/${bone}`))) {
                    waiting.add(keyOf(entry));
                    grown = true;
                }
            }
        }
        return {
            entries: merged.filter((entry) => !waiting.has(keyOf(entry))),
            waiting: merged.filter((entry) => waiting.has(keyOf(entry))),
        };
    }

    /** The document's shape, independent of which spines are registered. */
    private validateStructure(settings: BoneLayoutSettings): void {
        if (settings?.version !== 1 || !Array.isArray(settings.bindings)) {
            throw new Error('Bone layout settings require version 1 and a bindings array');
        }
        const checkRule = (entry: BoneLayoutBinding, where: string) => {
            if (typeof entry !== 'object' || entry === null)
                throw new Error(`Bone layout ${where} rule must be an object`);
            if (typeof entry.spine !== 'string' || !entry.spine)
                throw new Error(`Bone layout ${where} rule requires a spine`);
            if (typeof entry.bone !== 'string' || !entry.bone)
                throw new Error(`Bone layout ${where} rule requires a bone`);
            for (const key of Object.keys(entry)) {
                if (!KNOWN_OPTIONS.has(key))
                    throw new Error(`Unknown bone layout option "${key}" in ${keyOf(entry)}`);
            }
            const { spine, bone, ...options } = entry;
            this.validate(spine, bone, options, false);
        };
        const keys = new Set<string>();
        for (const entry of settings.bindings) {
            checkRule(entry, 'binding');
            if (keys.has(keyOf(entry)))
                throw new Error(`Duplicate bone layout binding: ${keyOf(entry)}`);
            keys.add(keyOf(entry));
        }
        const { orientations } = settings;
        if (orientations === undefined) return;
        if (
            typeof orientations !== 'object' ||
            orientations === null ||
            Array.isArray(orientations)
        )
            throw new Error('Bone layout orientations must be an object');
        for (const [orientation, overrides] of Object.entries(orientations)) {
            if (orientation !== 'portrait' && orientation !== 'landscape')
                throw new Error(`Unknown bone layout orientation "${orientation}"`);
            if (!Array.isArray(overrides))
                throw new Error(`Bone layout orientations.${orientation} must be an array`);
            const seen = new Set<string>();
            for (const entry of overrides as BoneLayoutBinding[]) {
                checkRule(entry, orientation);
                const key = keyOf(entry);
                if (seen.has(key))
                    throw new Error(`Duplicate bone layout ${orientation} override: ${key}`);
                seen.add(key);
                if (!keys.has(key))
                    throw new Error(`Bone layout ${orientation} override has no binding: ${key}`);
            }
        }
    }

    /**
     * Checks rules that are about to stand together, against the registered spines: `checked`
     * (the ones about to be bound) in full, measuring their bounds, and the whole set's sibling
     * and cycle graph. Standing rules keep the bounds they were measured with.
     */
    private validateBindings(bindings: BoneLayoutBinding[], checked: BoneLayoutBinding[]): void {
        const settings = { bindings };
        const seen = new Set<string>();
        // Validate the entire replacement before disturbing the current scene.
        for (const entry of settings.bindings) {
            const key = `${entry.spine}/${entry.bone}`;
            if (seen.has(key)) throw new Error(`Duplicate bone layout binding: ${key}`);
            seen.add(key);
        }
        for (const entry of checked) this.validate(entry.spine, entry.bone, entry);
        for (const entry of settings.bindings) {
            const bone = this.spines.get(entry.spine)!.skeleton.findBone(entry.bone)!;
            for (const source of dependenciesOf(entry)) {
                const target = settings.bindings.find(
                    (item) => item.spine === entry.spine && item.bone === source,
                );
                const sourceBone = this.spines.get(entry.spine)!.skeleton.findBone(source);
                if (!target?.fit || sourceBone?.parent !== bone.parent) {
                    throw new Error(
                        `Bone layout follow source "${source}" must be a fitted sibling of "${entry.bone}"`,
                    );
                }
            }
        }
        const visiting = new Set<string>();
        const visited = new Set<string>();
        const visit = (entry: BoneLayoutBinding) => {
            const key = `${entry.spine}/${entry.bone}`;
            if (visiting.has(key)) throw new Error('Cyclic bone layout dependency');
            if (visited.has(key)) return;
            visiting.add(key);
            for (const dependency of [
                entry.above,
                entry.offset?.scaleWith,
                typeof entry.maxScale === 'object' ? entry.maxScale.bone : undefined,
            ].filter(Boolean))
                visit(
                    settings.bindings.find(
                        (item) => item.spine === entry.spine && item.bone === dependency,
                    )!,
                );
            visiting.delete(key);
            visited.add(key);
        };
        for (const entry of settings.bindings) visit(entry);
    }

    /** A waiting rule whose own spine is registered must still name one of its bones. */
    private validateWaiting(waiting: BoneLayoutBinding[]): void {
        for (const entry of waiting) {
            const spine = this.spines.get(entry.spine);
            if (spine && !spine.skeleton.findBone(entry.bone))
                throw new Error(`Bone layout: no bone "${entry.bone}" in spine "${entry.spine}"`);
        }
    }

    set(spineID: SpineID, boneName: string, options: BoneLayoutOptions): void {
        this.validate(spineID, boneName, options);
        const spine = this.spines.get(spineID)!;
        const bone = spine.skeleton.findBone(boneName)!;
        const reference = options.referenceBounds
            ? this.measure(options.referenceBounds)
            : undefined;
        const clamp = options.follow?.clamp;
        const clampBounds = clamp ? this.measure(clamp.referenceBounds) : undefined;
        let group = this.bindings.get(spineID);
        if (!group) {
            const bones = new Map<string, Binding>();
            const before = this.engine.spine.beforeAnimations(spine, () => {
                for (const binding of bones.values()) this.restore(binding);
            });
            const after = this.engine.spine.beforeWorldTransforms(spine, () =>
                this.applyGroup(bones),
            );
            group = {
                bones,
                unhook: () => {
                    before();
                    after();
                },
            };
            this.bindings.set(spineID, group);
        }
        const previous = group.bones.get(boneName);
        if (previous) this.restore(previous);
        group.bones.set(boneName, {
            name: boneName,
            bone,
            pose: this.engine.spine.bonePose(bone),
            setup: this.engine.spine.boneSetup(bone),
            options: JSON.parse(JSON.stringify(options)) as BoneLayoutOptions,
            bounds: reference,
            clampBounds,
            slot: options.when?.slot ? spine.skeleton.findSlot(options.when.slot)! : undefined,
            factor: 1,
            active: false,
        });
    }

    setViewport(name: string, viewport: RectLike): void {
        this.validateRect(viewport, 'viewport', true);
        if (!name) throw new Error('Bone layout viewport requires a name');
        this.viewports.set(name, { ...viewport });
        // the game viewport may turn the orientation (without a named one) and marks a host's
        // layout pass, after which rules waiting for newly posed spines can measure them
        if (name === 'game') this.sync();
    }

    /** Compatibility with the initial maxHeight prototype. */
    resize(height: number): void {
        if (!Number.isFinite(height) || height < 0)
            throw new Error('Bone layout height must be finite and nonnegative');
        this.height = height;
    }

    getScale(spineID: SpineID, boneName: string): number | undefined {
        return this.bindings.get(spineID)?.bones.get(boneName)?.factor;
    }

    /**
     * Takes a binding off and restores its bone. A rule of the configured document stays off
     * until the next {@link configure}.
     */
    remove(spineID: SpineID, boneName: string, keepOff = true): void {
        const key = keyOf({ spine: spineID, bone: boneName });
        if (keepOff && this.settings?.bindings.some((entry) => keyOf(entry) === key))
            this.removed.add(key);
        this.configured.delete(key);
        const group = this.bindings.get(spineID);
        const binding = group?.bones.get(boneName);
        if (!group || !binding) return;
        this.restore(binding);
        group.bones.delete(boneName);
        if (!group.bones.size) {
            group.unhook();
            this.bindings.delete(spineID);
        }
    }

    clear(): void {
        this.clearBindings();
        this.configured.clear();
        this.removed.clear();
        this.settings = undefined;
        this.resolvedFor = undefined;
        this.explicitOrientation = undefined;
        this.height = 0;
        this.viewports.clear();
    }

    private clearBindings(): void {
        for (const group of this.bindings.values()) {
            for (const binding of group.bones.values()) this.restore(binding);
            group.unhook();
        }
        this.bindings.clear();
    }

    /**
     * Checks one rule's options. With `lookups` off only what does not depend on registered
     * spines is checked: values, not the target skeleton, its slots or measured bounds.
     */
    private validate(
        spineID: string,
        boneName: string,
        options: BoneLayoutOptions,
        lookups = true,
    ): void {
        for (const key of Object.keys(options)) {
            if (!KNOWN_OPTIONS.has(key)) throw new Error(`Unknown bone layout option "${key}"`);
        }
        if (options.enabled !== undefined && typeof options.enabled !== 'boolean')
            throw new Error('Bone layout enabled must be boolean');
        const spine = lookups ? this.spines.get(spineID) : undefined;
        if (lookups && !spine) throw new Error(`Bone layout: no spine "${spineID}"`);
        if (spine && !spine.skeleton.findBone(boneName))
            throw new Error(`Bone layout: no bone "${boneName}" in spine "${spineID}"`);
        // a rectangle is checked as it is; bounds measured on a spine need that spine registered
        const bounds = (reference: BoneLayoutBounds | undefined) => {
            if (!reference) return;
            if (lookups) this.measure(reference);
            else if (!('spine' in reference)) this.validateRect(reference, 'referenceBounds');
            else if (typeof reference.spine !== 'string' || !reference.spine)
                throw new Error('Bone layout bounds require a spine');
        };
        if (
            options.referenceHeight !== undefined &&
            (!Number.isFinite(options.referenceHeight) || options.referenceHeight <= 0)
        ) {
            throw new Error('Bone layout referenceHeight must be finite and greater than zero');
        }
        if (
            options.maxHeight !== undefined &&
            options.referenceHeight === undefined &&
            !options.fit
        )
            throw new Error('Bone layout maxHeight requires referenceHeight');
        this.limit(options.maxHeight, 0);
        this.limit(options.maxWidth, 0);
        if (
            options.referenceWidth !== undefined &&
            (!Number.isFinite(options.referenceWidth) || options.referenceWidth <= 0)
        )
            throw new Error('Bone layout referenceWidth must be finite and positive');
        if (options.maxWidth !== undefined && !options.fit && options.referenceWidth === undefined)
            throw new Error('Bone layout maxWidth requires referenceWidth');
        if (options.offset && ![options.offset.x, options.offset.y].every(Number.isFinite))
            throw new Error('Bone layout offset requires finite x/y');
        if (options.coverFallback !== undefined && options.coverFallback !== 'shift')
            throw new Error('Invalid bone layout coverFallback');
        if (options.fit !== undefined && !['cover', 'contain', 'width'].includes(options.fit))
            throw new Error('Unsupported bone layout fit');
        if (options.fit && (!options.referenceBounds || !options.viewport))
            throw new Error('Bone layout cover requires referenceBounds and viewport');
        if (
            options.minScale !== undefined &&
            (!Number.isFinite(options.minScale) || options.minScale < 0)
        )
            throw new Error('Bone layout minScale must be finite and nonnegative');
        if (
            options.fit === 'cover' &&
            (options.maxHeight !== undefined || options.maxWidth !== undefined)
        )
            throw new Error('Bone layout cover and maxHeight require separate bindings');
        if ((options.fit === 'contain' || options.fit === 'width') && !options.referencePose)
            throw new Error('Bone layout contain/width require an authored referencePose');
        if (
            options.referencePose &&
            (!['x', 'y', 'scaleX', 'scaleY'].every((key) =>
                Number.isFinite(options.referencePose![key as 'x']),
            ) ||
                !Object.values(options.referencePose).every(Number.isFinite))
        )
            throw new Error('Bone layout referencePose requires finite position and scales');
        if (
            options.maxScale !== undefined &&
            (typeof options.maxScale === 'number'
                ? !Number.isFinite(options.maxScale) || options.maxScale < 0
                : !options.maxScale ||
                  typeof options.maxScale.bone !== 'string' ||
                  !options.maxScale.bone)
        )
            throw new Error('Bone layout maxScale must be finite and nonnegative');
        if (options.spanAbove !== undefined && typeof options.spanAbove !== 'boolean')
            throw new Error('Bone layout spanAbove must be boolean');
        if (options.spanAbove && !options.above)
            throw new Error('Bone layout spanAbove requires above');
        if (options.shrink !== undefined) {
            const min = options.shrink?.min;
            if (
                typeof options.shrink !== 'object' ||
                Object.keys(options.shrink).some((key) => key !== 'min') ||
                typeof min !== 'number' ||
                !Number.isFinite(min) ||
                min < 0 ||
                min > 1
            )
                throw new Error('Bone layout shrink.min must be between zero and one');
            if (options.fit !== 'contain' && options.fit !== 'width')
                throw new Error('Bone layout shrink requires contain or width');
            if (
                options.above &&
                typeof options.maxScale !== 'number' &&
                options.maxScale?.bone !== options.above
            )
                throw new Error(
                    'Bone layout shrink above a sibling requires a numeric maxScale or maxScale.bone equal to above',
                );
        }
        if (
            (options.align || options.above || options.pivot || options.region) &&
            options.fit !== 'contain' &&
            options.fit !== 'width'
        )
            throw new Error('Bone layout align/above require contain or width');
        for (const value of Object.values(options.align ?? {})) {
            if (!Number.isFinite(value) || value < 0 || value > 1)
                throw new Error('Bone layout align must be between zero and one');
        }
        if (options.pivot && ![options.pivot.x, options.pivot.y].every(Number.isFinite))
            throw new Error('Bone layout pivot requires finite local x/y');
        if (options.region) {
            const { x, y, width, height } = options.region;
            if (
                ![x, y, width, height].every(Number.isFinite) ||
                x < 0 ||
                y < 0 ||
                width <= 0 ||
                height <= 0 ||
                x + width > 1 ||
                y + height > 1
            )
                throw new Error(
                    'Bone layout region must be a positive fractional rectangle within the viewport',
                );
        }
        if (options.anchor && !options.viewport)
            throw new Error('Bone layout anchor requires viewport');
        for (const value of Object.values(options.anchor ?? {})) {
            if (!Number.isFinite(value) || value < 0 || value > 1)
                throw new Error('Bone layout anchor must be between zero and one');
        }
        if (spine && options.when?.slot && !spine.skeleton.findSlot(options.when.slot))
            throw new Error(`Bone layout: no slot "${options.when.slot}"`);
        const orientation = options.when?.orientation;
        if (orientation && orientation !== 'portrait' && orientation !== 'landscape')
            throw new Error('Invalid bone layout orientation');
        bounds(options.referenceBounds);
        if (options.follow) {
            if (options.follow.scale !== undefined && typeof options.follow.scale !== 'boolean')
                throw new Error('Bone layout follow.scale must be boolean');
            if (!Array.isArray(options.follow.sources) || !options.follow.sources.length)
                throw new Error('Bone layout follow requires sources');
            if (
                options.follow.selection &&
                !['single', 'mostVisible'].includes(options.follow.selection)
            )
                throw new Error('Invalid bone layout follow selection');
            const clamp = options.follow.clamp;
            if (clamp) {
                if (!clamp.viewport || !Number.isFinite(clamp.marginLeft) || clamp.marginLeft < 0)
                    throw new Error('Invalid bone layout clamp');
                if (!clamp.referenceBounds) throw new Error('Invalid bone layout clamp');
                bounds(clamp.referenceBounds);
            }
        }
    }

    private validateRect(rect: RectLike, name: string, allowZero = false): void {
        if (
            !rect ||
            ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
            (allowZero ? rect.width < 0 || rect.height < 0 : rect.width <= 0 || rect.height <= 0)
        ) {
            throw new Error(
                `Bone layout ${name} requires finite coordinates and ${allowZero ? 'nonnegative' : 'positive'} dimensions`,
            );
        }
    }

    private measure(reference: BoneLayoutBounds): RectLike {
        if (!('spine' in reference)) {
            this.validateRect(reference, 'referenceBounds');
            return { ...reference };
        }
        const spine = this.spines.get(reference.spine);
        if (!spine) throw new Error(`Bone layout bounds: no spine "${reference.spine}"`);
        let rect: RectLike;
        if (reference.slot) {
            const slot = spine.skeleton.findSlot(reference.slot);
            const polygon =
                slot && this.engine.spine.hitPolygon(slot, this.engine.spine.slotAttachment(slot));
            if (!slot || !polygon?.length)
                throw new Error(
                    `Bone layout bounds: no geometry in "${reference.spine}/${reference.slot}"`,
                );
            const pose = this.engine.spine.bonePose(slot.bone);
            let minX = Infinity,
                minY = Infinity,
                maxX = -Infinity,
                maxY = -Infinity;
            for (let index = 0; index < polygon.length; index += 2) {
                const point = pose.localToSkeleton({ x: polygon[index], y: polygon[index + 1] });
                minX = Math.min(minX, point.x);
                maxX = Math.max(maxX, point.x);
                minY = Math.min(minY, point.y);
                maxY = Math.max(maxY, point.y);
            }
            rect = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        } else rect = this.engine.display.localBounds(spine);
        this.validateRect(rect, 'measured referenceBounds');
        // Nested Spine views stand upright in a slot holder; their display Y axis opposes the authored bone's.
        return { x: rect.x, y: -rect.y - rect.height, width: rect.width, height: rect.height };
    }

    private limit(maxHeight: BoneLayoutLength | undefined, height: number): number {
        if (maxHeight === undefined) return Infinity;
        const percent = typeof maxHeight === 'string';
        if (percent && !/^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(maxHeight))
            throw new Error('Bone layout maxHeight must be a nonnegative number or percentage');
        const value = percent ? Number(maxHeight.slice(0, -1)) : maxHeight;
        if (!Number.isFinite(value) || value < 0)
            throw new Error('Bone layout maxHeight must be finite and nonnegative');
        return percent ? (height * value) / 100 : value;
    }

    private restore(binding: Binding): void {
        if (!binding.saved || !binding.result) return;
        for (const axis of ['x', 'y', 'scaleX', 'scaleY'] as const) {
            if (binding.pose[axis] === binding.result[axis])
                binding.pose[axis] = binding.saved[axis];
        }
        binding.saved = undefined;
        binding.result = undefined;
    }

    private orientation(): Orientation | undefined {
        if (this.explicitOrientation) return this.explicitOrientation;
        const rect = this.viewports.get('game');
        return rect ? (rect.height > rect.width ? 'portrait' : 'landscape') : undefined;
    }

    private eligible(binding: Binding, orientation: 'portrait' | 'landscape' | undefined): boolean {
        const { options, slot } = binding;
        return (
            options.enabled !== false &&
            (!options.when?.orientation || options.when.orientation === orientation) &&
            (!slot ||
                (this.engine.spine.slotAlpha(slot) > 0 && !!this.engine.spine.slotAttachment(slot)))
        );
    }

    /**
     * The binding's scale cap after yielding room to the blocks standing above it with
     * shrink.min. Every height involved is affine in this binding's factor r (its envelope
     * scales about a fixed align point; a dependant's minimum is min × maxScale, constant or
     * proportional to r), so each requirement solves for r directly.
     */
    private yieldScale(
        binding: Binding,
        bones: Map<string, Binding>,
        viewport: RectLike,
        maximum: number | undefined,
        orientation: 'portrait' | 'landscape' | undefined,
    ): number {
        const { options } = binding;
        const cap = maximum ?? Infinity;
        const { box, point } = referenceGeometry(
            options.referencePose!,
            binding.bounds!,
            options.align,
            options.pivot,
        );
        const origin = viewport.y + viewport.height * (options.align?.y ?? 0.5);
        const extent = box.y + box.height - point.y;
        let room = Infinity;
        for (const dependant of bones.values()) {
            if (dependant.options.above !== binding.name || !dependant.options.shrink) continue;
            const area = this.viewports.get(dependant.options.viewport!);
            if (!area || !this.eligible(dependant, orientation)) continue;
            for (const [constant, slope] of this.stackNeeds(dependant, bones, orientation)) {
                if (extent + slope > 1e-12)
                    room = Math.min(
                        room,
                        (area.y + area.height - origin - constant) / (extent + slope),
                    );
            }
        }
        if (room === Infinity) return cap;
        const own = options.shrink
            ? options.shrink.min *
              (options.above
                  ? cap
                  : fitFactor(box, viewport, options.fit as 'contain' | 'width', cap, {
                        width: this.limit(options.maxWidth, viewport.width),
                        height: this.limit(options.maxHeight, viewport.height),
                    }))
            : 0;
        return Math.min(cap, Math.max(own, room, 0));
    }

    /** Heights a dependant and the shrinking blocks stacked on it need, as [constant, slope] in its source's factor. */
    private stackNeeds(
        dependant: Binding,
        bones: Map<string, Binding>,
        orientation: 'portrait' | 'landscape' | undefined,
    ): [number, number][] {
        const { options } = dependant;
        const scale = options.shrink!.min;
        const minimum: [number, number] =
            typeof options.maxScale === 'number' ? [scale * options.maxScale, 0] : [0, scale];
        const { box } = referenceGeometry(options.referencePose!, dependant.bounds!);
        const height = box.height / (options.region?.height ?? 1);
        const own: [number, number] = [height * minimum[0], height * minimum[1]];
        const needs: [number, number][] = [];
        for (const next of bones.values()) {
            if (next.options.above !== dependant.name || !next.options.shrink) continue;
            if (!this.eligible(next, orientation)) continue;
            for (const [constant, slope] of this.stackNeeds(next, bones, orientation))
                needs.push([own[0] + constant + slope * minimum[0], own[1] + slope * minimum[1]]);
        }
        return needs.length ? needs : [own];
    }

    private applyGroup(bones: Map<string, Binding>): void {
        const orientation = this.orientation();
        try {
            const applied = new Set<Binding>();
            const applying = new Set<Binding>();
            const apply = (binding: Binding) => {
                if (applied.has(binding)) return;
                if (applying.has(binding)) throw new Error('Cyclic bone layout dependency');
                applying.add(binding);
                const { options, pose } = binding;
                binding.active = this.eligible(binding, orientation);
                binding.factor = 1;
                if (!binding.active) {
                    applying.delete(binding);
                    applied.add(binding);
                    return;
                }
                binding.saved = { x: pose.x, y: pose.y, scaleX: pose.scaleX, scaleY: pose.scaleY };
                let viewport = options.viewport ? this.viewports.get(options.viewport) : undefined;
                if (options.viewport && !viewport) {
                    binding.active = false;
                    applying.delete(binding);
                    applied.add(binding);
                    return;
                }
                if (options.above && viewport) {
                    const source = bones.get(options.above);
                    if (
                        !source?.options.fit ||
                        !source.bounds ||
                        source.bone.parent !== binding.bone.parent
                    )
                        throw new Error('Bone layout above requires a fitted sibling');
                    apply(source);
                    if (!source.active) {
                        binding.active = false;
                        applying.delete(binding);
                        applied.add(binding);
                        return;
                    }
                    const box = transformedBounds(source.pose, source.bounds);
                    const bottom = Math.max(
                        viewport.y,
                        Math.min(viewport.y + viewport.height, box.y + box.height),
                    );
                    const left = options.spanAbove
                        ? Math.min(viewport.x + viewport.width, Math.max(viewport.x, box.x))
                        : viewport.x;
                    const right = options.spanAbove
                        ? Math.max(left, Math.min(viewport.x + viewport.width, box.x + box.width))
                        : viewport.x + viewport.width;
                    viewport = {
                        x: left,
                        y: bottom,
                        width: right - left,
                        height: viewport.y + viewport.height - bottom,
                    };
                }
                let maximum = typeof options.maxScale === 'number' ? options.maxScale : undefined;
                if (typeof options.maxScale === 'object') {
                    const source = bones.get(options.maxScale.bone);
                    if (!source?.options.fit || source.bone.parent !== binding.bone.parent)
                        throw new Error('Bone layout maxScale source requires a fitted sibling');
                    apply(source);
                    maximum = source.active ? source.factor : 1;
                }
                if (options.region && viewport) {
                    const { x, y, width, height } = options.region;
                    viewport = {
                        x: viewport.x + viewport.width * x,
                        y: viewport.y + viewport.height * y,
                        width: viewport.width * width,
                        height: viewport.height * height,
                    };
                }
                if (options.anchor && viewport) {
                    if (options.anchor.x !== undefined)
                        pose.x =
                            viewport.x +
                            viewport.width * options.anchor.x +
                            pose.x -
                            binding.setup.x;
                    if (options.anchor.y !== undefined)
                        pose.y =
                            viewport.y +
                            viewport.height * options.anchor.y +
                            pose.y -
                            binding.setup.y;
                }
                binding.factor =
                    options.fit === 'cover' && viewport && viewport.width && viewport.height
                        ? coverScale(
                              pose,
                              binding.bounds!,
                              viewport,
                              options.minScale ?? 1,
                              options.coverFallback === 'shift',
                          )
                        : (options.fit === 'contain' || options.fit === 'width') && viewport
                          ? fitReference(
                                pose,
                                options.referencePose!,
                                binding.bounds!,
                                viewport,
                                options.fit,
                                options.align,
                                this.yieldScale(binding, bones, viewport, maximum, orientation),
                                options.pivot,
                                {
                                    width: this.limit(options.maxWidth, viewport.width),
                                    height: this.limit(options.maxHeight, viewport.height),
                                },
                            )
                          : options.referenceHeight || options.referenceWidth
                            ? Math.min(
                                  1,
                                  options.referenceHeight
                                      ? this.limit(
                                            options.maxHeight,
                                            viewport?.height ?? this.height,
                                        ) / options.referenceHeight
                                      : Infinity,
                                  options.referenceWidth
                                      ? this.limit(options.maxWidth, viewport?.width ?? 0) /
                                            options.referenceWidth
                                      : Infinity,
                              )
                            : 1;
                pose.scaleX *= binding.factor;
                pose.scaleY *= binding.factor;
                if (options.offset) {
                    let factor = 1;
                    if (options.offset.scaleWith) {
                        const source = bones.get(options.offset.scaleWith);
                        if (!source?.options.fit || source.bone.parent !== binding.bone.parent)
                            throw new Error('Bone layout offset requires a fitted sibling');
                        apply(source);
                        factor = source.active ? source.factor : 1;
                    }
                    pose.x += options.offset.x * factor;
                    pose.y += options.offset.y * factor;
                }
                applying.delete(binding);
                applied.add(binding);
            };
            for (const binding of bones.values()) apply(binding);
            const shifts = new Map<string, number>();
            const clamped: { binding: Binding; group: string }[] = [];
            for (const [name, binding] of bones) {
                const { follow } = binding.options;
                if (!binding.active || !follow) continue;
                let source: Binding | undefined;
                let visible = -1;
                for (const sourceName of follow.sources) {
                    const candidate = bones.get(sourceName);
                    if (!candidate?.active) continue;
                    if (source && follow.selection !== 'mostVisible') {
                        throw new Error(`Ambiguous bone layout follow sources for "${name}"`);
                    }
                    const alpha = candidate.slot ? this.engine.spine.slotAlpha(candidate.slot) : 1;
                    if (alpha > visible) {
                        source = candidate;
                        visible = alpha;
                    }
                }
                if (!source) continue;
                if (source.bone.parent !== binding.bone.parent)
                    throw new Error('Bone layout follow requires sibling bones');
                binding.pose.x = source.pose.x + (binding.pose.x - source.saved!.x) * source.factor;
                binding.pose.y = source.pose.y + (binding.pose.y - source.saved!.y) * source.factor;
                if (follow.scale) {
                    binding.pose.scaleX *= source.factor;
                    binding.pose.scaleY *= source.factor;
                    binding.factor = source.factor;
                }
                const clamp = follow.clamp;
                const viewport = clamp && this.viewports.get(clamp.viewport);
                if (!clamp || !viewport || (clamp.orientation && clamp.orientation !== orientation))
                    continue;
                const group = clamp.group ?? name;
                const bounds = binding.clampBounds!;
                const half =
                    Math.max(Math.abs(bounds.x), Math.abs(bounds.x + bounds.width)) *
                    Math.abs(binding.pose.scaleX);
                shifts.set(
                    group,
                    Math.max(
                        shifts.get(group) ?? 0,
                        viewport.x + clamp.marginLeft + half - binding.pose.x,
                    ),
                );
                clamped.push({ binding, group });
            }
            for (const { binding, group } of clamped) binding.pose.x += shifts.get(group)!;
        } finally {
            for (const binding of bones.values()) {
                if (binding.saved)
                    binding.result = {
                        x: binding.pose.x,
                        y: binding.pose.y,
                        scaleX: binding.pose.scaleX,
                        scaleY: binding.pose.scaleY,
                    };
            }
        }
    }
}
