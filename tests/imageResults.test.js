import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import { processResults } from '../testrunner/processResults.js';
import { renderImageSection } from '../testrunner/imageResults.js';
import { writeResults } from '../testrunner/writeResults.js';

test('full result processing keeps image slices without changing the weighted score', () => {
  const operations = { a: { create: '10ms' }, b: { create: '20ms' } };
  const images = {
    a: { 1: { averageMs: 5, minMs: 4 }, 100: { error: 'crash' } },
    b: { 1: { averageMs: 8, minMs: 7 } },
  };
  const baseline = processResults(operations, {}, {}, {});
  const combined = processResults(operations, {}, {}, {}, {}, images);
  assert.deepEqual(Object.keys(combined), Object.keys(baseline));
  for (const framework of Object.keys(operations)) {
    assert.equal(combined[framework].avgMean, baseline[framework].avgMean);
    assert.deepEqual(combined[framework].images, images[framework]);
  }
});

test('reports without image data retain their original result shape', () => {
  const result = processResults({ a: { create: '10ms' } }, {}, {}, {});
  assert.equal(Object.hasOwn(result.a, 'images'), false);
});

test('overview renders load times, escaped failures, and missing slices', () => {
  const html = renderImageSection({
    a: { images: {
      1: { count: 1, samples: [4, 5, 6], averageMs: 5, minMs: 4, spreadMs: 2, failedLoads: 0 },
      100: { count: 100, error: '<script>crash</script>' },
    } },
    b: {},
  }, ['a', 'b'], { a: '1.0' });
  assert.match(html, /5\.00ms \(min 4\.00ms\)/);
  assert.match(html, /1 image</);
  assert.match(html, /100 images</);
  assert.match(html, /FAIL/);
  assert.match(html, /&lt;script&gt;crash&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/i);
  assert.match(html, /<td>n\/a<\/td>/);
});

test('full HTML overview includes image loading beside the existing benchmark sections', async () => {
  const browser = `image-report-test-${process.pid}-${Date.now()}`;
  const results = processResults(
    { a: { create: '10ms' } },
    { a: { heap: 4, create: 5 } },
    { a: 2048 },
    { a: { startup: '120ms', min: 120, runs: [120] } },
    {},
    { a: { 1: { count: 1, samples: [5], averageMs: 5, minMs: 5, spreadMs: 0, failedLoads: 0, warmups: 5 }, 100: { error: 'page crashed' } } },
  );
  const filename = await writeResults(results, { a: '1.0' }, browser);
  try {
    const html = await fs.readFile(`./results/${filename}`, 'utf8');
    for (const text of ['create rows', 'create 20k nodes', 'cold startup', 'bundle size', '5.00ms (min 5.00ms)', 'FAIL', 'page crashed', 'unique local images', '6x CPU slowdown']) {
      assert.ok(html.includes(text), text);
    }
    assert.doesNotMatch(html, /\{\{\w+\}\}/);
  } finally {
    await fs.unlink(`./results/${filename}`);
  }
});
