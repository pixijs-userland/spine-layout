// Packs the package as `npm publish` does and imports every entry of the tarball in plain Node, the
// way a Node consumer or an un-inlined Vitest dependency loads it. A relative import without `.js`
// fails here, not in Vite; so does a file the `files` list leaves out of the tarball.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { name, exports } = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));

// Under the repo's node_modules, so the unpacked copy finds its dependencies there. The folder's own
// package.json keeps Node from resolving the name to this repo by self-reference.
const consumer = `${root}node_modules/.cache/check-node-esm/`;
const unpacked = `${consumer}node_modules/${name}/`;
rmSync(consumer, { recursive: true, force: true });
mkdirSync(unpacked, { recursive: true });
writeFileSync(`${consumer}package.json`, '{ "private": true, "type": "module" }\n');

const [{ filename }] = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--pack-destination', consumer], { cwd: root, encoding: 'utf8' }),
);
execFileSync('tar', ['-xzf', `${consumer}${filename}`, '-C', unpacked, '--strip-components=1']);

// A module's imports resolve from where it lives, so the probe is written into the consumer folder.
const specifiers = Object.keys(exports).map((entry) => (entry === '.' ? name : `${name}${entry.slice(1)}`));
const probe = `${consumer}probe.mjs`;
writeFileSync(
    probe,
    `let failed = false;
for (const specifier of ${JSON.stringify(specifiers)}) {
    try {
        await import(specifier, specifier.endsWith('.json') ? { with: { type: 'json' } } : undefined);
        console.log(\`ok   \${specifier}\`);
    } catch (error) {
        failed = true;
        console.error(\`FAIL \${specifier}: \${error.message.split('\\n')[0]}\`);
    }
}
if (failed) process.exit(1);
`,
);

try {
    console.log(`imports from ${filename}`);
    execFileSync(process.execPath, [probe], { stdio: 'inherit' });
} catch {
    process.exitCode = 1;
} finally {
    rmSync(consumer, { recursive: true, force: true });
}
