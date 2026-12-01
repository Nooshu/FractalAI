import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { CONFIG } from '../../static/js/core/config.js';
import {
  GEOMETRY_KINDS,
  clearGeometryCache,
  ensureGeometry,
  geometryCacheKey,
  installGeometryExports,
  loadGeometryModule,
  readGeometryCache,
  resolvePolyline,
  setGeometryPoolGetter,
  writeGeometryCache,
} from '../../static/js/fractals/geometry/polyline-cache.js';
import { geometryLevel } from '../../static/js/fractals/geometry/levels.js';
import { generateKochSnowflakeJs } from '../../static/js/fractals/2d/koch.js';
import { generateCesaroJs } from '../../static/js/fractals/2d/cesaro.js';
import { generateMinkowskiSausageJs } from '../../static/js/fractals/2d/minkowski-sausage.js';
import { generateQuadraticKochIslandJs } from '../../static/js/fractals/2d/quadratic-koch.js';
import { generateHeighwayDragonJs } from '../../static/js/fractals/2d/heighway-dragon.js';
import { generateTwindragonJs } from '../../static/js/fractals/2d/twindragon.js';
import { generateTerdragonJs } from '../../static/js/fractals/2d/terdragon.js';
import { generateLevyDragonJs } from '../../static/js/fractals/2d/levy-dragon.js';
import { generateBinaryDragonJs } from '../../static/js/fractals/2d/binary-dragon.js';
import { generateFoldedPaperDragonJs } from '../../static/js/fractals/2d/folded-paper-dragon.js';
import { generateHilbertCurveJs } from '../../static/js/fractals/2d/hilbert-curve.js';
import { generatePeanoCurveJs } from '../../static/js/fractals/2d/peano-curve.js';
import { generateGosperCurveJs } from '../../static/js/fractals/2d/gosper-curve.js';
import { generateMooreCurveJs } from '../../static/js/fractals/2d/moore-curve.js';
import { generateOakTreeLSystemJs } from '../../static/js/fractals/2d/lsystem-tree-oak.js';
import { generatePineTreeLSystemJs } from '../../static/js/fractals/2d/lsystem-tree-pine.js';

const CASES = [
  ['koch', 2, 0, () => generateKochSnowflakeJs(2)],
  ['cesaro', 2, 70, () => generateCesaroJs(2, 70)],
  ['minkowski-sausage', 2, 0, () => generateMinkowskiSausageJs(2)],
  ['quadratic-koch', 2, 0, () => generateQuadraticKochIslandJs(2)],
  ['heighway-dragon', 6, 0, () => generateHeighwayDragonJs(6)],
  ['twindragon', 6, 0, () => generateTwindragonJs(6)],
  ['terdragon', 5, 0, () => generateTerdragonJs(5)],
  ['levy-dragon', 6, 0, () => generateLevyDragonJs(6)],
  ['binary-dragon', 5, 0, () => generateBinaryDragonJs(5)],
  ['folded-paper-dragon', 5, 0, () => generateFoldedPaperDragonJs(5)],
  ['hilbert', 3, 0, () => generateHilbertCurveJs(3)],
  ['peano', 2, 0, () => generatePeanoCurveJs(2)],
  ['gosper', 2, 0, () => generateGosperCurveJs(2)],
  ['moore', 2, 0, () => generateMooreCurveJs(2)],
  ['oak', 3, 40, () => generateOakTreeLSystemJs(3, 40)],
  ['pine', 3, 25, () => generatePineTreeLSystemJs(3, 25)],
];

function expectClose(kind, actual, expected) {
  expect(actual.length, kind).toBe(expected.length);
  const limit = Math.min(actual.length, expected.length, 8);
  for (let i = 0; i < limit; i += 1) {
    if (Math.abs(actual[i] - expected[i]) > 1e-4) {
      throw new Error(`${kind}[${i}] wasm ${actual[i]} js ${expected[i]} (len ${actual.length})`);
    }
  }
  for (let i = 0; i < expected.length; i += 1) {
    expect(actual[i], `${kind}[${i}]`).toBeCloseTo(expected[i], 4);
  }
}

describe('geometry levels', () => {
  it('maps fractal types onto the same iteration clamps as the render functions', () => {
    expect(geometryLevel('koch', { iterations: 200 })).toEqual({
      kind: 'koch',
      iterations: 6,
      angle: 0,
    });
    expect(geometryLevel('cesaro', { iterations: 0, xScale: 1 })).toEqual({
      kind: 'cesaro',
      iterations: 0,
      angle: 80,
    });
    expect(geometryLevel('heighway-dragon', { iterations: 13 })).toEqual({
      kind: 'heighway-dragon',
      iterations: 1,
      angle: 0,
    });
    expect(geometryLevel('hilbert-curve', { iterations: 300 })).toEqual({
      kind: 'hilbert',
      iterations: 6,
      angle: 0,
    });
    expect(geometryLevel('peano-curve', { iterations: 40 })).toEqual({
      kind: 'peano',
      iterations: 1,
      angle: 0,
    });
    expect(geometryLevel('lsystem-tree-oak', { iterations: 33, xScale: 1 })).toEqual({
      kind: 'oak',
      iterations: 1,
      angle: 40,
    });
    expect(geometryLevel('lsystem-tree-pine', { iterations: 0, xScale: 0 })).toEqual({
      kind: 'pine',
      iterations: 0,
      angle: 15,
    });
    expect(geometryLevel('mandelbrot', { iterations: 100 })).toBeNull();
  });
});

