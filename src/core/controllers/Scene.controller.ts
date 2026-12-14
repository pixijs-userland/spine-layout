import type { Engine, EngineTypes, HitArea, PointerEventLike } from '../../engine/Engine.js';
import type { BoneLike, SlotLike } from '../../engine/runtime.js';
import type { ReleasedSlotChild, SpineID, SpineLayoutOptions } from '../config/types.js';
import { parcePointers } from '../config/parcePointers.js';
import { LOG } from '../config/logs.js';
import { log } from '../utils/Log.js';
import type { TextsController } from './Texts.controller.js';
import type { AnimationsController } from './Animations.controller.js';
import type { SpineController } from './Spine.controller.js';

type EmbeddedSpine<T extends EngineTypes> = { spineID: string; spine: T['Spine'] };

type ButtonInteraction = 'click' | 'hover' | 'out' | 'down' | 'up' | 'up_out';

/**
 * The interactions a button reacts to, and what each one triggers.
 *
 * `events` are suffixed onto the button's key and played on the spine declaring the button
 * (`spin_hover`, `spin_up_out`). `animations` are played on every spine nested inside the
 * button — the first name that spine actually has, so a skeleton can ship either the current
 * `out` or the older `unhover`, and one that has no dedicated `up_out` still returns to its
 * default look when the press is released outside.
 */
const BUTTON_INTERACTIONS: Record<ButtonInteraction, { events: string[]; animations: string[] }> = {
    click: { events: ['click'], animations: ['click'] },
    hover: { events: ['hover'], animations: ['hover'] },
    out: { events: ['out', 'unhover'], animations: ['out', 'unhover'] },
    down: { events: ['down'], animations: ['down'] },
    up: { events: ['up'], animations: ['up'] },
    up_out: { events: ['up_out'], animations: ['up_out', 'out', 'unhover'] },
};

/** A logical button: every container acting as its hit area, plus the pointer state they share. */
type ButtonGroup<Target> = {
    /** Button key (`spin` for `button_spin`), the base of its `<key>_<event>` event names. */
    key: string;
    /** The spine the button is declared on — the one its events are played for. */
    spineID: string;
    /** Every container that acts as a hit area for this button. */
    targets: Target[];
    /** The targets the pointer is currently over; the button counts as hovered while non-empty. */
    hovered: Set<Target>;
    /** Whether the button is currently reported as hovered, so only real transitions trigger. */
    isHovered: boolean;
    /** Whether a press started on this button and has not been released yet. */
    isPressed: boolean;
    /** Set while a hover sync is already queued, so one pointer move triggers at most once. */
    hoverSyncQueued: boolean;
};

/** Even-odd rule over flat `x, y` pairs, as Pixi's own `Polygon.contains`. */
function polygonContains(points: number[], x: number, y: number): boolean {
    let inside = false;

    for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
        const xi = points[i];
        const yi = points[i + 1];
        const xj = points[j];
        const yj = points[j + 1];

        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }

    return inside;
}

export class SceneController<T extends EngineTypes = EngineTypes> {
    private buttons: Map<string, T['Container']> = new Map();
    /** Every wired button, by key — what lets {@link press} fire one without a pointer. */
    private buttonGroups: Map<string, ButtonGroup<T['Container']>[]> = new Map();
    /** What {@link addSlotChild} hung where — the caller's objects, handed back on clear with their place. */
    private slotChildren: Map<
        T['Container'],
        ReleasedSlotChild<T['Container']> & { spine: T['Spine'] }
    > = new Map();

    /** The layers hung in `layer_<name>` slots, by name. */
    private layers: Map<string, T['Container']> = new Map();
    /** What {@link moveToLayer} moved, with the slot it follows and the holder standing in it. */
    private layered: Map<
        T['Container'],
        { spine: T['Spine']; slotName: string; holder: T['Container'] }
    > = new Map();
    private warnedNoLayers = false;

