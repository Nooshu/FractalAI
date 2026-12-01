import { describe, it, expect } from 'vitest';
import { buildReferenceOrbit } from '../../static/js/rendering/webgpu-renderer.js';

describe('buildReferenceOrbit', () => {
  it('keeps an orbit that stays inside the set', () => {
    const out = new Float32Array(16);
    const written = buildReferenceOrbit(0, 0, 4, out);

    expect(written).toBe(4);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(0);
  });

  it('disables perturbation when the center escapes early', () => {
    const out = new Float32Array(32);
    expect(buildReferenceOrbit(2, 2, 16, out)).toBe(0);
  });

  it('starts from the same f32 point the shader uniform stores', () => {
    const deep = -0.7498812023808501;
    const anchor = Math.fround(deep);
    const fromAnchor = new Float32Array(40);
    const fromFull = new Float32Array(40);

    buildReferenceOrbit(anchor, 0, 20, fromAnchor);
    buildReferenceOrbit(deep, 0, 20, fromFull);

    expect(anchor).not.toBe(deep);
    expect(fromAnchor[16]).not.toBe(fromFull[16]);
  });
});
