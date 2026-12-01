/**
 * A single image-loading slice for one image count.
 *
 * @typedef {Object} ImageSliceResult
 * @property {number} count - Number of images loaded in this slice.
 * @property {number} warmups - Discarded warmup loads run before sampling.
 * @property {number[]} samples - Measured milliseconds per load (call to last texture-loaded event).
 * @property {number} averageMs - Mean of `samples`.
 * @property {number} minMs - Fastest sample.
 * @property {number} spreadMs - Max minus min of `samples`.
 * @property {number} failedLoads - Textures that fired a failed event instead of loaded.
 * @property {string} [error] - Present when the whole slice failed.
 *
 * @typedef {Object} ImageResults
 * @property {string} framework - The framework name.
 * @property {Object<number, ImageSliceResult>} results - Slices keyed by image count.
 */

export {}
