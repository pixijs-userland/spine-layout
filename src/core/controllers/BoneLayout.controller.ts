import type { BonePose, Engine, EngineTypes } from '../../engine/Engine.js';
import type { SpineID } from '../config/types.js';

export interface BoneLayoutOptions {
    /** Stable design height at the authored reference pose, in the bone parent's units. */
    referenceHeight: number;
    /** A limit in the same units, or a percentage of resize(height). Animation overshoot is retained. */
    maxHeight?: number | `${number}%`;
}

type Binding = {
    pose: BonePose;
    options: BoneLayoutOptions;
    factor: number;
    saved: { x: number; y: number; appliedX: number; appliedY: number };
    applied: boolean;
};

type SpineBindings = {
    bones: Map<string, Binding>;
    unhook: () => void;
};

/** Applies a cached, uniform layout scale on top of each frame's animated pose. */
export class BoneLayoutController<T extends EngineTypes = EngineTypes> {
    private bindings = new Map<SpineID, SpineBindings>();
    private height = 0;

    constructor(
        private engine: Engine<T>,
        private spines: Map<SpineID, T['Spine']>,
    ) {}

    set(spineID: SpineID, boneName: string, options: BoneLayoutOptions): void {
        if (!Number.isFinite(options.referenceHeight) || options.referenceHeight <= 0) {
            throw new Error('Bone layout referenceHeight must be finite and greater than zero');
        }
        this.limit(options.maxHeight);
        const spine = this.spines.get(spineID);
        if (!spine) throw new Error(`Bone layout: no spine "${spineID}"`);
        const bone = spine.skeleton.findBone(boneName);
        if (!bone) throw new Error(`Bone layout: no bone "${boneName}" in spine "${spineID}"`);

        let group = this.bindings.get(spineID);
        if (!group) {
            const bones = new Map<string, Binding>();
            const before = this.engine.spine.beforeAnimations(spine, () => {
                for (const binding of bones.values()) this.restore(binding);
            });
            const after = this.engine.spine.beforeWorldTransforms(spine, () => {
                for (const binding of bones.values()) this.apply(binding);
            });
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
        const binding: Binding = {
            pose: this.engine.spine.bonePose(bone),
            options: { ...options },
            factor: 1,
            saved: { x: 1, y: 1, appliedX: 1, appliedY: 1 },
            applied: false,
        };
        this.resolve(binding);
        group.bones.set(boneName, binding);
    }

    /** The available height in parent/design units; takes effect on the next Spine update. */
    resize(height: number): void {
        if (!Number.isFinite(height) || height < 0) {
            throw new Error('Bone layout height must be finite and nonnegative');
        }
        this.height = height;
        for (const group of this.bindings.values()) {
            for (const binding of group.bones.values()) this.resolve(binding);
        }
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
        for (const group of this.bindings.values()) {
            for (const binding of group.bones.values()) this.restore(binding);
            group.unhook();
        }
        this.bindings.clear();
        this.height = 0;
    }

    private limit(maxHeight: BoneLayoutOptions['maxHeight']): number {
        if (maxHeight === undefined) return Infinity;
        const percent = typeof maxHeight === 'string';
        if (percent && !/^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(maxHeight)) {
            throw new Error('Bone layout maxHeight must be a nonnegative number or percentage');
        }
        const value = percent ? Number(maxHeight.slice(0, -1)) : maxHeight;
        if (!Number.isFinite(value) || value < 0) {
            throw new Error('Bone layout maxHeight must be finite and nonnegative');
        }
        return percent ? (this.height * value) / 100 : value;
    }

    private resolve(binding: Binding): void {
        binding.factor = Math.min(
            1,
            this.limit(binding.options.maxHeight) / binding.options.referenceHeight,
        );
    }

    private restore(binding: Binding): void {
        const saved = binding.saved;
        if (!binding.applied) return;
        // A setup/reset or an external writer may already have replaced our contribution.
        if (binding.pose.scaleX === saved.appliedX) binding.pose.scaleX = saved.x;
        if (binding.pose.scaleY === saved.appliedY) binding.pose.scaleY = saved.y;
        binding.applied = false;
    }

    private apply(binding: Binding): void {
        const { pose, factor } = binding;
        if (factor === 1) return;
        const saved = binding.saved;
        saved.x = pose.scaleX;
        saved.y = pose.scaleY;
        saved.appliedX = pose.scaleX * factor;
        saved.appliedY = pose.scaleY * factor;
        binding.applied = true;
        pose.scaleX = saved.appliedX;
        pose.scaleY = saved.appliedY;
    }
}
