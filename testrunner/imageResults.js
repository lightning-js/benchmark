import { IMAGE_COUNTS } from '../shared/imageBenchmark.js';
import { computeColor } from './processResults.js';

const escapeHtml = (value) => String(value).replace(/[&<>\"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;',
})[char]);

/** Render the image-loading section in the shared results table, preserving slice errors. */
export const renderImageSection = (results, frameworks, frameworkVersions = {}) => {
  const counts = [...new Set(frameworks.flatMap((framework) =>
    Object.keys(results[framework].images || {}).map(Number).filter(Number.isFinite),
  ))].sort((a, b) => a - b);
  if (!counts.length) counts.push(...IMAGE_COUNTS);

  const rows = counts.map((count) => {
    const validTimes = frameworks.map((framework) => results[framework].images?.[count])
      .filter((slice) => slice && !slice.error && Number.isFinite(slice.averageMs) && slice.averageMs >= 0)
      .map((slice) => slice.averageMs);
    const bestTime = Math.min(...validTimes);
    const cells = frameworks.map((framework) => {
      const slice = results[framework].images?.[count];
      if (!slice) return '<td>n/a</td>';
      if (slice.error) {
        return `<td style="background-color: ${computeColor(Infinity)}; color: rgb(0, 0, 0);"><details><summary>FAIL</summary>${escapeHtml(slice.error)}</details></td>`;
      }
      if (!Number.isFinite(slice.averageMs) || slice.averageMs < 0) return '<td>n/a</td>';
      const color = computeColor(slice.averageMs === bestTime ? 1 : slice.averageMs / bestTime);
      // Include the complete per-slice data in the HTML itself so official
      // copies are self-contained and do not depend on a local raw JSON file.
      const diagnostics = escapeHtml(JSON.stringify(slice, null, 2));
      return `<td style="background-color: ${color}; color: rgb(0, 0, 0);"><details><summary>${slice.averageMs.toFixed(2)}ms (min ${slice.minMs.toFixed(2)}ms)</summary><pre>${diagnostics}</pre></details></td>`;
    }).join('');
    return `<tr><th>${count.toLocaleString('en-US')} image${count === 1 ? '' : 's'}</th>${cells}</tr>`;
  }).join('\n');

  return `<thead><tr><th>Image loading (ms, lower is better)</th>${frameworks.map((framework) =>
    `<th>${escapeHtml(framework)} ${escapeHtml(frameworkVersions[framework] ?? '')}</th>`,
  ).join('')}</tr></thead><tbody>${rows}</tbody>`;
};
