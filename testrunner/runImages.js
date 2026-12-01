import fs from 'fs';
import path from 'path';
import { chromium } from 'playwright';
import { IMAGE_COUNTS, IMAGE_WARMUPS, IMAGE_SAMPLES } from '../shared/imageBenchmark.js';

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);

/**
 * Pick the local image source dir: IMAGE_ASSETS_DIR wins, then the committed
 * `shared/images/` copies (taken from ../renderer/examples/assets), then the
 * renderer examples dir itself. Everything is served locally from dist/.
 */
const resolveAssetSource = () => {
  if (process.env.IMAGE_ASSETS_DIR) return path.resolve(process.env.IMAGE_ASSETS_DIR);
  const shared = path.resolve('./shared/images');
  if (fs.existsSync(shared)) {
    const hasImages = fs.readdirSync(shared).some((f) => IMAGE_EXTENSIONS.has(path.extname(f).toLowerCase()));
    if (hasImages) return shared;
  }
  return path.resolve('../renderer/examples/assets');
};

/**
 * Copy the local image assets into `dist/images/` so framework pages can
 * reference them as `<baseUrl>/images/<file>` without internet access.
 * @returns {string[]} The image file names now served under dist/images.
 */
export const ensureImageAssets = (distDir = './dist') => {
  const source = resolveAssetSource();
  const dest = path.resolve(distDir, 'images');
  fs.mkdirSync(dest, { recursive: true });
  const files = fs.readdirSync(source)
    .filter((f) => IMAGE_EXTENSIONS.has(path.extname(f).toLowerCase()))
    .sort();
  for (const file of files) {
    fs.copyFileSync(path.join(source, file), path.join(dest, file));
  }
  return files;
};

/**
 * Run the image-loading benchmark for each framework. One fresh browser
 * process per framework runs all counts in-page (the page performs its own
 * warmups, then the measured slices, and logs `Images!` with the results).
 * Results are saved incrementally to `results/images_<timestamp>.json`.
 */
export const runImageBenchmarks = async (frameworks, browserVersion) => {
  const counts = process.env.IMAGE_COUNTS
    ? process.env.IMAGE_COUNTS.split(',').map((c) => Number.parseInt(c, 10)).filter(Number.isFinite)
    : IMAGE_COUNTS;
  const warmups = Number.parseInt(process.env.IMAGE_WARMUPS || `${IMAGE_WARMUPS}`, 10);
  const samples = Number.parseInt(process.env.IMAGE_SAMPLES || `${IMAGE_SAMPLES}`, 10);
  const timeoutMs = Number.parseInt(process.env.IMAGE_TIMEOUT_MS || `${DEFAULT_TIMEOUT_MS}`, 10);
  const requestedFrameworks = process.env.IMAGE_FRAMEWORKS?.split(',').map((name) => name.trim()).filter(Boolean);
  const baseUrl = process.env.IMAGE_BASE_URL || 'http://localhost:8080';
  if (requestedFrameworks?.length) {
    frameworks = frameworks.filter((framework) => requestedFrameworks.includes(framework));
  }

  const files = ensureImageAssets('./dist');
  const imageBaseUrl = `${baseUrl}/images`;
  const cpuThrottlingRate = 6;

  const startedAt = new Date();
  const filename = `images_${startedAt.toISOString().replace(/[:.]/g, '-')}.json`;
  const results = {};
  fs.mkdirSync('./results', { recursive: true });
  const writePartialResults = () => {
    fs.writeFileSync(`./results/${filename}`, JSON.stringify({
      date: startedAt.toISOString(),
      browser: browserVersion,
      viewport: '1920x1080 @ 1x (matches the 1920x1080 app/canvas size of every framework)',
      counts,
      warmupsPerCount: warmups,
      samplesPerCount: samples,
      timeoutMs,
      cpuThrottlingRate,
      imageBaseUrl,
      imageFiles: files,
      measurement: 'ms from issuing the loads until every texture loaded/failed event fired; unique URL per image (no cache reuse), local files only',
      results,
    }, null, 2));
  };

  const runFramework = async (framework) => {
    let browser;
    let context;
    let timeout;

    try {
      browser = await chromium.launch({ headless: process.env.HEADLESS === 'true' });
      context = await browser.newContext({
        // match the 1920x1080 app/canvas size every framework uses outside
        // rectangle mode, so the whole image grid is in view
        viewport: { width: 1920, height: 1080 },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      const client = await context.newCDPSession(page);
      await client.send('Emulation.setCPUThrottlingRate', { rate: cpuThrottlingRate });
      await page.addInitScript((config) => {
        window.__IMAGE_BENCHMARK_CONFIG__ = config;
      }, { counts, warmups, samples, files, baseUrl: imageBaseUrl });

      const result = await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          callback(value);
        };
        timeout = setTimeout(() => finish(
          reject,
          new Error(`${framework} image benchmark timed out after ${timeoutMs}ms`),
        ), timeoutMs);

        page.on('console', async (message) => {
          const text = message.text();
          if (text.startsWith('Image slice result!')) {
            try {
              const payload = await message.args()[1].jsonValue();
              console.log(`  ${framework} ${payload.count} images: ${payload.result.error || `${payload.result.averageMs}ms avg`}`);
            } catch { /* progress log only */ }
            return;
          }
          if (!text.startsWith('Images!')) return;
          try {
            const slices = await message.args()[1].jsonValue();
            finish(resolve, slices);
          } catch (error) {
            finish(reject, error);
          }
        });
        page.on('pageerror', (error) => finish(reject, error));
        page.on('crash', () => finish(reject, new Error(`${framework} page crashed during image benchmark`)));
        browser.on('disconnected', () => finish(reject, new Error(`${framework} browser process disconnected during image benchmark`)));

        const url = framework === 'blits'
          ? `${baseUrl}/${framework}/#/images`
          : `${baseUrl}/${framework}/#images`;
        page.goto(url).catch((error) => finish(reject, error));
      });

      if (!result) throw new Error(`${framework} did not return image benchmark results`);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Image benchmark failed for ${framework}: ${message}`);
      return { error: message };
    } finally {
      clearTimeout(timeout);
      await context?.close().catch(() => {});
      await browser?.close().catch(() => {});
    }
  };

  writePartialResults();
  for (const framework of frameworks) {
    console.log(`Running image loading benchmark for ${framework} (counts: ${counts.join(', ')})`);
    results[framework] = await runFramework(framework);
    writePartialResults();
  }

  console.log('Average image load time (ms) by framework and image count:');
  console.table(Object.fromEntries(Object.entries(results).map(([framework, slices]) => [
    framework,
    slices.error
      ? { error: `FAIL (${slices.error})` }
      : Object.fromEntries(Object.entries(slices).map(([count, slice]) => [
          `${count} images`,
          slice.error ? `FAIL (${slice.error})` : `${slice.averageMs.toFixed(2)}ms (min ${slice.minMs.toFixed(2)})`,
        ])),
  ])));
  console.log(`Image results written to ./results/${filename}`);
  return JSON.parse(fs.readFileSync(`./results/${filename}`, 'utf8'));
};
