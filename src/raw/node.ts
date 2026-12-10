import sharp from 'sharp';
import type { ImageBackend } from './pack.js';

/** An image decoded by sharp: straight-alpha RGBA, four bytes a pixel. */
export interface SharpImage {
    data: Buffer;
    width: number;
    height: number;
}

const RGBA = 4;

const rawInput = (image: SharpImage) =>
    sharp(image.data, { raw: { width: image.width, height: image.height, channels: RGBA } });

/** Decodes and composites with sharp; a page is a PNG. Node only, so browsers never load sharp. */
export const nodeBackend: ImageBackend<SharpImage, Buffer> = {
    async decode(bytes) {
        const { data, info } = await sharp(bytes)
            .ensureAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });

        return { data, width: info.width, height: info.height };
    },

    size(image) {
        return { width: image.width, height: image.height };
    },

    async pixels(image) {
        return image.data;
    },

    async compose(width, height, placements) {
        const composite = await Promise.all(
            placements.map(async ({ image, x, y, crop, rotated }) => {
                let piece = rawInput(image).extract({
                    left: crop.x,
                    top: crop.y,
                    width: crop.width,
                    height: crop.height,
                });

                // `rotate:90` is the image turned a quarter counterclockwise on the page.
                if (rotated) piece = sharp(await piece.png().toBuffer()).rotate(-90);

                return { input: await piece.png().toBuffer(), left: x, top: y };
            }),
        );

        return sharp({
            create: { width, height, channels: RGBA, background: { r: 0, g: 0, b: 0, alpha: 0 } },
        })
            .composite(composite)
            .png()
            .toBuffer();
    },

    async resize(image, crop, width, height) {
        // libvips premultiplies around a resize, so a sprite's transparent edge does not bleed a
        // halo of its own colour into the pixels the downscale invents.
        const { data, info } = await sharp(
            await rawInput(image)
                .extract({ left: crop.x, top: crop.y, width: crop.width, height: crop.height })
                .png()
                .toBuffer(),
        )
            .resize(width, height, { kernel: 'lanczos3' })
            .ensureAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });

        return { data, width: info.width, height: info.height };
    },
};