    constructor(
        private engine: Engine<T>,
        private spines: Map<SpineID, T['Spine']>,
        private texts: TextsController<T>,
        private animations: AnimationsController<T>,
        private spine: SpineController<T>,
        private options?: SpineLayoutOptions,
    ) {}

    /**
     * Nests child spines into the slot that names them, via the `spine_<id>` convention.
     *
     * Pass `only` to run over a subset of the registry — the spines a later
     * {@link SpineLayout.createInstance} built — so the ones already wired are left alone.
     * Children are looked up across the whole registry either way: a fresh spine nests into
     * its own new children, and into nothing that already has a parent.
     */
    attachBones(only?: Set<SpineID>) {
        log.open(LOG.BONES);

        this.eachSpine(only, (spine, spineID) => {
            spine?.state.data.skeletonData.slots.forEach((slot) => {
                let skip = false;

                this.options?.skipAttachingSpinesPatterns?.forEach((pattern) => {
                    if (slot.name.startsWith(`spine_${pattern}`)) {
                        skip = true;
                        log.add(LOG.BONES, spineID, `skip: ${slot.name}`);
                    }
                });
                if (slot.name.startsWith(parcePointers.slot.spine) && !skip) {
                    const childKey = slot.name.replace(parcePointers.slot.spine, '');
                    // a child shared by several parents is multiplied into
                    // `<child>_<parent>` instances — prefer this parent's own copy
                    const childID = this.spines.has(`${childKey}_${spineID}`)
                        ? `${childKey}_${spineID}`
                        : childKey;
                    const childSpine = this.spines.get(childID);

                    if (childSpine) {
                        this.engine.spine.attachSlotObject(spine, slot.name, childSpine);
                        log.add(LOG.BONES, spineID, `${childID} -> ${slot.name}`);
                    }
                }
            });
        });

        log.close(LOG.BONES);
    }

    /** Scans all spines for `text_<key>` slots and creates `Text`/`BitmapText` nodes inside them per `settings/texts.json`. */
    attachTexts(only?: Set<SpineID>) {
        log.open(LOG.TEXT);

        this.eachSpine(only, (spine, spineID) => {
            spine?.state.data.skeletonData.slots.forEach((slot) => {
                if (!slot.name.startsWith(parcePointers.slot.text)) return;

                const textKey = slot.name.replace(parcePointers.slot.text, '');
                const attached = this.texts.add(slot, spine, textKey, spineID);

                log.add(LOG.TEXT, spineID, attached);
            });
        });

        log.close(LOG.TEXT);
    }

