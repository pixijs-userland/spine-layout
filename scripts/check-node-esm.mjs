// Imports every entry of the built package in plain Node, the way a Node consumer or an
// un-inlined Vitest dependency loads it: a relative import without `.js` fails here, not in Vite.
import { readFileSync } from 'node:fs';

const { name, exports } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
let failed = false;
for (const entry of Object.keys(exports)) {
    const specifier = entry === '.' ? name : `${name}${entry.slice(1)}`;
    try {
        await import(specifier);
        console.log(`ok   ${specifier}`);
    } catch (error) {
        failed = true;
        console.error(`FAIL ${specifier}: ${error.message.split('\n')[0]}`);
    }
}
if (failed) process.exit(1);
