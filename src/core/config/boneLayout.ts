import type { RectLike } from '../../engine/Engine.js';

export type BoneLayoutBounds = RectLike | { spine: string; slot?: string };
export type BoneLayoutLength = number | `${number}%`;

export interface BoneLayoutOptions {
    referenceHeight?: number;
    maxHeight?: BoneLayoutLength;
    referenceBounds?: BoneLayoutBounds;
    fit?: 'cover';
    coverFallback?: 'shift';
    viewport?: string;
    minScale?: number;
    anchor?: { x?: number; y?: number };
    when?: { orientation?: 'portrait' | 'landscape'; slot?: string };
    follow?: {
        sources: string[];
        selection?: 'single' | 'mostVisible';
        clamp?: {
            viewport: string;
            marginLeft: number;
            referenceBounds: BoneLayoutBounds;
            orientation?: 'portrait' | 'landscape';
            group?: string;
        };
    };
}

export interface BoneLayoutSettings {
    version: 1;
    bindings: (BoneLayoutOptions & { spine: string; bone: string })[];
}

export const BONE_LAYOUT_SETTINGS_FILE = 'bone-layout.json';