    /**
     * Wires up buttons declared in the skeleton, two conventions:
     * - `button_<key>` **slots** get an invisible interactive sprite overlaid on the slot.
     * - `button_<key>` **bones** turn every slot object attached beneath them (nested
     *   spines, texts) into the hit area itself — use this to wrap composite buttons.
     *
     * Both conventions build one logical button per key, whatever the number of hit areas:
     * every interaction ({@link BUTTON_INTERACTIONS}) plays its `<key>_<event>` animation
     * event on the declaring spine, and its own animation (`click`, `hover`, `out`, `down`,
     * `up`, `up_out`) on every spine nested inside the button — nested spines of nested
     * spines included, since a composite button animates as a whole.
     *
     * A slot button's hit area is the shape of the attachment the slot holds at the moment of
     * the pointer test ({@link liveHitArea}), clipped where the skeleton clips the art, and
     * nothing drawn over it takes its clicks: no skeleton answers a hit-test with its own art —
     * only the hit areas do (see `DisplayPort.shieldFromHitTesting`).
     */
    activateButtonBones(only?: Set<SpineID>) {
        log.open(LOG.BUTTONS);

        this.eachSpine(only, (spine, spineID) => {
            // Hit areas grouped by button key: a `button_<key>` slot contributes its overlay
            // sprite, a `button_<key>` bone every slot object hanging beneath it. Both land
            // in the same group, so one key always stays one button.
            const groups = new Map<string, T['Container'][]>();
            const addTarget = (key: string, target: T['Container']) => {
                const targets = groups.get(key) ?? [];
                targets.push(target);
                groups.set(key, targets);
            };

            spine.skeleton.slots.forEach((slot) => {
                const slotName = slot.data.name;

                if (slotName.startsWith(parcePointers.slot.button)) {
                    const bonePos = this.spine.getBoneGlobalPos(spine, slotName);
                    const button = this.engine.display.sprite(
                        this.engine.display.emptyTexture,
                        0.5,
                    );

                    // This sprite only ever serves as a hit area — the skeleton's own attachment
                    // draws the art — but `updateSlotObject` writes the slot's pose alpha over
                    // it every update, so alpha is pinned shut. The clipping mask the runtime
                    // hands it is kept: Pixi prunes a masked container from hit-testing where
                    // the mask does not reach, which is what clips the art too.
                    this.engine.display.pin(button, 'alpha', 0);
                    this.engine.display.setHitArea(button, this.liveHitArea(slot));

                    if (bonePos) {
                        button.x = bonePos.x;
                        button.y = bonePos.y;
                    }

                    const key = slotName.replace(parcePointers.slot.button, '');

                    this.engine.spine.attachSlotObject(spine, slotName, button);
                    this.buttons.set(slotName, button);
                    addTarget(key, button);

                    log.add(LOG.BUTTONS, spineID, `${key} -> ${slotName}`);
                    return;
                }

                const buttonBone = this.findButtonBoneAncestor(slot);
                if (!buttonBone) return;

                const slotObject = this.engine.spine.getSlotObject(spine, slotName);
                if (!slotObject) return;

                const key = buttonBone.replace(parcePointers.slot.button, '');

                this.buttons.set(`${spineID}:${slotName}`, slotObject);
                addTarget(key, slotObject);

                log.add(LOG.BUTTONS, spineID, `${key} -> ${slotName} (bone ${buttonBone})`);
            });

            groups.forEach((targets, key) => {
                const group: ButtonGroup<T['Container']> = {
                    key,
                    spineID,
                    targets,
                    hovered: new Set(),
                    isHovered: false,
                    isPressed: false,
                    hoverSyncQueued: false,
                };

                this.wireButton(group);

                // kept so the button can also be pressed by something that isn't a
                // pointer — see {@link press}. Appended rather than replaced: one key
                // may be declared on more than one spine, and a press means all of them.
                this.buttonGroups.set(key, [...(this.buttonGroups.get(key) ?? []), group]);

                this.collectNestedSpines(targets).forEach((nested) =>
                    log.add(
                        LOG.BUTTONS,
                        nested.spineID,
                        `${key} -> ${this.listOwnAnimations(nested).join(', ') || 'no own animations'} (self)`,
                    ),
                );
            });
        });

        // Only a hit area answers the pointer. A `Spine` is a view, and a view says it contains
        // any point inside its bounding box; Pixi hands an interactive ancestor's mode down to
        // every child, so with one `eventMode = 'static'` container above the scene a skeleton
        // drawn in front of a button — a hero over the reels, a popup — answers for the whole
        // rectangle around it, and the click ends there, on nothing. A skeleton is a hit target
        // only where a `button_` bone makes it one ({@link wireButton}); every other one is made
        // to say no, whatever mode it inherits.
        const targets = new Set(this.buttons.values());

        this.eachSpine(only, (spine) => {
            if (!targets.has(spine)) this.engine.display.shieldFromHitTesting(spine);
        });

        log.close(LOG.BUTTONS);
    }

