import { describe, expect, it } from 'vitest';
import { applyPreset, detectPreset } from '../presets';

describe('layout presets', () => {
  it('round-trips minimal, standard, and power presets cleanly', () => {
    for (const preset of ['minimal', 'standard', 'power'] as const) {
      const vis = applyPreset(preset);
      expect(detectPreset(vis)).toBe(preset);
    }
  });

  it('reports custom when a single module toggle deviates', () => {
    const vis = applyPreset('standard');
    vis.analytics = true;
    expect(detectPreset(vis)).toBe('custom');
  });
});
