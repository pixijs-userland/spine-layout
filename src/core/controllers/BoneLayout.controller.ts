import type { BonePose, Engine, EngineTypes, PointLike, RectLike } from '../../engine/Engine.js';
import type { BoneLike, SlotLike } from '../../engine/runtime.js';
import type { SpineID } from '../config/types.js';
import type {
    BoneLayoutBounds,
    BoneLayoutLength,
    BoneLayoutOptions,
    BoneLayoutSettings,
} from '../config/boneLayout.js';
import { coverScale } from '../utils/boneLayoutMath.js';
export type { BoneLayoutOptions, BoneLayoutSettings } from '../config/boneLayout.js';

type Binding = {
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

/** Responsive bone poses, composed between animation application and world transforms. */
export class BoneLayoutController<T extends EngineTypes = EngineTypes> {
    private bindings = new Map<SpineID, SpineBindings>();
    private viewports = new Map<string, RectLike>();
    private height = 0;

    constructor(
        private engine: Engine<T>,
        private spines: Map<SpineID, T['Spine']>,
    ) {}

    configure(settings: BoneLayoutSettings): void {
        if (settings?.version !== 1 || !Array.isArray(settings.bindings)) {
            throw new Error('Bone layout settings require version 1 and a bindings array');
        }
        const seen = new Set<string>();
        // Validate the entire replacement before disturbing the current scene.
        for (const entry of settings.bindings) {
            const key = `${entry.spine}/${entry.bone}`;
            if (seen.has(key)) throw new Error(`Duplicate bone layout binding: ${key}`);
            seen.add(key);
            this.validate(entry.spine, entry.bone, entry);
        }
        for (const entry of settings.bindings) {
            const bone = this.spines.get(entry.spine)!.skeleton.findBone(entry.bone)!;
            for (const source of entry.follow?.sources ?? []) {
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
        this.clearBindings();
        for (const { spine, bone, ...options } of settings.bindings) this.set(spine, bone, options);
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

    remove(spineID: SpineID, boneName: string): void {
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

    private validate(spineID: string, boneName: string, options: BoneLayoutOptions): void {
        const known = new Set([
            'spine',
            'bone',
            'referenceHeight',
            'maxHeight',
            'referenceBounds',
            'fit',
            'coverFallback',
            'viewport',
            'minScale',
            'anchor',
            'when',
            'follow',
        ]);
        for (const key of Object.keys(options)) {
            if (!known.has(key)) throw new Error(`Unknown bone layout option "${key}"`);
        }
        const spine = this.spines.get(spineID);
        if (!spine) throw new Error(`Bone layout: no spine "${spineID}"`);
        if (!spine.skeleton.findBone(boneName))
            throw new Error(`Bone layout: no bone "${boneName}" in spine "${spineID}"`);
        if (
            options.referenceHeight !== undefined &&
            (!Number.isFinite(options.referenceHeight) || options.referenceHeight <= 0)
        ) {
            throw new Error('Bone layout referenceHeight must be finite and greater than zero');
        }
        if (options.maxHeight !== undefined && options.referenceHeight === undefined)
            throw new Error('Bone layout maxHeight requires referenceHeight');
        this.limit(options.maxHeight, 0);
        if (options.coverFallback !== undefined && options.coverFallback !== 'shift')
            throw new Error('Invalid bone layout coverFallback');
        if (options.fit !== undefined && options.fit !== 'cover')
            throw new Error('Unsupported bone layout fit');
        if (options.fit && (!options.referenceBounds || !options.viewport))
            throw new Error('Bone layout cover requires referenceBounds and viewport');
        if (
            options.minScale !== undefined &&
            (!Number.isFinite(options.minScale) || options.minScale < 0)
        )
            throw new Error('Bone layout minScale must be finite and nonnegative');
        if (options.fit && options.maxHeight !== undefined)
            throw new Error('Bone layout cover and maxHeight require separate bindings');
        if (options.anchor && !options.viewport)
            throw new Error('Bone layout anchor requires viewport');
        for (const value of Object.values(options.anchor ?? {})) {
            if (!Number.isFinite(value) || value < 0 || value > 1)
                throw new Error('Bone layout anchor must be between zero and one');
        }
        if (options.when?.slot && !spine.skeleton.findSlot(options.when.slot))
            throw new Error(`Bone layout: no slot "${options.when.slot}"`);
        const orientation = options.when?.orientation;
        if (orientation && orientation !== 'portrait' && orientation !== 'landscape')
            throw new Error('Invalid bone layout orientation');
        if (options.referenceBounds) this.measure(options.referenceBounds);
        if (options.follow) {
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
                this.measure(clamp.referenceBounds);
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

    private orientation(): 'portrait' | 'landscape' | undefined {
        const rect = this.viewports.get('game');
        return rect ? (rect.height > rect.width ? 'portrait' : 'landscape') : undefined;
    }

    private applyGroup(bones: Map<string, Binding>): void {
        const orientation = this.orientation();
        try {
            for (const binding of bones.values()) {
                const { options, pose, slot } = binding;
                binding.active =
                    (!options.when?.orientation || options.when.orientation === orientation) &&
                    (!slot ||
                        (this.engine.spine.slotAlpha(slot) > 0 &&
                            !!this.engine.spine.slotAttachment(slot)));
                binding.factor = 1;
                if (!binding.active) continue;
                binding.saved = { x: pose.x, y: pose.y, scaleX: pose.scaleX, scaleY: pose.scaleY };
                const viewport = options.viewport
                    ? this.viewports.get(options.viewport)
                    : undefined;
                if (options.viewport && !viewport) continue;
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
                    options.fit && viewport && viewport.width && viewport.height
                        ? coverScale(
                              pose,
                              binding.bounds!,
                              viewport,
                              options.minScale ?? 1,
                              options.coverFallback === 'shift',
                          )
                        : options.referenceHeight
                          ? Math.min(
                                1,
                                this.limit(options.maxHeight, viewport?.height ?? this.height) /
                                    options.referenceHeight,
                            )
                          : 1;
                pose.scaleX *= binding.factor;
                pose.scaleY *= binding.factor;
            }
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
