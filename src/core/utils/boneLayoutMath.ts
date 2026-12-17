import type { BonePose, PointLike, RectLike } from '../../engine/Engine.js';
import type { BoneLayoutReferencePose } from '../config/boneLayout.js';

/** Axis-aligned envelope of a reference rectangle in its bone parent's coordinates. */
export function transformedBounds(pose: BoneLayoutReferencePose, bounds: RectLike): RectLike {
    const radians = Math.PI / 180;
    const angleX = ((pose.rotation ?? 0) + (pose.shearX ?? 0)) * radians;
    const angleY = ((pose.rotation ?? 0) + 90 + (pose.shearY ?? 0)) * radians;
    const a = Math.cos(angleX) * pose.scaleX;
    const b = Math.sin(angleX) * pose.scaleX;
    const c = Math.cos(angleY) * pose.scaleY;
    const d = Math.sin(angleY) * pose.scaleY;
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    const width = Math.abs(a) * bounds.width + Math.abs(c) * bounds.height;
    const height = Math.abs(b) * bounds.width + Math.abs(d) * bounds.height;
    return {
        x: pose.x + a * x + c * y - width / 2,
        y: pose.y + b * x + d * y - height / 2,
        width,
        height,
    };
}

/** The reference envelope at factor 1 and the point of it placed at the viewport's align point. */
export function referenceGeometry(
    reference: BoneLayoutReferencePose,
    bounds: RectLike,
    align: { x?: number; y?: number } = {},
    pivot?: { x: number; y: number },
): { box: RectLike; point: PointLike } {
    const box = transformedBounds({ ...reference, x: 0, y: 0 }, bounds);
    const point = pivot
        ? transformedBounds({ ...reference, x: 0, y: 0 }, { ...pivot, width: 0, height: 0 })
        : { x: box.x + box.width * (align.x ?? 0.5), y: box.y + box.height * (align.y ?? 0.5) };
    return { box, point };
}

export function fitFactor(
    box: RectLike,
    viewport: RectLike,
    fit: 'contain' | 'width',
    maximum = Infinity,
    limits?: { width: number; height: number },
): number {
    if (box.width <= 1e-12 || box.height <= 1e-12) return 1;
    return Math.min(
        maximum,
        (limits?.width ?? Infinity) / box.width,
        (limits?.height ?? Infinity) / box.height,
        viewport.width / box.width,
        fit === 'contain' ? viewport.height / box.height : Infinity,
    );
}

/** Fit a stable authored envelope, retaining animated translation and scale relative to it. */
export function fitReference(
    pose: BonePose,
    reference: BoneLayoutReferencePose,
    bounds: RectLike,
    viewport: RectLike,
    fit: 'contain' | 'width',
    align: { x?: number; y?: number } = {},
    maximum = Infinity,
    pivot?: { x: number; y: number },
    limits?: { width: number; height: number },
): number {
    const { box, point } = referenceGeometry(reference, bounds, align, pivot);
    if (box.width <= 1e-12 || box.height <= 1e-12) return 1;
    const factor = fitFactor(box, viewport, fit, maximum, limits);
    const x = align.x ?? 0.5;
    const y = align.y ?? 0.5;
    pose.x += viewport.x + viewport.width * x - point.x * factor - reference.x;
    pose.y += viewport.y + viewport.height * y - point.y * factor - reference.y;
    return factor;
}

/** A uniform scale about the animated bone origin that covers every viewport corner. */
export function coverScale(
    pose: BonePose,
    bounds: RectLike,
    viewport: RectLike,
    minimum: number,
    allowShift = false,
): number {
    const radians = Math.PI / 180;
    const angleX = (pose.rotation + pose.shearX) * radians;
    const angleY = (pose.rotation + 90 + pose.shearY) * radians;
    const axisX = Math.cos(angleX) * pose.scaleX;
    const axisY = Math.sin(angleX) * pose.scaleX;
    const crossX = Math.cos(angleY) * pose.scaleY;
    const crossY = Math.sin(angleY) * pose.scaleY;
    const determinant = axisX * crossY - crossX * axisY;
    if (Math.abs(determinant) < 1e-12) return 1;
    let lower = minimum;
    let upper = Infinity;
    let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
    const constrain = (point: number, min: number, max: number) => {
        if (min < 0) lower = Math.max(lower, point / min);
        else if (min > 0) upper = Math.min(upper, point / min);
        else if (point < -1e-8) upper = -1;
        if (max > 0) lower = Math.max(lower, point / max);
        else if (max < 0) upper = Math.min(upper, point / max);
        else if (point > 1e-8) upper = -1;
    };
    for (let corner = 0; corner < 4; corner++) {
        const x = viewport.x + (corner & 1 ? viewport.width : 0) - pose.x;
        const y = viewport.y + (corner & 2 ? viewport.height : 0) - pose.y;
        const localX = (crossY * x - crossX * y) / determinant;
        const localY = (axisX * y - axisY * x) / determinant;
        minX = Math.min(minX, localX);
        maxX = Math.max(maxX, localX);
        minY = Math.min(minY, localY);
        maxY = Math.max(maxY, localY);
        constrain(localX, bounds.x, bounds.x + bounds.width);
        constrain(localY, bounds.y, bounds.y + bounds.height);
    }
    if (upper < lower - 1e-8) {
        if (!allowShift) {
            throw new Error(
                'Bone layout cover cannot reach this viewport by scaling about the bone origin; enable coverFallback: "shift" or change reference bounds',
            );
        }
        lower = Math.max(minimum, (maxX - minX) / bounds.width, (maxY - minY) / bounds.height);
        const shiftX = Math.min(
            Math.max(0, maxX - lower * (bounds.x + bounds.width)),
            minX - lower * bounds.x,
        );
        const shiftY = Math.min(
            Math.max(0, maxY - lower * (bounds.y + bounds.height)),
            minY - lower * bounds.y,
        );
        pose.x += axisX * shiftX + crossX * shiftY;
        pose.y += axisY * shiftX + crossY * shiftY;
    }
    return lower;
}