    /**
     * The button's art as its hit area, in the overlay's own space, read from the slot on every
     * pointer test: whatever the slot holds then — another image keyed by an orientation state,
     * a skin's, a sequence's frame — is what the pointer hits, and an empty slot hits nothing.
     *
     * The overlay stands at the bone, but the attachment is not drawn there: a region carries its
     * own offset, rotation and scale from the bone, a mesh a hull, a bounding box its polygon,
     * and a weighted one follows its bones. `SpinePort.hitPolygon` reads each in bone space,
     * where a slot object lives with its y axis the other way up (see `Spine.updateSlotObject`).
     */
    private liveHitArea(slot: SlotLike): HitArea {
        const { spine } = this.engine;

        return {
            contains: (x, y) => {
                const attachment = spine.slotAttachment(slot);
                const polygon = attachment ? spine.hitPolygon(slot, attachment) : undefined;

                return !!polygon && polygonContains(polygon, x, y);
            },
        };
    }

    /** Walks the registry, narrowed to the given ids when the caller passes a set. */
    private eachSpine(
        only: Set<SpineID> | undefined,
        wire: (spine: T['Spine'], spineID: SpineID) => void,
    ) {
        this.spines.forEach((spine, spineID) => {
            if (only && !only.has(spineID)) return;
            wire(spine, spineID);
        });
    }

    /** Returns the name of the nearest `button_<key>` bone the slot hangs from, if any. */
    private findButtonBoneAncestor(slot: SlotLike): string | undefined {
        for (let bone: BoneLike | null = slot.bone; bone; bone = bone.parent) {
            if (bone.data.name.startsWith(parcePointers.slot.button)) return bone.data.name;
        }
        return undefined;
    }

    /**
     * Turns every hit area of a button into one interactive whole.
     *
     * Pointer events land on the individual targets, but the button's state lives on the
     * group, which keeps the seams between the targets invisible: `hover` and `out` follow
     * the pointer entering and leaving the button as a whole (see {@link queueHoverSync}),
     * and a press is tracked across all of them — so releasing over a *different* target of
     * the same button still counts as `up` + `click` (Pixi would fire only `pointertap` on
     * the shared ancestor, which is not a hit area, and nothing on the button itself), while
     * releasing off the button is the distinct `up_out`.
     */
    private wireButton(group: ButtonGroup<T['Container']>) {
        const { display } = this.engine;

        group.targets.forEach((target) => {
            display.exposeToHitTesting(target);
            display.setInteractive(target, 'static');
            display.setCursor(target, 'pointer');

            display.on(target, 'pointerover', () => {
                group.hovered.add(target);
                this.queueHoverSync(group);
            });
            display.on(target, 'pointerout', () => {
                group.hovered.delete(target);
                this.queueHoverSync(group);
            });
            display.on(target, 'pointerdown', () => {
                group.isPressed = true;
                this.trigger(group, 'down');
            });
            // Pixi dispatches `pointerup` on the released-over target before
            // `pointerupoutside` on the pressed one, so consuming the press here is what
            // keeps a release inside the button from also counting as a release outside it.
            display.on(target, 'pointerup', (event: PointerEventLike) => {
                if (!group.isPressed) return;
                group.isPressed = false;
                this.trigger(group, 'up');
                this.trigger(group, 'click');

                // A touch pointer is gone the moment it lifts — it never hovers, and Pixi
                // fires no `pointerout` for it. Settling the button back down keeps one whose
                // `up` restores the *hovered* look from staying lit after a tap.
                if (event.pointerType === 'touch') {
                    group.hovered.clear();
                    group.isHovered = false;
                    this.trigger(group, 'out');
                }
            });
            display.on(target, 'pointerupoutside', () => {
                if (!group.isPressed) return;
                group.isPressed = false;
                this.trigger(group, 'up_out');
            });
        });
    }

