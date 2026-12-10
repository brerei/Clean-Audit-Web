import { describe, expect, it } from 'vitest';
import type { RatingState, ScoringConfig } from '../db';
import { calculateInspectionScore } from './scoring';

const config: ScoringConfig = { version: 2, acceptanceThreshold: 90, defectThreshold: 6 };
type Criterion = { rating: number | null; state?: RatingState; notApplicable?: boolean; weight?: number; criticalDefect?: boolean };

describe('calculateInspectionScore', () => {
  it('covers every integer rating boundary from 1 through 10', () => {
    for (let rating = 1; rating <= 10; rating++) {
      expect(calculateInspectionScore([{ rating }], config).qualityScore).toBe(rating * 10);
    }
  });
  it('uses the 1–10 weighted mean and accepts exact score thresholds', () => {
    expect(calculateInspectionScore([{ rating: 1 }], config).qualityScore).toBe(10);
    expect(calculateInspectionScore([{ rating: 10 }], { ...config, acceptanceThreshold: 100 })).toMatchObject({ qualityScore: 100, completeness: 1, passed: true });
    expect(calculateInspectionScore([{ rating: 9 }], config).passed).toBe(true);
    expect(calculateInspectionScore([{ rating: 8 }], config).passed).toBe(false);
  });

  it('applies positive criterion weights and excludes N/A from the quality average', () => {
    const score = calculateInspectionScore([
      { rating: 10, state: 'rated', weight: 2 },
      { rating: 5, state: 'rated', weight: 1 },
      { rating: null, state: 'not_applicable', weight: 20 },
    ], config);
    expect(score).toMatchObject({ completeness: 1, passed: false, criticalDefects: 0 });
    expect(score.qualityScore).toBeCloseTo(250 / 3);
  });

  it('counts N/A as complete but not-inspected as incomplete', () => {
    expect(calculateInspectionScore([
      { rating: 8, state: 'rated' },
      { rating: null, state: 'not_applicable' },
      { rating: null, state: 'not_inspected' },
    ], config)).toMatchObject({ qualityScore: 80, completeness: 2 / 3, passed: false });
  });

  it('returns no quality score when all criteria are N/A or the inspection is empty', () => {
    expect(calculateInspectionScore([{ rating: null, state: 'not_applicable' }], config)).toEqual({ qualityScore: null, completeness: 1, passed: false, criticalDefects: 0 });
    expect(calculateInspectionScore([], config)).toEqual({ qualityScore: null, completeness: 0, passed: false, criticalDefects: 0 });
  });

  it('blocks a pass for critical ratings at or below the defect threshold', () => {
    expect(calculateInspectionScore([{ rating: 6, criticalDefect: true }], config)).toMatchObject({ qualityScore: 60, criticalDefects: 1, passed: false });
    expect(calculateInspectionScore([{ rating: 7, criticalDefect: true }], { ...config, acceptanceThreshold: 70 })).toMatchObject({ qualityScore: 70, criticalDefects: 0, passed: true });
  });

  it('preserves legacy 1–5 averaging, N/A and unrated interpretations', () => {
    const legacy: Criterion[] = [
      { rating: 1, notApplicable: false, weight: 9 },
      { rating: 5, notApplicable: false, weight: 1 },
      { rating: null, notApplicable: true },
      { rating: null, notApplicable: false },
    ];
    expect(calculateInspectionScore([{ rating: 1 }], config, 1).qualityScore).toBe(0);
    expect(calculateInspectionScore([{ rating: 5 }], config, 1).qualityScore).toBe(100);
    expect(calculateInspectionScore(legacy, config, 1)).toEqual({ qualityScore: 50, completeness: 0.75, passed: null, criticalDefects: 0 });
  });

  it('rejects invalid ratings, weights, states and scoring thresholds', () => {
    for (const rating of [0, 11, 1.5, Number.NaN]) {
      expect(() => calculateInspectionScore([{ rating }], config)).toThrow(RangeError);
    }
    expect(() => calculateInspectionScore([{ rating: 6 }], config, 1)).toThrow(RangeError);
    for (const weight of [0, -1, Number.POSITIVE_INFINITY]) {
      expect(() => calculateInspectionScore([{ rating: 8, weight }], config)).toThrow(RangeError);
    }
    expect(() => calculateInspectionScore([{ rating: null, state: 'rated' }], config)).toThrow(TypeError);
    expect(() => calculateInspectionScore([{ rating: 8, state: 'not_inspected' }], config)).toThrow(TypeError);
    for (const acceptanceThreshold of [-1, 101]) {
      expect(() => calculateInspectionScore([], { ...config, acceptanceThreshold })).toThrow(RangeError);
    }
    for (const defectThreshold of [0, 11]) {
      expect(() => calculateInspectionScore([], { ...config, defectThreshold })).toThrow(RangeError);
    }
  });
});
