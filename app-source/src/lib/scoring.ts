import type { InspectionScore, RatingState, ScoringConfig, ScoringVersion } from '../db';

type ScoringItem = { rating: number | null; state?: RatingState; notApplicable?: boolean; weight?: number; criticalDefect?: boolean };

function assertRange(name: string, value: number, min: number, max: number): void {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`${name} must be between ${min} and ${max}`);
}

export function calculateInspectionScore(items: readonly ScoringItem[], config: ScoringConfig, version: ScoringVersion = 2): InspectionScore {
  if (version !== 1 && version !== 2) throw new RangeError('Unsupported scoring version');
  if (config.version !== 2) throw new RangeError('Unsupported scoring configuration');
  assertRange('acceptanceThreshold', config.acceptanceThreshold, 0, 100);
  assertRange('defectThreshold', config.defectThreshold, 1, 10);

  let completed = 0;
  let rated = 0;
  let weightedTotal = 0;
  let totalWeight = 0;
  let legacyTotal = 0;
  let criticalDefects = 0;
  for (const item of items) {
    const weight = item.weight === undefined ? 1 : item.weight;
    if (!Number.isFinite(weight) || weight <= 0) throw new RangeError('weight must be positive');
    if (item.notApplicable !== undefined && typeof item.notApplicable !== 'boolean') throw new TypeError('notApplicable must be boolean');
    if (item.criticalDefect !== undefined && typeof item.criticalDefect !== 'boolean') throw new TypeError('criticalDefect must be boolean');
    const state = item.state === undefined ? item.notApplicable ? 'not_applicable' : item.rating === null ? 'not_inspected' : 'rated' : item.state;
    if (state !== 'rated' && state !== 'not_applicable' && state !== 'not_inspected') throw new TypeError('Invalid rating state');
    const { rating } = item;
    if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > (version === 1 ? 5 : 10))) {
      throw new RangeError(`rating must be an integer from 1 to ${version === 1 ? 5 : 10}`);
    }
    if (state === 'rated') {
      if (rating === null) throw new TypeError('Rated criteria need a rating');
      completed++;
      rated++;
      weightedTotal += rating * weight;
      totalWeight += weight;
      legacyTotal += rating;
      if (item.criticalDefect && rating <= config.defectThreshold) criticalDefects++;
    } else {
      if (rating !== null) throw new TypeError('Unrated criteria cannot have a rating');
      if (state === 'not_applicable') completed++;
    }
  }

  const qualityScore = rated === 0 ? null : version === 1 ? (legacyTotal / rated - 1) * 25 : weightedTotal / totalWeight * 10;
  const complete = items.length > 0 && completed === items.length;
  return {
    qualityScore,
    completeness: items.length === 0 ? 0 : completed / items.length,
    passed: version === 1 ? null : complete && qualityScore !== null && qualityScore >= config.acceptanceThreshold && criticalDefects === 0,
    criticalDefects,
  };
}