    /**
     * Reconciles the button's hover state with the targets the pointer is over, once per
     * pointer move.
     *
     * A composite button's hit areas are siblings, so moving the pointer from one onto
     * another makes Pixi fire `pointerout` on the first and `pointerover` on the second
     * within the same dispatch. Collapsing both into a single microtask — and triggering
     * only on a real change — means crossing a seam inside the button stays silent, instead
     * of replaying `hover` (and any sound its animation fires) on every internal border.
     */
    private queueHoverSync(group: ButtonGroup<T['Container']>) {
        if (group.hoverSyncQueued) return;
        group.hoverSyncQueued = true;

        queueMicrotask(() => {
            group.hoverSyncQueued = false;

            const isHovered = group.hovered.size > 0;
            if (isHovered === group.isHovered) return;

            group.isHovered = isHovered;
            this.trigger(group, isHovered ? 'hover' : 'out');
        });
    }

    /**
     * Fires one interaction: the button's `<key>_<event>` animation events on the spine
     * declaring it, plus the matching animation on every spine nested inside it.
     *
     * Nested spines are played by instance rather than through an `event_` folder, so other
     * instances of the same skeleton (a second copy of the same button) stay idle.
     */
    private trigger(group: ButtonGroup<T['Container']>, interaction: ButtonInteraction) {
        const { events, animations } = BUTTON_INTERACTIONS[interaction];

        events.forEach((event) =>
            this.animations.playEvent(`${group.key}_${event}`, group.spineID),
        );

        this.collectNestedSpines(group.targets).forEach(({ spineID, spine }) => {
            const animation = animations.find((name) => this.hasAnimation(spine, name));
            if (!animation) return;

            // `restart`, because a pointer re-entering an interaction it is already showing
            // must re-apply — a second `hover` while the first still runs, or the look
            // desyncs from the pointer. The feedback animations pose the same bones, so the
            // allocator keeps them taking turns on one track without a reserved index.
            this.animations.play(spineID, animation, false, { restart: true });
        });
    }

    /**
     * Every registered spine inside the button, the hit areas themselves included.
     *
     * Walks the whole container subtree — nested spines are Pixi children of the spine
     * holding their slot — so a button wrapping a spine that itself nests more spines
     * animates all of them. Resolved per interaction instead of cached at wire time, so
     * spines added to the button later (`addSlotChild`) animate with it too.
     */
    private collectNestedSpines(targets: T['Container'][]): EmbeddedSpine<T>[] {
        const nested = new Map<string, T['Spine']>();

        const walk = (container: T['Container']) => {
            const entry = this.findRegisteredSpine(container);
            if (entry) nested.set(entry.spineID, entry.spine);
            container.children.forEach((child) => walk(child as T['Container']));
        };
        targets.forEach(walk);

        return Array.from(nested, ([spineID, spine]) => ({ spineID, spine }));
    }

    /** The animations a nested spine answers the button's interactions with, for the log. */
    private listOwnAnimations(nested: EmbeddedSpine<T>): string[] {
        const own = Object.values(BUTTON_INTERACTIONS).map(({ animations }) =>
            animations.find((name) => this.hasAnimation(nested.spine, name)),
        );
        return Array.from(new Set(own.filter((animation): animation is string => !!animation)));
    }

    private hasAnimation(spine: T['Spine'], animation: string): boolean {
        return !!spine.state.data.skeletonData.findAnimation(animation);
    }

    /** Resolves a slot object back to its registry entry, if it is a spine instance. */
    private findRegisteredSpine(object: T['Container']): EmbeddedSpine<T> | undefined {
        for (const [spineID, spine] of this.spines) {
            if ((spine as unknown) === object) return { spineID, spine };
        }
        return undefined;
    }

