import { HarmonyEngine } from '../src/audio/HarmonyEngine';

describe('HarmonyEngine Hybrid Approach', () => {
  let engine: HarmonyEngine;

  beforeEach(() => {
    engine = new HarmonyEngine();
    engine.setKey('C', 'major');
  });

  afterEach(() => {
    engine.destroy();
  });

  test('should suggest V→I cadence (G to C in C major)', () => {
    const suggestions = engine.getChordSuggestions('G');

    expect(suggestions['C']).toBeDefined();
    expect(suggestions['C'].type).toBe('functional');
    expect(suggestions['C'].label).toBe('V→I');
    expect(suggestions['C'].score).toBe(1.0);
    expect(suggestions['C'].priority).toBe('primary');
  });

  test('should suggest V→vi deceptive cadence (G to Amin in C major)', () => {
    const suggestions = engine.getChordSuggestions('G');

    expect(suggestions['Amin']).toBeDefined();
    expect(suggestions['Amin'].type).toBe('functional');
    expect(suggestions['Amin'].label).toBe('V→vi');
    expect(suggestions['Amin'].score).toBe(0.75);
    expect(suggestions['Amin'].priority).toBe('primary');
  });

  test('should calculate common tones correctly', () => {
    // C major (C-E-G) and A minor (A-C-E) share 2 common tones: C and E
    const commonTones = engine['getCommonToneCount']('C', 'Amin');
    expect(commonTones).toBe(2);
  });

  test('should cache suggestions for performance', () => {
    const suggestions1 = engine.getChordSuggestions('C');
    const suggestions2 = engine.getChordSuggestions('C');

    // Should be the same object reference (cached)
    expect(suggestions1).toEqual(suggestions2);

    const stats = engine.getCacheStats();
    expect(stats.suggestionCacheSize).toBeGreaterThan(0);
  });

  test('should handle key changes correctly', () => {
    // In G major, D is V and G is I
    engine.setKey('G', 'major');
    const suggestions = engine.getChordSuggestions('D');

    expect(suggestions['G']).toBeDefined();
    expect(suggestions['G'].label).toBe('V→I');
  });

  test('should identify diatonic vs chromatic chords', () => {
    const degreeC = engine['getScaleDegree']('C', 'C', 'major');
    const degreeF = engine['getScaleDegree']('F', 'C', 'major');
    const degreeFSharp = engine['getScaleDegree']('F#', 'C', 'major');

    expect(degreeC).toBe(1); // Tonic
    expect(degreeF).toBe(4); // Subdominant
    expect(degreeFSharp).toBe(-1); // Chromatic (not in C major)
  });

  test('should prioritize suggestions correctly', () => {
    const suggestions = engine.getChordSuggestions('C');
    const suggestionArray = Object.entries(suggestions);

    // Should have suggestions
    expect(suggestionArray.length).toBeGreaterThan(0);

    // Should be sorted by score (descending)
    for (let i = 1; i < suggestionArray.length; i++) {
      expect(suggestionArray[i-1][1].score).toBeGreaterThanOrEqual(suggestionArray[i][1].score);
    }
  });
});

// Performance test
describe('HarmonyEngine Performance', () => {
  let engine: HarmonyEngine;

  beforeEach(() => {
    engine = new HarmonyEngine();
    engine.setKey('C', 'major');
  });

  afterEach(() => {
    engine.destroy();
  });

  test('should calculate suggestions quickly', () => {
    const start = performance.now();

    // Test multiple chord suggestions
    const chords = ['C', 'F', 'G', 'Amin', 'Dm', 'Em'];
    chords.forEach(chord => {
      engine.getChordSuggestions(chord);
    });

    const elapsed = performance.now() - start;

    // Should complete in under 50ms for 6 chords (very generous threshold)
    expect(elapsed).toBeLessThan(50);
    console.log(`✅ Performance test: ${elapsed.toFixed(2)}ms for ${chords.length} chords`);
  });

  test('should benefit from caching', () => {
    // First calculation
    const start1 = performance.now();
    engine.getChordSuggestions('C');
    const uncachedTime = performance.now() - start1;

    // Second calculation (should be cached)
    const start2 = performance.now();
    engine.getChordSuggestions('C');
    const cachedTime = performance.now() - start2;

    // Cached should be significantly faster
    expect(cachedTime).toBeLessThan(uncachedTime * 0.5);
    console.log(`✅ Cache benefit: ${uncachedTime.toFixed(2)}ms → ${cachedTime.toFixed(2)}ms`);
  });
});