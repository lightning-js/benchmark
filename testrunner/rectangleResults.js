import { RECTANGLE_COUNTS } from '../shared/rectangleBenchmark.js';
import { computeColor } from './processResults.js';

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

/** Render the FPS section in the shared results table, preserving slice errors. */
export const renderRectangleSection = (results, frameworks, frameworkVersions = {}) => {
  const counts = [...new Set(frameworks.flatMap((framework) =>
    Object.keys(results[framework].rectangles || {}).map(Number).filter(Number.isFinite),
  ))].sort((a, b) => a - b);
  if (!counts.length) counts.push(...RECTANGLE_COUNTS);

  const rows = counts.map((count) => {
    const validFps = frameworks.map((framework) => results[framework].rectangles?.[count])
      .filter((slice) => slice && !slice.error && Number.isFinite(slice.fps) && slice.fps >= 0)
      .map((slice) => slice.fps);
    const bestFps = Math.max(0, ...validFps);
    const cells = frameworks.map((framework) => {
      const slice = results[framework].rectangles?.[count];
      if (!slice) return '<td>n/a</td>';
      if (slice.error) {
        return `<td style="background-color: ${computeColor(Infinity)}; color: rgb(0, 0, 0);"><details><summary>FAIL (0 FPS)</summary>${escapeHtml(slice.error)}</details></td>`;
      }
      if (!Number.isFinite(slice.fps) || slice.fps < 0) return '<td>n/a</td>';
      const color = computeColor(slice.fps > 0 ? bestFps / slice.fps : Infinity);
      // Include the complete diagnostics in the HTML itself so official copies
      // are self-contained and do not depend on a local raw JSON file.
      const diagnostics = escapeHtml(JSON.stringify(slice, null, 2));
      return `<td style="background-color: ${color}; color: rgb(0, 0, 0);"><details><summary>${slice.fps.toFixed(2)} FPS</summary><pre>${diagnostics}</pre></details></td>`;
    }).join('');
    return `<tr><th>${count.toLocaleString('en-US')} moving rectangles</th>${cells}</tr>`;
  }).join('\n');

  return `<thead><tr><th>Rectangle rendering (FPS, higher is better)</th>${frameworks.map((framework) =>
    `<th>${escapeHtml(framework)} ${escapeHtml(frameworkVersions[framework] ?? '')}</th>`,
  ).join('')}</tr></thead><tbody>${rows}</tbody>`;
};