describe('polyline cache', () => {
  const originalFlag = CONFIG.features.wasmSimd;

  beforeEach(() => {
    clearGeometryCache();
    installGeometryExports(null);
    setGeometryPoolGetter(null);
    CONFIG.features.wasmSimd = true;
  });

  afterEach(() => {
    clearGeometryCache();
    installGeometryExports(null);
    setGeometryPoolGetter(null);
    CONFIG.features.wasmSimd = originalFlag;
  });

  it('returns the javascript generator until a module or cache is available', () => {
    const vertices = resolvePolyline('koch', 1, 0, () => new Float32Array([1, 2]));
    expect(Array.from(vertices)).toEqual([1, 2]);
  });

  it('prefers a cached polyline', () => {
    writeGeometryCache('koch', 1, 0, new Float32Array([3, 4]));
    const vertices = resolvePolyline('koch', 1, 0, () => new Float32Array([9, 9]));
    expect(Array.from(vertices)).toEqual([3, 4]);
    expect(geometryCacheKey('koch', 1, 0)).toBe('koch:1:0');
  });

  it('keeps the javascript generator on a cache miss', () => {
    installGeometryExports({
      generate_polyline: () => new Float32Array([5, 6, 7, 8]),
    });
    const vertices = resolvePolyline('hilbert', 2, 0, () => new Float32Array([0, 1]));
    expect(Array.from(vertices)).toEqual([0, 1]);
    expect(readGeometryCache('hilbert', 2, 0)).toBeNull();
  });

  it('ignores wasm for an unknown kind', () => {
    installGeometryExports({
      generate_polyline: () => new Float32Array([1]),
    });
    const vertices = resolvePolyline('not-a-curve', 1, 0, () => new Float32Array([2]));
    expect(Array.from(vertices)).toEqual([2]);
  });

  it('does not prefetch when the flag is off or the fractal is a shader', () => {
    CONFIG.features.wasmSimd = false;
    expect(ensureGeometry('koch', { iterations: 30 })).toBeNull();
    CONFIG.features.wasmSimd = true;
    expect(ensureGeometry('mandelbrot', { iterations: 30 })).toBeNull();
  });

  it('does not prefetch without a worker pool', () => {
    expect(ensureGeometry('koch', { iterations: 30 })).toBeNull();
  });

  it('stores a worker polyline and ignores a worker failure', async () => {
    setGeometryPoolGetter(() => ({
      generateGeometry: async () => new Float32Array([1, 2, 3, 4]),
    }));
    await ensureGeometry('koch', { iterations: 30 });
    expect(Array.from(readGeometryCache('koch', 1, 0))).toEqual([1, 2, 3, 4]);

    setGeometryPoolGetter(() => ({
      generateGeometry: async () => {
        throw new Error('worker failed');
      },
    }));
    await expect(
      ensureGeometry('cesaro', { iterations: 30, xScale: 0.5 })
    ).resolves.toBeUndefined();
    expect(readGeometryCache('cesaro', 1, 60)).toBeNull();
  });

  it('returns a resolved promise when the cache is already warm', async () => {
    writeGeometryCache('koch', 1, 0, new Float32Array([1, 1]));
    setGeometryPoolGetter(() => ({
      generateGeometry: () => {
        throw new Error('should not run');
      },
    }));
    await expect(ensureGeometry('koch', { iterations: 30 })).resolves.toBeUndefined();
  });

  it('returns null from the loader when the flag is off', async () => {
    CONFIG.features.wasmSimd = false;
    expect(await loadGeometryModule()).toBeNull();
  });
});

describe('wasm geometry kernels', () => {
  let generatePolyline;

  beforeEach(() => {
    clearGeometryCache();
    installGeometryExports(null);
  });

  afterEach(() => {
    clearGeometryCache();
    installGeometryExports(null);
  });

  it('matches the javascript generators', async () => {
    const glue = await import('../../wasm/pkg/fractal_kernels.js');
    const bytes = readFileSync(resolve('wasm/pkg/fractal_kernels_bg.wasm'));
    await glue.default({ module_or_path: bytes });
    generatePolyline = glue.generate_polyline;

    for (const [kind, iterations, angle, jsGenerate] of CASES) {
      const expected = jsGenerate();
      const actual = generatePolyline(GEOMETRY_KINDS[kind], iterations, angle);
      expectClose(kind, actual, expected);
    }
  });
});
