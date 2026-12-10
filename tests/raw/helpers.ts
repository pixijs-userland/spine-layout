import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import sharp from 'sharp';
import type { RawFile } from '../../src/raw/index.js';

export const FIXTURES = resolve(__dirname, '../fixtures/raw');

/** Every file of a fixture folder, as a caller hands them in: paths relative to it, sorted. */
export function fixtureFiles(folder: string): RawFile[] {
    const root = join(FIXTURES, folder);

    return (
        readdirSync(root, { recursive: true, withFileTypes: true }) as import('node:fs').Dirent[]
    )
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .map((file) => ({
            path: relative(root, file).split(sep).join('/'),
            size: statSync(file).size,
            stamp: String(statSync(file).size),
            read: async () => new Uint8Array(readFileSync(file)),
        }))
        .sort((a, b) => (a.path < b.path ? -1 : 1));
}

export const readJson = async (file: RawFile): Promise<unknown> =>
    JSON.parse(new TextDecoder().decode(await file.read()));

type Pixels = { data: Uint8ClampedArray; width: number; height: number };

/**
 * Just enough of `createImageBitmap` and `OffscreenCanvas` for the browser backend to run under
 * Node: decoding through sharp, a 2D context that copies pixels (no blending, so straight alpha
 * stays straight, where a real canvas premultiplies) under an axis-aligned transform.
 */
export function fakeCanvasGlobals() {
    class FakeBitmap implements Pixels {
        closed = false;
        constructor(
            public data: Uint8ClampedArray,
            public width: number,
            public height: number,
        ) {}
        close() {
            this.closed = true;
        }
    }

    class FakeContext {
        transform = [1, 0, 0, 1, 0, 0];
        imageSmoothingQuality = 'low';
        constructor(private canvas: FakeCanvas) {}
        setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
            this.transform = [a, b, c, d, e, f];
        }
        resetTransform() {
            this.transform = [1, 0, 0, 1, 0, 0];
        }
        drawImage(image: Pixels, ...args: number[]) {
            const [sx, sy, sw, sh, dx, dy, dw, dh] =
                args.length === 2
                    ? [0, 0, image.width, image.height, args[0], args[1], image.width, image.height]
                    : args;
            const [a, b, c, d, e, f] = this.transform;
            const target = this.canvas;

            for (let v = 0; v < dh; v++) {
                for (let u = 0; u < dw; u++) {
                    const lx = dx + u + 0.5;
                    const ly = dy + v + 0.5;
                    const px = Math.floor(a * lx + c * ly + e);
                    const py = Math.floor(b * lx + d * ly + f);

                    if (px < 0 || py < 0 || px >= target.width || py >= target.height) continue;

                    const from =
                        ((sy + Math.floor(((v + 0.5) * sh) / dh)) * image.width +
                            sx +
                            Math.floor(((u + 0.5) * sw) / dw)) *
                        4;
                    const to = (py * target.width + px) * 4;

                    target.data.set(image.data.subarray(from, from + 4), to);
                }
            }
        }
        getImageData(x: number, y: number, width: number, height: number) {
            const data = new Uint8ClampedArray(width * height * 4);

            for (let row = 0; row < height; row++) {
                const from = ((y + row) * this.canvas.width + x) * 4;

                data.set(this.canvas.data.subarray(from, from + width * 4), row * width * 4);
            }

            return { data, width, height };
        }
    }

    class FakeCanvas implements Pixels {
        data: Uint8ClampedArray;
        constructor(
            public width: number,
            public height: number,
        ) {
            this.data = new Uint8ClampedArray(width * height * 4);
        }
        getContext() {
            return new FakeContext(this);
        }
    }

    const decoded: FakeBitmap[] = [];

    const createImageBitmap = async (source: Blob | FakeCanvas) => {
        if (source instanceof FakeCanvas) {
            return new FakeBitmap(source.data.slice(), source.width, source.height);
        }

        const { data, info } = await sharp(Buffer.from(await source.arrayBuffer()))
            .ensureAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });
        const bitmap = new FakeBitmap(new Uint8ClampedArray(data), info.width, info.height);

        decoded.push(bitmap);

        return bitmap;
    };

    return { createImageBitmap, OffscreenCanvas: FakeCanvas, decoded };
}

/** A PNG page's pixels, straight RGBA. */
export async function pngPixels(png: Buffer): Promise<Pixels> {
    const { data, info } = await sharp(png)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

    return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
}
