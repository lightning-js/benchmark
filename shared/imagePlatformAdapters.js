import { runImageBenchmark } from './imageBenchmark.js';

/**
 * Platform adapters for the shared image-loading benchmark. Each adapter
 * only receives its framework's own objects (no framework imports here, so
 * every framework bundle can include this file) and returns a
 * `loadImages(urls)` promise that resolves when every texture-loaded /
 * texture-failed event has fired.
 */

/**
 * Lightning 3 renderer: one node per item at its grid position shows the
 * image; the load is tracked on the texture's own `loaded` / `failed`
 * events (not the node event) because CoreNode deliberately suppresses
 * `loaded` for 1x1 textures.
 */
export const runRendererImageBenchmark = async (renderer, parent = renderer.root) => {
  return runImageBenchmark({
    loadImages: (items) => new Promise((resolve) => {
      const nodes = [];
      const textures = [];
      const errors = [];
      let pending = items.length;
      if (pending === 0) return resolve({ failedLoads: 0 });
      const finish = () => {
        if (--pending > 0) return;
        for (const node of nodes) node.destroy();
        for (const tex of textures) tex.destroy();
        resolve({ failedLoads: errors.length, errors });
      };
      for (const item of items) {
        const tex = renderer.createTexture('ImageTexture', { src: item.src });
        textures.push(tex);
        const node = renderer.createNode({
          x: item.x,
          y: item.y,
          w: item.w,
          h: item.h,
          texture: tex,
          parent,
        });
        nodes.push(node);
        tex.once('loaded', finish);
        tex.once('failed', () => {
          errors.push(item.src);
          finish();
        });
        renderer.stage.txManager.loadTexture(tex);
      }
    }),
  });
};

/**
 * FTL: an element with an image `texture` loads it through the texture
 * manager; the texture fires `signals.loaded` / `signals.failed` once the
 * GPU upload completes.
 */
export const runFtlImageBenchmark = async ({ root, createElement, createImage }) => {
  return runImageBenchmark({
    loadImages: (items) => new Promise((resolve) => {
      const elements = [];
      const unsubscribes = [];
      const errors = [];
      let pending = items.length;
      if (pending === 0) return resolve({ failedLoads: 0 });
      const finish = () => {
        if (--pending > 0) return;
        for (const unsubscribe of unsubscribes) unsubscribe?.();
        for (const el of elements) el.destroy();
        resolve({ failedLoads: errors.length, errors });
      };
      for (const item of items) {
        const tex = createImage({ src: item.src });
        // All images share one z-layer (zIndex 0) so FTL files them into a
        // single z-bucket and batches them into one draw call per frame,
        // instead of one shader switch + draw per unique zIndex.
        const el = createElement({ x: item.x, y: item.y, w: item.w, h: item.h, zIndex: 0 });
        root.addChild(el);
        elements.push(el);
        unsubscribes.push(tex.signals.loaded.subscribe(finish));
        unsubscribes.push(
          typeof tex.signals.failed?.subscribe === 'function'
            ? tex.signals.failed.subscribe(() => {
                errors.push(item.src);
                finish();
              })
            : null,
        );
        // Assign after addChild so the in-bounds element takes the refcount
        // that starts the load immediately.
        el.texture = tex;
        // Signals do not replay: an already-ready texture (cache hit) must
        // still count as loaded.
        if (tex.isReady === true) finish();
      }
    }),
  });
};

/**
 * Lightning 2: an element with `src` creates an ImageTexture and emits
 * `txLoaded` / `txError` on the element.
 */
export const runLightning2ImageBenchmark = async ({ Lightning, app }) => {
  class ImageBlock extends Lightning.Component {
    static _template() {
      return { x: 0, y: 0, w: 32, h: 32, rect: true, src: '' };
    }

    _init() {
      const { x, y, w, h, src } = this.data;
      this.patch({ x, y, w, h, src });
    }
  }

  return runImageBenchmark({
    loadImages: (items) => new Promise((resolve) => {
      const childList = app.tag('Items').childList;
      const errors = [];
      let pending = items.length;
      if (pending === 0) return resolve({ failedLoads: 0 });
      const finish = () => {
        if (--pending > 0) return;
        childList.clear();
        resolve({ failedLoads: errors.length, errors });
      };
      for (const item of items) {
        childList.add({ type: ImageBlock, data: item });
        const el = childList.getAt(childList.length - 1);
        el.on('txLoaded', finish);
        el.on('txError', () => {
          errors.push(item.src);
          finish();
        });
      }
    }),
  });
};

/**
 * Blits: `<Element src @loaded @error>` drives FTL textures through the
 * node adapter. Used by the Blits Images page, which owns the template loop
 * and resolves per run.
 */
export const createBlitsImageLoader = (component) => {
  return (items) => new Promise((resolve) => {
    component._imageResolve = resolve;
    component._imagePending = items.length;
    component.imageLoadedCount = 0;
    component.imageErrorCount = 0;
    component.images = items.map((item) => ({
      src: item.src,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
    }));
  });
};

/** Called from the Blits Images page `@loaded`/`@error` handlers. */
export const blitsImageEventReceived = (component) => {
  if (component._imagePending === undefined) return;
  if (component.imageLoadedCount + component.imageErrorCount < component._imagePending) return;
  const resolve = component._imageResolve;
  const failedLoads = component.imageErrorCount;
  component._imagePending = undefined;
  component._imageResolve = undefined;
  component.images = [];
  if (resolve) resolve({ failedLoads });
};
