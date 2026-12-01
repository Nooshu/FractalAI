/**
 * Iteration and angle mapping shared by the JavaScript generators and the
 * worker prefetch. The formulas match the render() functions that used to
 * inline them.
 */

const DRAGON_TYPES = new Set([
  'heighway-dragon',
  'twindragon',
  'terdragon',
  'levy-dragon',
  'binary-dragon',
  'folded-paper-dragon',
]);

const KOCH_TYPES = new Set(['koch', 'cesaro', 'minkowski-sausage', 'quadratic-koch']);

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * @param {string} fractalType
 * @param {{ iterations?: number, xScale?: number }} params
 * @returns {{ kind: string, iterations: number, angle: number } | null}
 */
export function geometryLevel(fractalType, params = {}) {
  const iterations = params.iterations ?? 0;
  const xScale = params.xScale ?? 1;

  if (KOCH_TYPES.has(fractalType)) {
    return {
      kind: fractalType,
      iterations: clamp(Math.floor(iterations / 30), 0, 6),
      angle: fractalType === 'cesaro' ? 60 + (xScale - 0.5) * 40 : 0,
    };
  }

  if (DRAGON_TYPES.has(fractalType)) {
    return {
      kind: fractalType,
      iterations: clamp(Math.floor(iterations / 13), 0, 15),
      angle: 0,
    };
  }

  if (fractalType === 'hilbert-curve' || fractalType === 'moore-curve') {
    return {
      kind: fractalType === 'hilbert-curve' ? 'hilbert' : 'moore',
      iterations: clamp(Math.floor(iterations / 33), 0, 6),
      angle: 0,
    };
  }

  if (fractalType === 'peano-curve' || fractalType === 'gosper-curve') {
    return {
      kind: fractalType === 'peano-curve' ? 'peano' : 'gosper',
      iterations: clamp(Math.floor(iterations / 40), 0, 5),
      angle: 0,
    };
  }

  if (fractalType === 'lsystem-tree-oak' || fractalType === 'lsystem-tree-pine') {
    return {
      kind: fractalType === 'lsystem-tree-oak' ? 'oak' : 'pine',
      iterations: clamp(Math.floor(iterations / 33), 0, 6),
      angle: fractalType === 'lsystem-tree-oak' ? 20 + xScale * 20 : 15 + xScale * 20,
    };
  }

  return null;
}