    /**
     * Hangs a render layer in every `layer_<name>` slot. What {@link moveToLayer} moves into one
     * draws at that slot's depth in the scene while it keeps following its own slot: a symbol
     * playing its win over every reel, its neighbours included, whatever skeleton each reel is.
     */
    attachLayers(only?: Set<SpineID>) {
        const { display } = this.engine;

        this.eachSpine(only, (spine, spineID) => {
            spine.skeleton.data.slots.forEach((slot) => {
                if (!slot.name.startsWith(parcePointers.slot.layer)) return;

                if (!display.renderLayer) {
                    if (!this.warnedNoLayers) {
                        console.warn(
                            `[SpineLayout] "${slot.name}": no render layers on ${this.engine.name}`,
                        );
                    }
                    this.warnedNoLayers = true;
                    return;
                }

                const name = slot.name.slice(parcePointers.slot.layer.length);

                if (this.layers.has(name)) {
                    console.warn(
                        `[SpineLayout] "${slot.name}" on "${spineID}" repeats a layer: the first one is kept`,
                    );
                    return;
                }

                // pixi's render layer collects itself even where its parent leaves it out of the
                // build, as a spine does its slot objects: hung bare, it would draw twice
                const host = display.container({ label: slot.name });
                const layer = display.renderLayer(slot.name);

                host.addChild(layer);
                this.engine.spine.attachSlotObject(spine, slot.name, host);
                this.layers.set(name, layer);
            });
        });
    }

    /** Whether the scene has a `layer_<name>` slot to {@link moveToLayer} into. */
    hasLayer(name: string): boolean {
        return this.layers.has(name);
    }

    /**
     * Draws what hangs in a slot — a nested spine by id, or a view `addSlotChild` hung — at the
     * depth of the `layer_<name>` slot. It keeps following its own slot: an empty holder stands
     * in for it there and passes the slot's transform, alpha and visibility on. Undone by
     * {@link leaveLayer}, and by `clear()`.
     *
     * @returns whether it moved: not without that layer, nor for something hung in no slot.
     */
    moveToLayer(target: SpineID | T['Container'], name: string): boolean {
        const { display } = this.engine;
        const layer = this.layers.get(name);
        const child = this.resolveChild(target);

        if (!layer || !child || !display.drawIn) return false;
        if (!this.layered.has(child) && !this.holdPlace(child)) return false;

        display.drawIn(child, layer);
        return true;
    }

    /** Puts what {@link moveToLayer} moved back in its slot, at the slot's own depth. */
    leaveLayer(target: SpineID | T['Container']) {
        const child = this.resolveChild(target);
        const placed = child && this.layered.get(child);

        if (!child || !placed) return;

        this.layered.delete(child);
        this.engine.display.drawIn?.(child);
        this.engine.spine.attachSlotObject(placed.spine, placed.slotName, child);
        placed.holder.destroy();
    }

    private resolveChild(target: SpineID | T['Container']): T['Container'] | undefined {
        return typeof target === 'string' ? this.spines.get(target) : target;
    }

    private holdPlace(child: T['Container']): boolean {
        const found = this.findSlotOf(child);

        if (!found) return false;

        const holder = this.engine.display.container({ label: `holder_${found.slotName}` });

        this.engine.spine.attachSlotObject(found.spine, found.slotName, holder);
        holder.addChild(child);
        this.layered.set(child, { ...found, holder });

        return true;
    }

    private findSlotOf(child: T['Container']): { spine: T['Spine']; slotName: string } | undefined {
        const { spine: port } = this.engine;

        for (const spine of this.spines.values()) {
            const slot = spine.skeleton.data.slots.find(
                (s) => port.getSlotObject(spine, s.name) === child,
            );

            if (slot) return { spine, slotName: slot.name };
        }

        return undefined;
    }

    /**
     * Pixi hit-tests a spine's children in reverse insertion order, while spine-pixi renders
     * slot objects (buttons, nested spines, texts) in skeleton draw order. When two slot objects
     * overlap, the one rendered on top can lose pointer events to the one below it. Reorders each
     * spine's slot-object children to match the draw order so the visually topmost object also
     * receives pointer events first.
     */
    syncSlotObjectsWithDrawOrder(only?: Set<SpineID>) {
        this.eachSpine(only, (spine) => this.engine.spine.syncSlotObjectsWithDrawOrder(spine));
    }

