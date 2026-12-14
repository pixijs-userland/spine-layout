import { Assets } from 'pixi.js';
import type { AssetsPort } from '../../engine/Engine.js';

export const assetsPort: AssetsPort = {
    get: <A = unknown>(alias: string) => Assets.get<A>(alias),
    has: (alias) => Assets.cache.has(alias),
};
