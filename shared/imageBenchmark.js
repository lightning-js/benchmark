/**
 * Shared image-loading benchmark. Each platform adapter provides a
 * `loadImages(urls)` function that starts loading every URL and resolves
 * once every texture-loaded/texture-failed event has fired. The benchmark
 * measures wall-clock time from issuing the loads until the last load event.
 *
 * Every load uses a unique URL (query-string suffix), so no framework
 * texture cache or browser HTTP cache can serve a warm entry. Images are
 * served locally from `dist/images/` (copied there by the runner from
 * `shared/images/`), so no internet access or image variance is involved.
 *
 * CPU throttling is configured by the Playwright runner before navigation.
 */
export const IMAGE_COUNTS = [1, 5, 25, 100];
export const IMAGE_WARMUPS = 5;
export const IMAGE_SAMPLES = 5;

/**
 * App-area layout for rendered images. Every framework app runs at
 * 1920x1080 outside rectangle mode, so loaded images are placed on a grid
 * inside this area and never cover each other.
 */
export const IMAGE_LAYOUT = { width: 1920, height: 1080, maxImageSize: 160 };

const getInjectedConfig = () => {
  if (typeof window === 'undefined') return {};
  return window.__IMAGE_BENCHMARK_CONFIG__ ?? {};
};

/**
 * Build `count` unique image URLs, cycling through `files`. `offset` makes
 * every URL unique across warmup and measured runs of the whole suite.
 */
export const buildImageUrls = (files, count, offset = 0, baseUrl = '../images') => {
  const urls = [];
  for (let i = 0; i < count; i++) {
    const file = files[(offset + i) % files.length];
    urls.push(`${baseUrl}/${file}?i=${offset + i}`);
  }
  return urls;
};

/**
 * Build `count` load items: unique src per item plus a grid position/size
 * inside `area` so rendered images are spread out and never overlap.
 * Columns/rows are chosen to keep cells close to the area's aspect ratio.
 */
export const buildImageLayout = (files, count, offset = 0, baseUrl = '../images', area = IMAGE_LAYOUT) => {
  const cols = Math.max(1, Math.ceil(Math.sqrt((count * area.width) / area.height)));
  const rows = Math.max(1, Math.ceil(count / cols));
  const cellW = area.width / cols;
  const cellH = area.height / rows;
  const size = Math.max(1, Math.min(cellW, cellH, area.maxImageSize ?? Infinity));
  const items = [];
  for (let i = 0; i < count; i++) {
    const file = files[(offset + i) % files.length];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const item = {
      src: `${baseUrl}/${file}?i=${offset + i}`,
      x: Math.round(col * cellW + (cellW - size) / 2),
      y: Math.round(row * cellH + (cellH - size) / 2),
      w: Math.round(size),
      h: Math.round(size),
    };
    // Renderers cull (and FTL refuses to load) out-of-bounds content, so an
    // out-of-bounds item would silently never render/load. Fail loudly.
    if (item.x < 0 || item.y < 0 || item.x + item.w > area.width || item.y + item.h > area.height) {
      throw new Error(`image layout item out of bounds: ${JSON.stringify(item)} for area ${area.width}x${area.height}`);
    }
    items.push(item);
  }
  return items;
};

const defaultSettle = () => new Promise((resolve) => setTimeout(resolve, 25));

/**
 * Run the image-loading benchmark.
 *
 * For each count in `counts`: `warmups` discarded loads, then `samples`
 * measured loads. Each measured load times `loadImages(urls)` from call to
 * the last texture-loaded event. Results are logged as `Images!` for the
 * Playwright runner and returned.
 *
 * @param {Object} options
 * @param {(items: Array<{src: string, x: number, y: number, w: number, h: number}>) => Promise<{failedLoads?: number}>} options.loadImages
 * @param {number[]} [options.counts]
 * @param {number} [options.warmups]
 * @param {number} [options.samples]
 * @param {string[]} [options.files] - Image file names served under baseUrl.
 * @param {string} [options.baseUrl] - Absolute or page-relative image dir.
 * @param {Object} [options.layout] - App area the grid layout spreads over.
 * @param {() => Promise<void>} [options.settle] - Pause between runs.
 */
export const runImageBenchmark = async ({
  loadImages,
  counts = getInjectedConfig().counts ?? IMAGE_COUNTS,
  warmups = getInjectedConfig().warmups ?? IMAGE_WARMUPS,
  samples = getInjectedConfig().samples ?? IMAGE_SAMPLES,
  files = getInjectedConfig().files ?? ['image.png'],
  baseUrl = getInjectedConfig().baseUrl ?? '../images',
  layout = getInjectedConfig().layout ?? IMAGE_LAYOUT,
  settle = defaultSettle,
}) => {
  const results = {};
  let urlOffset = 0;

  for (const count of counts) {
    console.log(`Image slice started! ${count}`);
    try {
      for (let w = 0; w < warmups; w++) {
        await loadImages(buildImageLayout(files, count, urlOffset, baseUrl, layout));
        urlOffset += count;
        await settle();
      }

      const times = [];
      let failedLoads = 0;
      let error = null;
      for (let s = 0; s < samples; s++) {
        const items = buildImageLayout(files, count, urlOffset, baseUrl, layout);
        urlOffset += count;
        const start = performance.now();
        try {
          const res = await loadImages(items);
          failedLoads += res?.failedLoads ?? 0;
        } catch (loadError) {
          error = loadError instanceof Error ? loadError.message : String(loadError);
        }
        times.push(performance.now() - start);
        await settle();
      }

      const averageMs = times.reduce((sum, ms) => sum + ms, 0) / times.length;
      const minMs = Math.min(...times);
      results[count] = {
        count,
        warmups,
        samples: times.map((ms) => Number(ms.toFixed(2))),
        averageMs: Number(averageMs.toFixed(2)),
        minMs: Number(minMs.toFixed(2)),
        spreadMs: Number((Math.max(...times) - minMs).toFixed(2)),
        failedLoads,
        ...(error ? { error } : {}),
      };
      console.log(`Image benchmark ${count}: ${averageMs.toFixed(2)}ms avg (min ${minMs.toFixed(2)}ms)`);
    } catch (sliceError) {
      const message = sliceError instanceof Error ? sliceError.message : String(sliceError);
      results[count] = { count, warmups, samples: [], error: message };
      console.error(`Image benchmark ${count} failed: ${message}`);
    }
    console.log('Image slice result!', { count, result: results[count] });
  }

  console.log('Images!', results);
  return results;
};
