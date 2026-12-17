import type { RectLike } from '../../engine/Engine.js';

export type BoneLayoutBounds = RectLike | { spine: string; slot?: string };
export type BoneLayoutLength = number | `${number}%`;
export type BoneLayoutReferencePose = {
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
    rotation?: number;
    shearX?: number;
    shearY?: number;
};

export interface BoneLayoutOptions {
    enabled?: boolean;
    referenceHeight?: number;
    referenceWidth?: number;
    maxHeight?: BoneLayoutLength;
    maxWidth?: BoneLayoutLength;
    offset?: { x: number; y: number; scaleWith?: string };
    referenceBounds?: BoneLayoutBounds;
    fit?: 'cover' | 'contain' | 'width';
    referencePose?: BoneLayoutReferencePose;
    align?: { x?: number; y?: number };
    /** Bone-local point placed at align; independent of the rectangle used for fitting. */
    pivot?: { x: number; y: number };
    /** Fractional subrectangle of the viewport, after resolving above. */
    region?: { x: number; y: number; width: number; height: number };
    above?: string;
    /** Limit the area above the `above` sibling to that sibling's horizontal span. */
    spanAbove?: boolean;
    maxScale?: number | { bone: string };
    /**
     * Smallest fraction of its full size the block may shrink to (`maxScale` above a sibling,
     * its own fit otherwise). Past it, the block it stands `above` shrinks to make room.
     */
    shrink?: { min: number };
    coverFallback?: 'shift';
    viewport?: string;
    minScale?: number;
    anchor?: { x?: number; y?: number };
    when?: { orientation?: 'portrait' | 'landscape'; slot?: string };
    follow?: {
        sources: string[];
        selection?: 'single' | 'mostVisible';
        scale?: boolean;
        clamp?: {
            viewport: string;
            marginLeft: number;
            referenceBounds: BoneLayoutBounds;
            orientation?: 'portrait' | 'landscape';
            group?: string;
        };
    };
}

/** One rule of a settings document: the options of one bone of one spine. */
export type BoneLayoutBinding = BoneLayoutOptions & { spine: string; bone: string };

export interface BoneLayoutSettings {
    version: 1;
    bindings: BoneLayoutBinding[];
    /**
     * Rules that replace a binding of the same spine/bone, whole, while the layout is in that
     * orientation (see `BoneLayoutController.setOrientation`). Each must name a binding of
     * `bindings`.
     */
    orientations?: { portrait?: BoneLayoutBinding[]; landscape?: BoneLayoutBinding[] };
}

export const BONE_LAYOUT_SETTINGS_FILE = 'bone-layout.json';