    /**
     * Manually attaches any Pixi.js `Container` into a named slot on a specific spine.
     *
     * The child stays the caller's: the layout never destroys it. {@link releaseSlotChildren}
     * — which `clear()` and the layout's `destroy()` run — detaches it intact, so a game can
     * hang its own objects off bones and keep them across a teardown. A registered spine of
     * the layout's own is the exception: it is the layout's, wherever it is hung.
     */
    addSlotChild(spineID: string, slotName: string, child: T['Container']) {
        const spine = this.spines.get(spineID);
        if (!spine) {
            console.error(`Spine "${spineID}" not found`);
            return;
        }

        const slot = spine.skeleton.data.slots.find((s) => s.name === slotName);
        if (!slot) {
            console.error(`Slot "${slotName}" not found`, spine.skeleton.data.slots);
            return;
        }

        log.add(LOG.ADD_SLOT_CHILD, spineID, `${child} -> "${slotName}"`);
        // Attaching replaces whatever hung on the slot, so stop tracking it.
        this.forgetSlotChildren(spine, slot.name);
        this.engine.spine.attachSlotObject(spine, slot.name, child);

        if (!this.isRegisteredSpine(child)) {
            this.slotChildren.set(child, { spineID, slotName: slot.name, child, spine });
        }
    }

    /**
     * Detaches every child {@link addSlotChild} added, without destroying any of them, and
     * returns each with the spine and slot it hung on — the way the caller's objects come back
     * before the spines go, and what a rebuild hangs on the same slots of the new scene.
     */
    releaseSlotChildren(): ReleasedSlotChild<T['Container']>[] {
        const released = [...this.slotChildren.values()].map(({ spineID, slotName, child }) => ({
            spineID,
            slotName,
            child,
        }));

        this.slotChildren.forEach(({ spine, child }) => {
            this.engine.spine.detachSlotObject(spine, child);
        });
        this.slotChildren.clear();

        return released;
    }

    /**
     * Detaches what hangs off a spine's slot — or `slotOrChild` itself, wherever it hangs on that
     * spine — without destroying it, and stops tracking it: a child taken back by hand is not held
     * until the next clear.
     */
    removeSlotChild(spine: T['Spine'], slotOrChild: string | T['Container']) {
        this.engine.spine.detachSlotObject(spine, slotOrChild);
        this.forgetSlotChildren(spine, slotOrChild);
    }

    private forgetSlotChildren(spine: T['Spine'], slotOrChild: string | T['Container']) {
        this.slotChildren.forEach((entry, child) => {
            if (
                entry.spine === spine &&
                (child === slotOrChild || entry.slotName === slotOrChild)
            ) {
                this.slotChildren.delete(child);
            }
        });
    }

    private isRegisteredSpine(object: T['Container']): boolean {
        return this.findRegisteredSpine(object) !== undefined;
    }

    /**
     * Presses a button by key, as if it had been clicked.
     *
     * Runs the same `down` → `up` → `click` sequence {@link wireButton} runs for a
     * pointer, so a keyboard shortcut gets the button's press animation and its
     * `<key>_<event>` events, not just the listener — the button looks pressed
     * because it *is* pressed, through the one path.
     *
     * A press already in progress is left alone: holding the key while the mouse is
     * down must not release the pointer's press out from under it.
     *
     * @returns whether any button carries this key.
     */
    press(key: string): boolean {
        const groups = this.buttonGroups.get(key);

        if (!groups?.length) return false;

        groups.forEach((group) => {
            if (group.isPressed) return;

            this.trigger(group, 'down');
            this.trigger(group, 'up');
            this.trigger(group, 'click');
        });

        return true;
    }

    clear() {
        [...this.layered.keys()].forEach((child) => this.leaveLayer(child));
        this.layers.clear();
        this.releaseSlotChildren();
        this.buttons.clear();
        this.buttonGroups.clear();
    }
}
