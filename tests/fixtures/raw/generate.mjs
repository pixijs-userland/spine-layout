// Writes the raw-export fixtures beside this file: `node tests/fixtures/raw/generate.mjs`.
// Every image is a few pixels of flat colour inside a transparent margin, so trimming shows.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = dirname(fileURLToPath(import.meta.url));

let hue = 0;

/** A `width` × `height` PNG: a block of one colour, `margin` transparent pixels in from each edge. */
async function png(width, height, margin = 1) {
    hue = (hue + 47) % 256;
    const pixels = Buffer.alloc(width * height * 4);

    for (let y = margin; y < height - margin; y++) {
        for (let x = margin; x < width - margin; x++) {
            const at = (y * width + x) * 4;

            pixels.set([hue, 255 - hue, (x * 31 + y * 17) % 256, x === margin ? 128 : 255], at);
        }
    }

    return sharp(pixels, { raw: { width, height, channels: 4 } })
        .png()
        .toBuffer();
}

async function write(file, contents) {
    mkdirSync(dirname(join(ROOT, file)), { recursive: true });
    writeFileSync(join(ROOT, file), typeof contents === 'string' ? contents : await contents);
}

const skeleton = (attachments, extra = {}) =>
    `${JSON.stringify(
        {
            skeleton: { hash: 'fixture', spine: '4.3.23', x: 0, y: 0, width: 64, height: 64 },
            bones: [{ name: 'root' }],
            slots: Object.keys(attachments).map((slot) => ({ name: slot, bone: 'root' })),
            skins: [{ name: 'default', attachments }],
            animations: {},
            ...extra,
        },
        null,
        4,
    )}\n`;

const region = (width, height, more = {}) => ({ width, height, ...more });

/** A quad mesh over the whole region. */
const mesh = (width, height, more = {}) => ({
    type: 'mesh',
    uvs: [1, 1, 0, 1, 0, 0, 1, 0],
    triangles: [1, 2, 3, 1, 3, 0],
    vertices: [
        width / 2,
        -height / 2,
        -width / 2,
        -height / 2,
        -width / 2,
        height / 2,
        width / 2,
        height / 2,
    ],
    hull: 4,
    width,
    height,
    ...more,
});

for (const folder of ['flat', 'sequence', 'oversized', 'siblings', 'ignored']) {
    rmSync(join(ROOT, folder), { recursive: true, force: true });
}

// flat: a skin's `spine/` with one shared `img/`, a skeleton that draws nothing, and a stray image.
await write('flat/spine/root.json', skeleton({}));
await write(
    'flat/spine/symbol.json',
    skeleton({ main: { H1: region(8, 8) }, blur: { 'blur/H1': region(8, 12) } }),
);
await write(
    'flat/spine/bg.json',
    skeleton({ bg: { bg: region(16, 10) }, cloth: { cloth: mesh(9, 7) } }),
);
await write('flat/spine/img/symbol/H1.png', png(8, 8));
await write('flat/spine/img/symbol/blur/H1.png', png(8, 12, 2));
await write('flat/spine/img/bg/bg.png', png(16, 10));
await write('flat/spine/img/bg/cloth.png', png(9, 7, 2));
await write('flat/spine/img/unused.png', png(4, 4));

// sequence: a cut of Cloak and Dagger's `bg` — a sequence `hooded_dagger/frame_` of 12 frames
// with two digits (`frame_01` … `frame_12`), a mesh sequence counted from 0 with no padding, and
// a plain region beside them.
await write(
    'sequence/spine/bg.json',
    skeleton({
        bg: { bg: region(12, 12) },
        char_hooded_dagger: {
            hooded_dagger: region(6, 10, {
                path: 'hooded_dagger/frame_',
                sequence: { count: 12, digits: 2 },
            }),
        },
        flag: { flag: mesh(5, 5, { path: 'flag/wave', sequence: { count: 3, start: 0 } }) },
    }),
);
await write('sequence/spine/img/bg/bg.png', png(12, 12));

for (let frame = 1; frame <= 12; frame++) {
    await write(
        `sequence/spine/img/bg/hooded_dagger/frame_${String(frame).padStart(2, '0')}.png`,
        png(6, 10, 1 + (frame % 2)),
    );
}

for (let frame = 0; frame < 3; frame++) {
    await write(`sequence/spine/img/bg/flag/wave${frame}.png`, png(5, 5));
}

// oversized: one image wider than a 2048 page holds, beside two that fit.
await write(
    'oversized/spine/big.json',
    skeleton({ wide: { wide: region(2100, 6) }, a: { a: region(6, 6) }, b: { b: region(7, 5) } }),
);
await write('oversized/spine/img/wide.png', png(2100, 6, 0));
await write('oversized/spine/img/a.png', png(6, 6));
await write('oversized/spine/img/b.png', png(7, 5));

// siblings: two skeletons of one rig sharing `img/`. `hero/` and `heroBlue/` fence each
// other's `torso`; `wing` exists only as frames, two of one rank (`a/` and `fx/`).
await write(
    'siblings/spine/hero.json',
    skeleton({ torso: { torso: region(6, 8) }, wing: { wing: region(4, 6) } }),
);
await write('siblings/spine/heroBlue.json', skeleton({ torso: { torso: region(6, 8) } }));
await write('siblings/spine/img/hero/torso.png', png(6, 8));
await write('siblings/spine/img/heroBlue/torso.png', png(6, 8));
await write('siblings/spine/img/fx/wing_00.png', png(4, 6));
await write('siblings/spine/img/fx/wing_01.png', png(4, 6));
await write('siblings/spine/img/a/wing_00.png', png(4, 6));

// ignored: an editor folder holding skeletons of its own, which a caller skips before loading.
await write('ignored/spine/root.json', skeleton({ logo: { logo: region(6, 6) } }));
await write('ignored/spine/img/logo.png', png(6, 6));
await write(
    'ignored/.editor{ignore}/.ai/skeletons/root.json',
    skeleton({ draft: { draft: region(6, 6) } }),
);
await write('ignored/.editor{ignore}/.ai/skeletons/img/draft.png', png(6, 6));
