import type { Action, Inspection, InspectionItem, InspectionScoreSnapshot, InspectionSnapshot, ScoringConfig, ScoringVersion } from '../db';
import { calculateInspectionScore } from './scoring';

const legacyConfig: ScoringConfig = { version: 2, acceptanceThreshold: 90, defectThreshold: 6 };

export function makeInspectionSnapshot(
  inspection: Inspection,
  items: InspectionItem[],
  actions: Action[],
  photoIds: string[],
  id: string,
  completedAt: string,
): InspectionSnapshot {
  const scoringVersion: ScoringVersion = inspection.scoringVersion ?? 1;
  const scoringConfig = scoringVersion === 2 ? inspection.scoringConfig ?? legacyConfig : null;
  const result = calculateInspectionScore(items, scoringConfig ?? legacyConfig, scoringVersion);
  const scoreSnapshot: InspectionScoreSnapshot = {
    methodologyVersion: scoringVersion,
    qualityScore: result.qualityScore,
    completeness: result.completeness,
    passed: scoringVersion === 1 ? null : result.passed,
    criticalDefects: result.criticalDefects,
    acceptanceThreshold: scoringConfig?.acceptanceThreshold ?? null,
    defectThreshold: scoringConfig?.defectThreshold ?? null,
    computedAt: completedAt,
  };
  const roomIds = [...(inspection.roomIds ?? [inspection.roomId])];
  const roomNames = [...(inspection.roomNames ?? [inspection.roomName])];
  const roomOrder = new Map(roomIds.map((roomId, index) => [roomId, index]));
  const snapshotItems = items.map((item) => ({ ...item }));
  snapshotItems.sort((a, b) => (roomOrder.get(a.roomId ?? inspection.roomId) ?? 0) - (roomOrder.get(b.roomId ?? inspection.roomId) ?? 0) || a.order - b.order);
  return {
    id,
    inspectionId: inspection.id,
    completedAt,
    siteId: inspection.siteId,
    siteName: inspection.siteName,
    roomId: inspection.roomId,
    roomName: inspection.roomName,
    roomIds,
    roomNames,
    templateId: inspection.templateId,
    templateTitle: inspection.templateTitle,
    date: inspection.date,
    ...(inspection.reference === undefined ? {} : { reference: inspection.reference }),
    scoringVersion,
    scoringConfig,
    scoreSnapshot,
    items: snapshotItems,
    actions: actions.map((action) => ({ ...action })),
    photoIds: [...photoIds],
  };
}
