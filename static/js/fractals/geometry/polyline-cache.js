/**
 * Polyline cache shared by fractal modules and the worker pool.
 * A warm cache entry was produced off the main thread. Otherwise the caller
 * uses the JavaScript generator.
 */

import { CONFIG } from '../../core/config.js';
import { geometryLevel } from './levels.js';

/** Kind ids exported by the wasm module. */
export const GEOMETRY_KINDS = {
  koch: 0,
  cesaro: 1,
  'minkowski-sausage': 2,
  'quadratic-koch': 3,
  'heighway-dragon': 4,
  twindragon: 5,
  terdragon: 6,
  'levy-dragon': 7,
  'binary-dragon': 8,
  'folded-paper-dragon': 9,
  hilbert: 10,
  peano: 11,
  gosper: 12,
  moore: 13,
  oak: 14,
  pine: 15,
};

const cache = new Map();
let poolGetter = null;
let wasmExports = null;
let wasmLoad = null;

export function setGeometryPoolGetter(getter) {
  poolGetter = getter;
}

export function geometryCacheKey(kind, iterations, angle) {
  return `${kind}:${iterations}:${angle}`;
}

export function readGeometryCache(kind, iterations, angle) {
  return cache.get(geometryCacheKey(kind, iterations, angle)) ?? null;
}

export function writeGeometryCache(kind, iterations, angle, vertices) {
  cache.set(geometryCacheKey(kind, iterations, angle), vertices);
  return vertices;
}

export function clearGeometryCache() {
  cache.clear();
}

/**
 * Load the simd wasm module. Returns null when the flag is off or the module
 * cannot be instantiated (the JavaScript generators stay in place).
 */
export async function loadGeometryModule() {
  if (!CONFIG.features.wasmSimd) {
    return null;
  }
  if (wasmExports) {
    return wasmExports;
  }
  if (!wasmLoad) {
    wasmLoad = import('../../../../wasm/pkg/fractal_kernels.js')
      .then(async (mod) => {
        if (typeof mod.default === 'function') {
          await mod.default();
        }
        wasmExports = mod;
        return mod;
      })
      .catch((error) => {
        wasmLoad = null;
        if (import.meta.env?.DEV) {
          console.warn('[WASM geometry] Module failed to load:', error);
        }
        return null;
      });
  }
  return wasmLoad;
}

export function getGeometryExports() {
  return wasmExports;
}

/**
 * Test hook. Production code loads the module through loadGeometryModule.
 * @param {object | null} exports
 */
export function installGeometryExports(exports) {
  wasmExports = exports;
  wasmLoad = exports ? Promise.resolve(exports) : null;
}

/**
 * Start a worker generation for the current fractal, if it has a CPU polyline.
 * @returns {Promise<void> | null}
 */
export function ensureGeometry(fractalType, params) {
  const spec = geometryLevel(fractalType, params);
  if (!spec || !CONFIG.features.wasmSimd) {
    return null;
  }
  if (readGeometryCache(spec.kind, spec.iterations, spec.angle)) {
    return Promise.resolve();
  }
  const pool = poolGetter ? poolGetter() : null;
  if (!pool || typeof pool.generateGeometry !== 'function') {
    return null;
  }
  return pool
    .generateGeometry(spec.kind, spec.iterations, spec.angle)
    .then((vertices) => {
      if (vertices) {
        writeGeometryCache(spec.kind, spec.iterations, spec.angle, vertices);
      }
    })
    .catch(() => {});
}

/**
 * Return a cached polyline from the worker, or run `jsGenerate`.
 * The JavaScript generator stays on the main thread: a direct wasm call is
 * slower here because every trig call crosses back into JS.
 * @param {string} kind
 * @param {number} iterations
 * @param {number} angle
 * @param {() => Float32Array} jsGenerate
 * @returns {Float32Array}
 */
export function resolvePolyline(kind, iterations, angle, jsGenerate) {
  const cached = readGeometryCache(kind, iterations, angle);
  if (cached) {
    return cached;
  }
  return jsGenerate();
}
