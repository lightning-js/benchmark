import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IMAGE_COUNTS,
  IMAGE_WARMUPS,
  IMAGE_SAMPLES,
  IMAGE_LAYOUT,
  buildImageUrls,
  buildImageLayout,
  runImageBenchmark,
} from '../shared/imageBenchmark.js';

test('default image counts are 1, 5, 25 and 100', () => {
  assert.deepEqual(IMAGE_COUNTS, [1, 5, 25, 100]);
  assert.equal(IMAGE_WARMUPS, 5);
  assert.equal(IMAGE_SAMPLES, 5);
});

test('buildImageUrls returns the requested count and cycles files', () => {
  const files = ['a.png', 'b.png'];
  const urls = buildImageUrls(files, 5, 0, '/images');
  assert.equal(urls.length, 5);
  assert.deepEqual(urls, [
    '/images/a.png?i=0',
    '/images/b.png?i=1',
    '/images/a.png?i=2',
    '/images/b.png?i=3',
    '/images/a.png?i=4',
  ]);
});

test('buildImageUrls never repeats a URL across offsets', () => {
  const files = ['a.png', 'b.png', 'c.png'];
  const all = [...buildImageUrls(files, 4, 0), ...buildImageUrls(files, 4, 4), ...buildImageUrls(files, 4, 8)];
  assert.equal(new Set(all).size, all.length);
});

test('buildImageLayout spreads items over the area without overlap', () => {
  for (const count of [1, 5, 25, 100]) {
    const items = buildImageLayout(['a.png', 'b.png'], count, 0, '/images', IMAGE_LAYOUT);
    assert.equal(items.length, count);
    assert.equal(new Set(items.map((i) => i.src)).size, count);
    const rects = items.map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h }));
    for (const r of rects) {
      assert.ok(r.x >= 0 && r.y >= 0, 'origin inside area');
      assert.ok(r.x + r.w <= IMAGE_LAYOUT.width && r.y + r.h <= IMAGE_LAYOUT.height, 'rect inside area');
      assert.ok(r.w >= 1 && r.h >= 1, 'non-degenerate size');
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        assert.equal(overlap, false, `items ${i} and ${j} overlap`);
      }
    }
  }
});

test('buildImageLayout keeps URLs unique across offsets', () => {
  const all = [...buildImageLayout(['a.png'], 10, 0), ...buildImageLayout(['a.png'], 10, 10)];
  assert.equal(new Set(all.map((i) => i.src)).size, all.length);
});

test('buildImageLayout throws instead of placing images out of bounds (renderers cull OOB)', () => {
  // rounding can push the last cell past the area edge (51+51 > 101) —
  // that must fail loudly, since renderers would cull the image
  assert.throws(
    () => buildImageLayout(['a.png'], 2, 0, '/images', { width: 101, height: 100, maxImageSize: 160 }),
    /out of bounds/,
  );
  // and the default layout never goes out of bounds at any default count
  for (const count of IMAGE_COUNTS) {
    const items = buildImageLayout(['a.png'], count, 0, '/images', IMAGE_LAYOUT);
    for (const item of items) {
      assert.ok(item.x >= 0 && item.y >= 0 && item.x + item.w <= IMAGE_LAYOUT.width && item.y + item.h <= IMAGE_LAYOUT.height);
    }
  }
});

test('runImageBenchmark runs warmups + samples per count with unique laid-out items and reports timings', async () => {
  const calls = [];
  const logs = [];
  const originalLog = console.log;
  console.log = (...args) => logs.push(args);
  try {
    const results = await runImageBenchmark({
      loadImages: async (items) => {
        calls.push(items);
        return { failedLoads: 0 };
      },
      counts: [1, 3],
      warmups: 5,
      samples: 5,
      files: ['a.png', 'b.png'],
      baseUrl: '/images',
      settle: () => Promise.resolve(),
    });

    // 5 warmups + 5 samples per count, each with the right number of unique items
    assert.equal(calls.length, 2 * (5 + 5));
    assert.equal(calls[0].length, 1);
    assert.equal(calls[10].length, 3);
    const allItems = calls.flat();
    const allSrcs = allItems.map((item) => item.src);
    assert.equal(new Set(allSrcs).size, allSrcs.length);
    assert.ok(allSrcs.every((src) => src.startsWith('/images/') && src.includes('?i=')));
    // every item carries a grid position so rendered images do not stack
    for (const item of allItems) {
      for (const key of ['x', 'y', 'w', 'h']) assert.ok(Number.isFinite(item[key]), key);
    }

    for (const count of [1, 3]) {
      const slice = results[count];
      assert.equal(slice.warmups, 5);
      assert.equal(slice.samples.length, 5);
      assert.ok(slice.samples.every((ms) => ms >= 0));
      assert.ok(slice.averageMs >= slice.minMs);
      assert.equal(slice.failedLoads, 0);
      assert.equal(slice.error, undefined);
    }
    assert.ok(logs.some((args) => args[0] === 'Images!'));
  } finally {
    console.log = originalLog;
  }
});

test('runImageBenchmark accumulates failed loads and captures slice errors', async () => {
  const originalLog = console.log;
  const originalError = console.error;
  console.log = () => {};
  console.error = () => {};
  try {
    let calls = 0;
    const results = await runImageBenchmark({
      loadImages: async (items) => {
        calls++;
        // count=1: call 1 is the warmup, calls 2-3 are samples.
        // count=2: call 4 is the warmup, calls 5-6 are samples.
        if (calls === 2) return { failedLoads: 1 };
        if (calls >= 5) throw new Error('boom');
        return { failedLoads: 0 };
      },
      counts: [1, 2],
      warmups: 1,
      samples: 2,
      files: ['a.png'],
      baseUrl: '/images',
      settle: () => Promise.resolve(),
    });

    assert.equal(results[1].failedLoads, 1);
    assert.equal(results[1].error, undefined);
    // samples still recorded even when the load rejects
    assert.equal(results[2].samples.length, 2);
    assert.equal(results[2].error, 'boom');
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
});
