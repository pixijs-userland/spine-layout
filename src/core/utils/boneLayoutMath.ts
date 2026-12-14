import type { BonePose, RectLike } from '../../engine/Engine.js';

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
