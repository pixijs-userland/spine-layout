// @vitest-environment happy-dom
import * as SP43 from '@esotericsoftware/spine-pixi-v8';
import { CanvasRenderer, Container, RendererType, Ticker } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPixi8Engine, SpineLayout } from '../../../src/index';
import { esotericRuntime } from '../../../src/runtimes';
import { pagesOf, spineExport } from './exports';

Ticker.shared.autoStart = false;
Ticker.shared.stop();

interface Pipe {
    addRenderable(renderable: unknown, instructionSet: unknown): void;
}

interface Started {
    renderPipes: Record<string, Pipe>;
    renderGroup: { _updateRenderGroups(group: unknown): void };
    config: { systems: unknown; renderPipes: unknown; renderPipeAdaptors: unknown };
    _addSystems(systems: unknown): void;
    _addPipes(pipes: unknown, adaptors: unknown): void;
}

const engine = createPixi8Engine({ runtimes: [esotericRuntime(SP43)] });

// spine-pixi-v8 draws a spine whole on a canvas renderer, its slot objects left out: the pipe
// takes the GPU path, which collects them in draw order
const renderer = (() => {
    const started = new CanvasRenderer() as unknown as Started;
    started._addSystems(started.config.systems);
    started._addPipes(started.config.renderPipes, started.config.renderPipeAdaptors);
    Object.defineProperty(started, 'type', { value: RendererType.WEBGL });
    return started;
})();

const asData = (name: string, slots: string[] = []) => {
    const { skeleton, atlasText } = spineExport('okButton-4.3');
    slots.forEach((slot) => skeleton.slots.push({ name: slot, bone: 'okButton' }));
    return { name, skeleton, atlasText, textures: pagesOf(atlasText) };
};

/** `root` holds the reels `a` and `b`, then the layer `front`, in that draw order. */
async function scene() {
    const layout = new SpineLayout({ engine });

    await layout.loadInstancesFromDataArray([
        asData('root', ['spine_a', 'spine_b', 'layer_front']),
        asData('a'),
        asData('b'),
    ]);

    const stage = new Container({ isRenderGroup: true });
    stage.addChild(layout.view as unknown as Container);

    const drawn: unknown[] = [];
    const pipe = renderer.renderPipes['spine-4.3'];
    const add = pipe.addRenderable.bind(pipe);
    vi.spyOn(pipe, 'addRenderable').mockImplementation((renderable, set) => {
        drawn.push(renderable);
        add(renderable, set);
    });

    const ids = new Map(['root', 'a', 'b'].map((id) => [layout.getSpineByID(id), id]));

    /** The spines in the order a render draws them. */
    const order = () => {
        ids.forEach((_, spine) => engine.spine.update(spine!, 0.1));
        drawn.length = 0;
        (stage.renderGroup as unknown as { structureDidChange: boolean }).structureDidChange = true;
        renderer.renderGroup._updateRenderGroups(stage.renderGroup);
        return drawn.map((spine) => ids.get(spine as never));
    };

    return { layout, stage, order };
}

describe('layer_ slots on pixi 8', () => {
    afterEach(() => vi.restoreAllMocks());

    it('draws a nested spine moved to a layer at the layer slot, and back in its own slot after', async () => {
        const { layout, stage, order } = await scene();

        expect(layout.scene.hasLayer('front')).toBe(true);
        expect(order()).toEqual(['root', 'a', 'b']);

        expect(layout.scene.moveToLayer('a', 'front')).toBe(true);
        expect(order()).toEqual(['root', 'b', 'a']);

        layout.scene.leaveLayer('a');
        expect(order()).toEqual(['root', 'a', 'b']);
        expect(engine.spine.getSlotObject(layout.getSpineByID('root')!, 'spine_a')).toBe(
            layout.getSpineByID('a'),
        );

        stage.destroy({ children: true });
    });

    it('keeps the moved spine on its slot transform', async () => {
        const { layout, stage, order } = await scene();
        const a = layout.getSpineByID('a') as unknown as Container;

        order();
        const before = a.getGlobalPosition();

        layout.scene.moveToLayer('a', 'front');
        order();

        expect(a.getGlobalPosition()).toEqual(before);

        stage.destroy({ children: true });
    });

    it('moves nothing without such a layer, and puts everything back on reset', async () => {
        const { layout, stage } = await scene();
        const root = layout.getSpineByID('root')!;
        const a = layout.getSpineByID('a') as unknown as Container;

        expect(layout.scene.moveToLayer('a', 'missing')).toBe(false);
        expect(engine.spine.getSlotObject(root, 'spine_a')).toBe(a);

        layout.scene.moveToLayer('a', 'front');
        layout.scene.clear();

        expect(engine.spine.getSlotObject(root, 'spine_a')).toBe(a);
        expect(a.parentRenderLayer).toBeNull();
        expect(layout.scene.hasLayer('front')).toBe(false);

        stage.destroy({ children: true });
    });
});
