import type { ImageBackend, Placement } from './pack.js';

/**
 * Decodes with `createImageBitmap` and composites on an `OffscreenCanvas`, so it runs on a main
 * thread and in a worker alike.
 *
 * Images are decoded straight (`premultiplyAlpha: 'none'`) and with no colour conversion, so the
 * pixels drawn are the file's own. A 2D canvas keeps its pixels premultiplied, so a page is
 * premultiplied on the canvas and straight again once encoded (`convertToBlob`). Upload a page
 * canvas with `premultiply-alpha-on-upload`, which WebGL honours for a canvas; it ignores it for an
 * `ImageBitmap`, so a page decoded back from its PNG needs `premultiplyAlpha: 'premultiply'`.
 */
export const browserBackend: ImageBackend<ImageBitmap, OffscreenCanvas> = {
    async decode(bytes, path) {
        return createImageBitmap(
            new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeOf(path) }),
            {
                premultiplyAlpha: 'none',
                colorSpaceConversion: 'none',
            },
        );
    },

    size(image) {
        return { width: image.width, height: image.height };
    },

    async pixels(image) {
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext('2d', { willReadFrequently: true })!;

        context.drawImage(image, 0, 0);

        // Read back through the premultiplied canvas: alpha comes back exact, the colour of a
        // translucent pixel may not, and an opaque one does. Trimming reads alpha, or the colour
        // of an image with no alpha at all, so the box is the same as from the file.
        return context.getImageData(0, 0, image.width, image.height).data;
    },

    async compose(width, height, placements) {
        const canvas = new OffscreenCanvas(width, height);

        drawPlacements(canvas.getContext('2d')!, placements);

        return canvas;
    },

    async resize(image, crop, width, height) {
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext('2d')!;

        context.imageSmoothingQuality = 'high';
        context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);

        return createImageBitmap(canvas);
    },

    release(image) {
        image.close();
    },
};

/** Draws each placement at its place on the page, turned when `rotated`. */
export function drawPlacements(
    context: OffscreenCanvasRenderingContext2D,
    placements: readonly Placement<CanvasImageSource>[],
) {
    for (const { image, x, y, crop, rotated } of placements) {
        // `rotate:90` is the image turned a quarter counterclockwise on the page.
        if (rotated) context.setTransform(0, -1, 1, 0, x, y + crop.width);
        else context.setTransform(1, 0, 0, 1, x, y);

        context.drawImage(
            image,
            crop.x,
            crop.y,
            crop.width,
            crop.height,
            0,
            0,
            crop.width,
            crop.height,
        );
    }

    context.resetTransform();
}

function mimeOf(path: string): string {
    const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase();

    if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
    if (extension === 'webp') return 'image/webp';

    return 'image/png';
}
