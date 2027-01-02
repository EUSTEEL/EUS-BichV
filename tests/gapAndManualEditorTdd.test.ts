import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  buildNestingSheetCncPreviewData,
  computeSheetGapSummary,
  exportNestingSheetToCnc,
  exportNestingToCncZip,
  isNarrowVerticalGapPart,
  isOrthogonalCncAngle,
  NARROW_BAR_GAP_MAX_WIDTH_MM,
  NARROW_BAR_GAP_WIDTH_MM,
} from '../src/core/cncExporter';
import { buildSheetCutPlan, exportNestingSheetToDxf } from '../src/core/dxfExporter';
import {
  buildManualOverridesFromSession,
  canSaveEditSession,
  commitCamductRotationInSession,
  commitCamductTranslationInSession,
  commitConstrainedRotationInSession,
  commitRotateInSession,
  commitTranslateInSession,
  computeSelectionPivot,
  createNestingEditSession,
  EDITOR_BOUND_EPS,
  evaluateCamductRotation,
  evaluateCamductTranslation,
  findStagingSheetIndexForActive,
  pushSelectionToStagingSheet,
  redoEditSession,
  resolveConstrainedRotation,
  resolveConstrainedTranslation,
  restoreOriginalEditSession,
  selectPartsInMarquee,
  setEditorActiveSheetIdx,
  setEditorSelection,
  SNAP_ANGLES_45,
  snapEditorAngle45,
  transferSelectionToSheet,
  undoEditSession,
  validatePartsNoCollisionOnSheet,
} from '../src/core/nestingEditor';
import {
  computeNestingLayout,
  DEFAULT_NESTING_CONFIG,
  makeSheetOrientationKey,
  type NestingInputItem,
} from '../src/core/nestingEngine';
import { exportNestingPdfArrayBuffer } from '../src/core/pdfExporter';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';

function makeBichVItem(opts: {
  id: string;
  itemNo: string;
  L: number;
  W: number;
  wing: 30 | 40 | 50;
  thickness: number;
  quantity: number;
  lsx?: string;
  holeShape?: 'round' | 'oval';
}): NestingInputItem {
  const p = createDefaultBichVParams();
  p.L = opts.L;
  p.W = opts.W;
  p.wingA = opts.wing;
  p.wingB = opts.wing;
  p.thickness = opts.thickness;
  p.holes.enabled = true;
  if (opts.holeShape === 'oval') {
    p.holes.cornerHole = { ...p.holes.cornerHole, shape: 'oval', ovalWidth: 10, ovalLength: 20 };
    p.holes.bodyHole = { ...p.holes.bodyHole, shape: 'oval', ovalWidth: 10, ovalLength: 20 };
  }
  return {
    id: opts.id,
    lsx: opts.lsx ?? '20500',
    itemNo: opts.itemNo,
    flangeType: 'bich-v-vuong',
    thickness: opts.thickness,
    quantity: opts.quantity,
    totalLengthL: opts.L,
    computed: computeBichV(p),
  };
}

function parsePiercePoints(cncText: string): Array<{ x: number; y: number }> {
  const lines = cncText.split('\r\n').filter(Boolean);
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const m = lines[i].match(/^N\d+\s+G00\s+X(-?\d+\.\d)\s+Y(-?\d+\.\d)/);
    if (m && /^N\d+\s+T01$/.test(lines[i + 1])) {
      pts.push({ x: Number(m[1]), y: Number(m[2]) });
    }
  }
  return pts;
}

interface ParsedDxfEntity {
  type: string;
  pairs: Array<[number, string]>;
}

function parseDxfModelEntities(dxfText: string): ParsedDxfEntity[] {
  const lines = dxfText.split(/\r?\n/);
  const entities: ParsedDxfEntity[] = [];
  let inEntities = false;
  let current: ParsedDxfEntity | null = null;

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    const val = lines[i + 1].trim();
    if (code === 2 && (val === 'ENTITIES' || val === 'BLOCKS')) {
      inEntities = true;
      continue;
    }
    if (code === 0 && val === 'ENDSEC') {
      if (current) {
        entities.push(current);
        current = null;
      }
      inEntities = false;
      continue;
    }
    if (!inEntities) continue;
    if (code === 0) {
      if (current) entities.push(current);
      if (val === 'LINE' || val === 'ARC' || val === 'CIRCLE' || val === 'LWPOLYLINE') {
        current = { type: val, pairs: [] };
      } else {
        current = null;
      }
    } else if (current) {
      current.pairs.push([code, val]);
    }
  }
  return entities;
}

describe('TDD Đợt mới — Gap giữ phôi 0.8 mm (.CNC) & Đại tu Chỉnh sửa 2D (Va chạm cứng, Xoay chuột phải hít 45°, Tấm chờ)', () => {
  it('[GAP-1] V40×40 (80 mm) & V30×30 (60 mm) xoay đứng dọc trục Y sinh đúng 1 điểm Gap 0.8 mm ở giữa cạnh dài, 0 điểm đục mồi thứ 2 & đồng bộ xem trước .CNC', () => {
    expect(NARROW_BAR_GAP_MAX_WIDTH_MM).toBe(80);
    expect(NARROW_BAR_GAP_WIDTH_MM).toBe(0.8);

    const itemV40 = makeBichVItem({
      id: 'gap-v40',
      itemNo: '1',
      L: 800,
      W: 600,
      wing: 40, // 40+40 = 80 mm
      thickness: 2,
      quantity: 1,
    });
    const itemV30 = makeBichVItem({
      id: 'gap-v30',
      itemNo: '2',
      L: 700,
      W: 500,
      wing: 30, // 30+30 = 60 mm
      thickness: 2,
      quantity: 1,
    });

    const nesting = computeNestingLayout([itemV40, itemV30], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '90',
      smartRotate: false,
      remnantCutEnabled: true,
    });

    expect(nesting.sheets).toHaveLength(1);
    const sheet = nesting.sheets[0];
    expect(sheet.placements.length).toBe(8);
    expect(sheet.placements.every((pl) => isNarrowVerticalGapPart(pl))).toBe(true);

    const exported = exportNestingSheetToCnc(sheet, false);
    expect(exported.gapPartCount).toBe(8);
    expect(exported.gapMarkers).toHaveLength(8);
    expect(exported.stats.gapPartCount).toBe(8);

    const gapContours = exported.contours.filter((c) => c.hasMicroJoint);
    expect(gapContours).toHaveLength(8);
    for (const c of gapContours) {
      expect(c.isClosed).toBe(false);
      expect(c.gapMarker).toBeDefined();
      expect(c.gapMarker!.gapMm).toBe(0.8);
      const dist = Math.hypot(
        c.endPoint.x - c.startPoint.x,
        c.endPoint.y - c.startPoint.y,
      );
      expect(dist).toBeCloseTo(0.8, 2);
      expect(Math.abs(c.startPoint.x - c.endPoint.x)).toBeLessThan(0.05);
      const ys = c.segments.flatMap((s) => [s.from.y, s.to.y]);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const midY = (minY + maxY) / 2;
      expect(Math.abs(c.gapMarker!.y - midY)).toBeLessThan(50);
    }

    const totalHoles = sheet.placements.reduce((s, pl) => s + pl.holes.length, 0);
    const holeContours = exported.contours.filter((c) => c.stage === 'hole');
    expect(holeContours).toHaveLength(totalHoles);
    const standaloneContours = exported.contours.filter((c) => c.stage === 'part-standalone');
    expect(standaloneContours).toHaveLength(8);

    const pierces = parsePiercePoints(exported.cncText);
    expect(pierces).toHaveLength(exported.stats.pierceCount);
    for (const pt of pierces) {
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(sheet.sheetWidth);
    }

    const preview = buildNestingSheetCncPreviewData('20500', sheet, false);
    expect(preview.gapPartCount).toBe(8);
    expect(preview.gapMarkers).toHaveLength(8);
    expect(preview.cncStats?.pierceCount).toBe(exported.stats.pierceCount);
  });

  it('[GAP-2] Không tạo Gap cho thanh V40×40 / V30×30 nằm ngang (0°) và không tạo cho V50×50 (khổ 100 mm) kể cả khi xoay đứng 90°', () => {
    const itemV40 = makeBichVItem({
      id: 'no-gap-v40-h',
      itemNo: '1',
      L: 800,
      W: 600,
      wing: 40,
      thickness: 2,
      quantity: 1,
    });
    const itemV30 = makeBichVItem({
      id: 'no-gap-v30-h',
      itemNo: '2',
      L: 700,
      W: 500,
      wing: 30,
      thickness: 2,
      quantity: 1,
    });

    const nestHoriz = computeNestingLayout([itemV40, itemV30], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
    });
    for (const sh of nestHoriz.sheets) {
      expect(sh.placements.every((pl) => !isNarrowVerticalGapPart(pl))).toBe(true);
      const cnc = exportNestingSheetToCnc(sh, false);
      expect(cnc.gapPartCount).toBe(0);
      expect(cnc.gapMarkers).toHaveLength(0);
    }

    const itemV50 = makeBichVItem({
      id: 'no-gap-v50-v',
      itemNo: '3',
      L: 800,
      W: 600,
      wing: 50,
      thickness: 2,
      quantity: 2,
    });
    const nestV50Vert = computeNestingLayout([itemV50], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '90',
      smartRotate: false,
    });
    for (const sh of nestV50Vert.sheets) {
      expect(sh.placements.every((pl) => !isNarrowVerticalGapPart(pl))).toBe(true);
      const cnc = exportNestingSheetToCnc(sh, false);
      expect(cnc.gapPartCount).toBe(0);
      expect(cnc.gapMarkers).toHaveLength(0);
    }
  });

  it('[GAP-3] Bật Cắt Trùng Đường (coEdge = true) trên hỗn hợp V40×40 (80 mm) đứng + V50×50 (100 mm) đứng & tôn cuộn 1.5 mm: không thanh kế bên nào cắt đứt mối Gap 0.8 mm, 0 đoạn thừa < 0.2 mm, cắt đứt cuộn Y: 0.0 → 1202.0 nguyên vẹn', () => {
    const itemV40Coil = makeBichVItem({
      id: 'co-v40-15',
      itemNo: '1',
      L: 900,
      W: 700,
      wing: 40,
      thickness: 1.5,
      quantity: 2,
    });
    const itemV50Coil = makeBichVItem({
      id: 'co-v50-15',
      itemNo: '2',
      L: 900,
      W: 700,
      wing: 50,
      thickness: 1.5,
      quantity: 1,
    });

    const nestCoEdge = computeNestingLayout([itemV40Coil, itemV50Coil], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      gap: 0,
      coEdge: true,
      rotationMode: '90',
      smartRotate: false,
      remnantCutEnabled: true,
    });

    expect(nestCoEdge.sheets.length).toBeGreaterThanOrEqual(1);
    const sheet = nestCoEdge.sheets[0];
    expect(sheet.isCoilMode).toBe(true);

    const expectedGapBars = sheet.placements.filter((pl) => isNarrowVerticalGapPart(pl));
    expect(expectedGapBars.length).toBe(8);

    const cnc = exportNestingSheetToCnc(sheet, true);
    expect(cnc.gapPartCount).toBe(expectedGapBars.length);
    expect(cnc.gapMarkers).toHaveLength(expectedGapBars.length);
    expect(cnc.stats.hasCoilCutoff).toBe(true);

    const lastContour = cnc.contours[cnc.contours.length - 1];
    expect(lastContour.isCoilCutoff).toBe(true);
    expect(lastContour.startPoint.y).toBe(0);
    expect(lastContour.endPoint.y).toBe(1202);

    for (const gm of cnc.gapMarkers) {
      const gapLow = gm.y - 0.35;
      const gapHigh = gm.y + 0.35;
      for (const c of cnc.contours) {
        if (c.isCoilCutoff) continue;
        for (const seg of c.segments) {
          if (seg.type !== 'G01') continue;
          if (Math.abs(seg.from.x - gm.x) <= 0.12 && Math.abs(seg.to.x - gm.x) <= 0.12) {
            const sLow = Math.min(seg.from.y, seg.to.y);
            const sHigh = Math.max(seg.from.y, seg.to.y);
            const overlapsGap = sHigh > gapLow && sLow < gapHigh;
            expect(
              overlapsGap,
              `Đoạn cắt G01 x=${seg.from.x} (${sLow}..${sHigh}) đã cắt đè qua mối Gap tại (${gm.x}, ${gm.y})!`,
            ).toBe(false);
          }
        }
      }
    }

    const pierces = parsePiercePoints(cnc.cncText);
    for (const pt of pierces) {
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(sheet.sheetWidth);
    }
    for (const c of cnc.contours) {
      const totalSegLen = c.segments.reduce(
        (sum, s) => sum + Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y),
        0,
      );
      expect(totalSegLen).toBeGreaterThanOrEqual(0.2);
    }

    const nestPureV40Coil = computeNestingLayout([itemV40Coil], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 6000,
      gap: 0,
      coEdge: true,
      rotationMode: '90',
      smartRotate: false,
      remnantCutEnabled: true,
    });
    expect(nestPureV40Coil.sheets).toHaveLength(1);
    const pureSheet = nestPureV40Coil.sheets[0];
    expect(pureSheet.isCoilMode).toBe(true);
    const pureCnc = exportNestingSheetToCnc(pureSheet, true);
    const pureCutoff = pureCnc.contours[pureCnc.contours.length - 1];
    expect(pureCutoff.isCoilCutoff).toBe(true);
    expect(pureCutoff.startPoint.y).toBe(0);
    expect(pureCutoff.endPoint.y).toBe(1202);
    const cutoffX = pureCutoff.startPoint.x;
    for (const gm of pureCnc.gapMarkers) {
      expect(gm.x).toBeLessThan(cutoffX - 0.5);
    }
    expect(pureCnc.contours.filter((c) => c.isCoilCutoff)).toHaveLength(1);
  });

  it('[EDIT-1] Va chạm cứng resolveConstrainedTranslation: trượt sát mép tấm & sát mép phôi đúng khe 0 mm (Cắt Trùng Đường) hoặc gap mm (cắt thường), chọn cụm nhiều phôi & đẩy tinh 1 mm theo 4 hướng', () => {
    const item = makeBichVItem({
      id: 'edit-1',
      itemNo: '10',
      L: 800,
      W: 500,
      wing: 40,
      thickness: 2,
      quantity: 1,
    });

    // (a) Cắt thường gap = 3 mm: kéo trượt sát mép tấm và sát mép phôi tĩnh dừng chính xác đúng 3.000 mm
    const nestGap = computeNestingLayout([item], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
      remnantCutEnabled: true,
    });

    const session0 = createNestingEditSession(nestGap, 0);
    const sh0 = session0.current.sheets[0];
    expect(sh0.parts.length).toBe(4);

    // Kéo thanh trên cùng lên cao (+300 mm) rồi kéo ngược lao thẳng xuống thanh bên dưới → dừng đúng khe 3.000 mm
    const sortedByY = [...sh0.parts].sort((a, b) => a.placement.y - b.placement.y);
    const topUid = sortedByY[sortedByY.length - 1].placement.uid;
    const belowTop = sortedByY[sortedByY.length - 2];

    const liftRes = commitTranslateInSession(session0, [topUid], 0, 300);
    expect(liftRes.ok).toBe(true);
    const liftedSheet = liftRes.session.current.sheets[0];
    const liftedPart = liftedSheet.parts.find((p) => p.placement.uid === topUid)!;
    const pushDown = resolveConstrainedTranslation(
      liftedSheet,
      [topUid],
      0,
      -400,
      liftRes.session.config,
    );
    expect(pushDown.collided).toBe(true);
    const actualGapY = liftedPart.bbox.minY + pushDown.dy - belowTop.bbox.maxY;
    expect(actualGapY).toBeCloseTo(3, 3);

    // Kéo quá mép phải (+5000 mm) và mép dưới (-5000 mm) → áp sát đúng biên 3200 và 0
    const clampedRes = resolveConstrainedTranslation(
      liftedSheet,
      [topUid],
      5000,
      -5000,
      liftRes.session.config,
    );
    expect(liftedPart.bbox.maxX + clampedRes.dx).toBeCloseTo(3200, 3);
    expect(liftedPart.bbox.minY + clampedRes.dy).toBeGreaterThanOrEqual(-0.001);
    expect(clampedRes.clampedToBounds).toBe(true);

    // (b) Cắt Trùng Đường (coEdge = true, gap = 0 mm): kéo tách ra rồi kéo trượt ép sát lại → khe tiếp xúc đúng 0.000 mm!
    const nestCo = computeNestingLayout([item], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 0,
      coEdge: true,
      rotationMode: '0',
      smartRotate: false,
    });
    const sCo0 = createNestingEditSession(nestCo, 0);
    const coSorted = [...sCo0.current.sheets[0].parts].sort((a, b) => a.placement.y - b.placement.y);
    const coTopUid = coSorted[coSorted.length - 1].placement.uid;
    const coBelow = coSorted[coSorted.length - 2];

    const coLift = commitTranslateInSession(sCo0, [coTopUid], 0, 200);
    expect(coLift.ok).toBe(true);
    const coLiftedSheet = coLift.session.current.sheets[0];
    const coLiftedTop = coLiftedSheet.parts.find((p) => p.placement.uid === coTopUid)!;
    const coSnapBack = resolveConstrainedTranslation(
      coLiftedSheet,
      [coTopUid],
      0,
      -260,
      coLift.session.config,
    );
    const coGapY = coLiftedTop.bbox.minY + coSnapBack.dy - coBelow.bbox.maxY;
    expect(coGapY).toBeCloseTo(0, 3);

    // (c) Quét khung chọn cụm nhiều phôi + đẩy tinh 1 mm theo đủ 4 hướng ↑ ↓ ← →
    const topTwo = [sortedByY[2], sortedByY[3]];
    const marqueeHits = selectPartsInMarquee(
      sh0,
      topTwo[0].bbox.minX - 1,
      topTwo[0].bbox.minY + 1,
      topTwo[1].bbox.maxX + 1,
      topTwo[1].bbox.maxY - 1,
    );
    expect(marqueeHits).toHaveLength(2);

    const movedCluster = commitTranslateInSession(session0, marqueeHits, 250, 250);
    expect(movedCluster.ok).toBe(true);
    const pBeforeA = movedCluster.session.current.sheets[0].parts.find(
      (p) => p.placement.uid === marqueeHits[0],
    )!;
    const pBeforeB = movedCluster.session.current.sheets[0].parts.find(
      (p) => p.placement.uid === marqueeHits[1],
    )!;
    const relDx = pBeforeB.placement.x - pBeforeA.placement.x;
    const relDy = pBeforeB.placement.y - pBeforeA.placement.y;

    // Đẩy tinh 1 mm: phải (+1,0) → lên (0,+1) → trái (-1,0) → xuống (0,-1)
    const nRight = commitTranslateInSession(movedCluster.session, marqueeHits, 1, 0);
    expect(nRight.ok).toBe(true);
    const nUp = commitTranslateInSession(nRight.session, marqueeHits, 0, 1);
    expect(nUp.ok).toBe(true);
    const pAfterUpA = nUp.session.current.sheets[0].parts.find(
      (p) => p.placement.uid === marqueeHits[0],
    )!;
    const pAfterUpB = nUp.session.current.sheets[0].parts.find(
      (p) => p.placement.uid === marqueeHits[1],
    )!;
    expect(pAfterUpA.placement.x).toBeCloseTo(pBeforeA.placement.x + 1, 3);
    expect(pAfterUpA.placement.y).toBeCloseTo(pBeforeA.placement.y + 1, 3);
    expect(pAfterUpB.placement.x - pAfterUpA.placement.x).toBeCloseTo(relDx, 3);
    expect(pAfterUpB.placement.y - pAfterUpA.placement.y).toBeCloseTo(relDy, 3);

    const nLeft = commitTranslateInSession(nUp.session, marqueeHits, -1, 0);
    expect(nLeft.ok).toBe(true);
    const nDown = commitTranslateInSession(nLeft.session, marqueeHits, 0, -1);
    expect(nDown.ok).toBe(true);
    const pBackA = nDown.session.current.sheets[0].parts.find(
      (p) => p.placement.uid === marqueeHits[0],
    )!;
    expect(pBackA.placement.x).toBeCloseTo(pBeforeA.placement.x, 3);
    expect(pBackA.placement.y).toBeCloseTo(pBeforeA.placement.y, 3);

    expect(
      validatePartsNoCollisionOnSheet(
        nDown.session.current.sheets[0].sheetLength,
        nDown.session.current.sheets[0].sheetWidth,
        nDown.session.current.sheets[0].parts.map((p) => p.placement),
        nDown.session.current.sheets[0].thickness,
        nDown.session.config,
      ),
    ).toBe(true);
  });

  it('[EDIT-2] Xoay mượt giữ chuột phải: tâm hình học computeSelectionPivot, hít 8 mốc 45° (±5°), giữ Alt xoay tự do, chặn va chạm cứng bước 0.1° & Hoàn tác / Làm lại / Khôi phục gốc', () => {
    // (a) Kiểm định 8 mốc hít bội 45° trong vùng ±5° và tắt hít khi giữ Alt
    expect(SNAP_ANGLES_45).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
    for (const mark of SNAP_ANGLES_45) {
      const snapLow = snapEditorAngle45(mark - 4.4, 0, false);
      expect(snapLow.snapped).toBe(true);
      expect(snapLow.targetAbsDeg).toBe(mark);

      const snapHigh = snapEditorAngle45(mark + 4.4, 0, false);
      expect(snapHigh.snapped).toBe(true);
      expect(snapHigh.targetAbsDeg).toBe(mark);

      // Giữ Alt (disableSnap = true) → xoay tự do không hít
      const freeAlt = snapEditorAngle45(mark + 3.2, 0, true);
      expect(freeAlt.snapped).toBe(false);
      expect(freeAlt.snappedMarkDeg).toBeNull();
      expect(freeAlt.targetAbsDeg).toBeCloseTo((mark + 3.2) % 360, 1);
    }
    const outsideSnap = snapEditorAngle45(52.4, 0, false);
    expect(outsideSnap.snapped).toBe(false);
    expect(outsideSnap.targetAbsDeg).toBeCloseTo(52.4, 1);

    // (b) Kiểm định computeSelectionPivot và resolveConstrainedRotation chặn va chạm cứng bước 0.1°
    const item = makeBichVItem({
      id: 'edit-rot-smooth',
      itemNo: '11',
      L: 800,
      W: 500,
      wing: 40,
      thickness: 2,
      quantity: 1,
    });
    const nesting = computeNestingLayout([item], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
    });

    const s0 = createNestingEditSession(nesting, 0);
    const sh0 = s0.current.sheets[0];
    const uid = sh0.parts[0].placement.uid;
    const origPos = {
      x: sh0.parts[0].placement.x,
      y: sh0.parts[0].placement.y,
      rot: sh0.parts[0].placement.rotationDeg,
    };

    // Đưa thanh ra vùng trống sát mép dưới (y = 100 mm, dài ~800 mm) → xoay 90° sẽ đụng mép dưới Y = 0!
    const movedNearEdge = commitTranslateInSession(s0, [uid], 1100, 100 - origPos.y);
    expect(movedNearEdge.ok).toBe(true);
    const shEdge = movedNearEdge.session.current.sheets[0];
    const partEdge = shEdge.parts.find((p) => p.placement.uid === uid)!;
    const pivot = computeSelectionPivot(shEdge, [uid])!;
    expect(pivot.x).toBeCloseTo((partEdge.bbox.minX + partEdge.bbox.maxX) / 2, 2);
    expect(pivot.y).toBeCloseTo((partEdge.bbox.minY + partEdge.bbox.maxY) / 2, 2);

    const rotBlocked = resolveConstrainedRotation(shEdge, [uid], 90, movedNearEdge.session.config, {
      pivot,
      prevValidDeltaDeg: 0,
      stepDeg: 0.1,
    });
    expect(rotBlocked.collided).toBe(true);
    expect(rotBlocked.clampedToBounds).toBe(true);
    expect(rotBlocked.appliedDeltaDeg).toBeGreaterThan(5);
    expect(rotBlocked.appliedDeltaDeg).toBeLessThan(45);
    // Độ chính xác bước 0.1°: áp dụng góc appliedDeltaDeg hợp lệ, còn thêm +0.2° là bị chặn không tiến thêm
    const commitStop = commitConstrainedRotationInSession(
      movedNearEdge.session,
      [uid],
      rotBlocked.appliedDeltaDeg,
      pivot,
    );
    expect(commitStop.ok).toBe(true);
    const probePast = resolveConstrainedRotation(
      shEdge,
      [uid],
      rotBlocked.appliedDeltaDeg + 0.5,
      movedNearEdge.session.config,
      { pivot, prevValidDeltaDeg: rotBlocked.appliedDeltaDeg, stepDeg: 0.1 },
    );
    expect(probePast.collided).toBe(true);
    expect(probePast.appliedDeltaDeg).toBeLessThanOrEqual(rotBlocked.appliedDeltaDeg + 0.1001);

    // Đưa ra giữa tấm rộng rãi → xoay mượt 45° (hít) → xoay thêm -17.7° (27.3° tự do) → Hoàn tác / Làm lại / Khôi phục gốc
    const movedCenter = commitTranslateInSession(s0, [uid], 1200, 520);
    expect(movedCenter.ok).toBe(true);
    const rot45 = commitConstrainedRotationInSession(movedCenter.session, [uid], 45);
    expect(rot45.ok).toBe(true);
    const p45 = rot45.session.current.sheets[0].parts.find((p) => p.placement.uid === uid)!;
    expect(p45.placement.rotationDeg).toBeCloseTo(45, 2);
    expect(p45.placement.coEdgeEligible).toBe(false);

    const rot273 = commitConstrainedRotationInSession(rot45.session, [uid], -17.7);
    expect(rot273.ok).toBe(true);
    const p273 = rot273.session.current.sheets[0].parts.find((p) => p.placement.uid === uid)!;
    expect(p273.placement.rotationDeg).toBeCloseTo(27.3, 1);

    // Hoàn tác về 45° → Làm lại về 27.3° → Khôi phục gốc về đúng tọa độ ban đầu
    const sUndo = undoEditSession(rot273.session);
    expect(
      sUndo.current.sheets[0].parts.find((p) => p.placement.uid === uid)!.placement.rotationDeg,
    ).toBeCloseTo(45, 2);
    const sRedo = redoEditSession(sUndo);
    expect(
      sRedo.current.sheets[0].parts.find((p) => p.placement.uid === uid)!.placement.rotationDeg,
    ).toBeCloseTo(27.3, 1);
    const sRestored = restoreOriginalEditSession(sRedo);
    const pOrig = sRestored.current.sheets[0].parts.find((p) => p.placement.uid === uid)!;
    expect(pOrig.placement.x).toBeCloseTo(origPos.x, 2);
    expect(pOrig.placement.y).toBeCloseTo(origPos.y, 2);
    expect(pOrig.placement.rotationDeg).toBeCloseTo(origPos.rot, 2);
  });

  it('[EDIT-3] Kiểm kê & bảo vệ góc chéo (45°, 27.3°) toàn bộ pipeline manualSheetLayouts → .CNC (cung G02/G03, cắt biên độc lập, tắt Gap chéo & bật lại khi về 90°/270°), .DXF (lỗ Oval LINE/ARC) & .PDF', () => {
    const itemOval = makeBichVItem({
      id: 'diag-oval',
      itemNo: '12',
      L: 800,
      W: 500,
      wing: 40, // 80 mm (đủ điều kiện Gap khi đứng 90°/270°, tắt khi chéo!)
      thickness: 2,
      quantity: 1,
      holeShape: 'oval',
    });

    const cfgCo = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 0,
      coEdge: true,
      rotationMode: '0' as const,
      smartRotate: false,
      remnantCutEnabled: true,
    };

    const nestBase = computeNestingLayout([itemOval], cfgCo);
    let sess = createNestingEditSession(nestBase, 0);
    const barUid = sess.current.sheets[0].parts[0].placement.uid;

    // Di chuyển thanh 0 ra giữa vùng trống rộng rồi xoay chéo 45°
    const mv = commitTranslateInSession(sess, [barUid], 1300, 520);
    expect(mv.ok).toBe(true);
    const rot45 = commitConstrainedRotationInSession(mv.session, [barUid], 45);
    expect(rot45.ok).toBe(true);
    sess = rot45.session;

    const ov45 = buildManualOverridesFromSession(sess);
    expect(ov45.ok).toBe(true);
    if (!ov45.ok) return;

    // Nạp lại qua computeNestingLayout xác nhận manualSheetLayouts chấp nhận góc chéo 45°!
    const nest45 = computeNestingLayout([itemOval], {
      ...cfgCo,
      manualSheetLayouts: ov45.overrides,
    });
    expect(nest45.sheets).toHaveLength(1);
    expect(nest45.sheets[0].isManualEdited).toBe(true);
    const diagPart = nest45.sheets[0].placements.find((p) => p.uid === barUid)!;
    expect(diagPart.rotationDeg).toBeCloseTo(45, 2);
    expect(isOrthogonalCncAngle(diagPart.rotationDeg)).toBe(false);
    expect(diagPart.coEdgeEligible).toBe(false);

    // 1) Kiểm định .CNC ở góc chéo 45°:
    // - Tắt Gap trục Y cho thanh chéo (gapPartCount === 0)
    // - Thanh chéo đi nhánh cắt biên độc lập (part-standalone), không gộp Cắt Trùng Đường
    // - Mọi cung G02/G03 có bán kính hợp lệ thỏa chord < 2 * R, 100% điểm mở cắt trong [0..sheetWidth]
    expect(isNarrowVerticalGapPart(diagPart)).toBe(false);
    const cutPlan45 = buildSheetCutPlan(nest45.sheets[0], true);
    expect(cutPlan45.orderedStandaloneContours.length).toBeGreaterThanOrEqual(1);

    const cnc45 = exportNestingSheetToCnc(nest45.sheets[0], true);
    expect(cnc45.gapPartCount).toBe(0);
    expect(cnc45.cncText).toContain('M03');
    const arcSegs = cnc45.contours.flatMap((c) => c.segments).filter((s) => s.type !== 'G01');
    expect(arcSegs.length).toBeGreaterThan(0);
    for (const seg of arcSegs) {
      const chord = Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y);
      expect(Number.isFinite(seg.radius)).toBe(true);
      expect(chord).toBeLessThan(2 * seg.radius + 1e-4);
    }
    const pierces45 = parsePiercePoints(cnc45.cncText);
    for (const pt of pierces45) {
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(nest45.sheets[0].sheetWidth);
    }

    // 2) Kiểm định .DXF ở góc chéo 45°:
    // 100% lỗ Oval của thanh 45° xuất thành LINE + ARC nối khít (0 LWPOLYLINE cho lỗ)
    const { dxfText } = exportNestingSheetToDxf(nest45.sheets[0], true);
    const entities = parseDxfModelEntities(dxfText);
    const arcCount = entities.filter((e) => e.type === 'ARC').length;
    const totalOvalHoles = nest45.sheets[0].placements.reduce((s, p) => s + p.holes.length, 0);
    expect(arcCount).toBe(totalOvalHoles * 2);

    // 3) Kiểm định .PDF ở góc chéo 45°: hợp lệ, không lỗi/NaN
    const pdf45 = exportNestingPdfArrayBuffer('20500', nest45);
    expect(new TextDecoder('latin1').decode(new Uint8Array(pdf45).slice(0, 8))).toContain('%PDF-');
    expect(pdf45.byteLength).toBeGreaterThan(15_000);

    // 4) Xoay từ 45° về 90° (và kiểm cả 270°) → Gap trục Y tự bật lại đúng 1 thanh!
    const rotTo90 = commitConstrainedRotationInSession(sess, [barUid], 45);
    expect(rotTo90.ok).toBe(true);
    const ov90 = buildManualOverridesFromSession(rotTo90.session);
    expect(ov90.ok).toBe(true);
    if (!ov90.ok) return;
    const nest90 = computeNestingLayout([itemOval], {
      ...cfgCo,
      manualSheetLayouts: ov90.overrides,
    });
    const barAt90 = nest90.sheets[0].placements.find((p) => p.uid === barUid)!;
    expect(barAt90.rotationDeg).toBe(90);
    expect(isNarrowVerticalGapPart(barAt90)).toBe(true);
    expect(exportNestingSheetToCnc(nest90.sheets[0], true).gapPartCount).toBe(1);

    const rotTo270 = commitRotateInSession(rotTo90.session, [barUid], 180);
    expect(rotTo270.ok).toBe(true);
    const ov270 = buildManualOverridesFromSession(rotTo270.session);
    expect(ov270.ok).toBe(true);
    if (!ov270.ok) return;
    const nest270 = computeNestingLayout([itemOval], {
      ...cfgCo,
      manualSheetLayouts: ov270.overrides,
    });
    const barAt270 = nest270.sheets[0].placements.find((p) => p.uid === barUid)!;
    expect(barAt270.rotationDeg).toBe(270);
    expect(isNarrowVerticalGapPart(barAt270)).toBe(true);
    expect(exportNestingSheetToCnc(nest270.sheets[0], true).gapPartCount).toBe(1);
  });

  it('[EDIT-4] Vòng đời Tấm chờ ở cuối nhóm độ dày: tự tạo tấm trống cùng khổ tôn, Đẩy sang tấm chờ, kéo xoay như tấm thật, giữ thành tấm chính khi có phôi (xuất .CNC/.ZIP/.PDF), tự xóa gọn nếu 0 phôi, khóa độc lập không nhảy domino & rào chắn đổi khe/quy cách', async () => {
    const item15 = makeBichVItem({
      id: 'st-15',
      itemNo: '1',
      L: 800,
      W: 500,
      wing: 40,
      thickness: 1.5,
      quantity: 1,
    });
    const item20 = makeBichVItem({
      id: 'st-20',
      itemNo: '2',
      L: 900,
      W: 600,
      wing: 40,
      thickness: 2,
      quantity: 2, // 8 thanh t=2 mm trên 1 tấm 1250×3200
    });

    const baseCfg = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0' as const,
      smartRotate: false,
      remnantCutEnabled: true,
    };

    const nestMulti = computeNestingLayout([item15, item20], baseCfg);
    const idxSheet20 = nestMulti.sheets.findIndex((s) => Math.abs(s.thickness - 2) < 1e-4);
    expect(idxSheet20).toBeGreaterThanOrEqual(0);

    // (a) Mở Chỉnh sửa 2D tại nhóm t=2 mm → tự tạo sẵn đúng 1 Tấm chờ trống cuối nhóm t=2 mm cùng khổ tôn
    let sess = createNestingEditSession(nestMulti, idxSheet20);
    const stagingIdx20 = findStagingSheetIndexForActive(sess);
    expect(stagingIdx20).toBeGreaterThan(sess.current.activeSheetIdx);
    const staging20 = sess.current.sheets[stagingIdx20];
    expect(staging20.isStagingSheet).toBe(true);
    expect(staging20.parts).toHaveLength(0);
    expect(staging20.thickness).toBe(2);
    expect(staging20.sheetWidth).toBe(nestMulti.sheets[idxSheet20].sheetWidth);
    expect(staging20.sheetLength).toBe(nestMulti.sheets[idxSheet20].sheetLength);

    // Nếu không đẩy phôi nào vào Tấm chờ và bấm Lưu chỉnh sửa → Tấm chờ rỗng tự xóa gọn (0 tấm thừa)
    expect(canSaveEditSession(sess).ok).toBe(true);
    const ovEmpty = buildManualOverridesFromSession(sess);
    expect(ovEmpty.ok).toBe(true);
    if (!ovEmpty.ok) return;
    expect(ovEmpty.overrides).toBeUndefined();

    // Đổi sang nhóm độ dày 1.5 mm → dọn Tấm chờ rỗng của nhóm 2 mm và tự tạo Tấm chờ mới cho nhóm 1.5 mm
    const idx15InEdit = sess.current.sheets.findIndex((s) => Math.abs(s.thickness - 1.5) < 1e-4);
    const sess15 = setEditorActiveSheetIdx(sess, idx15InEdit);
    const stagingIdx15 = findStagingSheetIndexForActive(sess15);
    expect(stagingIdx15).toBeGreaterThan(-1);
    expect(sess15.current.sheets[stagingIdx15].thickness).toBe(1.5);
    expect(sess15.current.sheets.filter((s) => s.isStagingSheet)).toHaveLength(1);

    // Chặn tuyệt đối chuyển phôi dày 1.5 mm sang tấm dày 2 mm
    const p15Uid = sess15.current.sheets[sess15.current.activeSheetIdx].parts[0].placement.uid;
    const idx20InSess15 = sess15.current.sheets.findIndex((s) => Math.abs(s.thickness - 2) < 1e-4);
    const wrongThkRes = transferSelectionToSheet(setEditorSelection(sess15, [p15Uid]), idx20InSess15);
    expect(wrongThkRes.ok).toBe(false);

    // (b) Đẩy cụm 2 phôi từ tấm 2 mm sang Tấm chờ → mở Tấm chờ kéo thả & xoay 45° như tấm thật → Lưu giữ thành tấm chính thức!
    const active20 = sess.current.sheets[sess.current.activeSheetIdx];
    const pushUids = [active20.parts[0].placement.uid, active20.parts[1].placement.uid];
    const pushed = pushSelectionToStagingSheet(setEditorSelection(sess, pushUids));
    expect(pushed.ok).toBe(true);
    sess = pushed.session;
    const stIdxAfterPush = findStagingSheetIndexForActive(sess);
    expect(sess.current.sheets[stIdxAfterPush].parts).toHaveLength(2);

    // Mở Tấm chờ, kéo phôi đầu ra khoảng trống thoáng (dx=+1100, dy=+550) rồi xoay mượt 45°
    sess = setEditorActiveSheetIdx(sess, stIdxAfterPush);
    const mvSt = commitTranslateInSession(sess, [pushUids[0]], 1100, 550);
    expect(mvSt.ok).toBe(true);
    const rotSt = commitConstrainedRotationInSession(mvSt.session, [pushUids[0]], 45);
    expect(rotSt.ok).toBe(true);
    sess = rotSt.session;

    // Lưu chỉnh sửa → Tấm chờ có 2 phôi trở thành tấm chính thức mới (tổng số tấm tăng đúng +1)!
    const ovWithStaging = buildManualOverridesFromSession(sess);
    expect(ovWithStaging.ok).toBe(true);
    if (!ovWithStaging.ok) return;

    const nestSaved = computeNestingLayout([item15, item20], {
      ...baseCfg,
      manualSheetLayouts: ovWithStaging.overrides,
    });
    expect(nestSaved.sheets).toHaveLength(nestMulti.sheets.length + 1);
    expect(nestSaved.totalPartsPlaced).toBe(nestMulti.totalPartsPlaced);
    const promotedSheet = nestSaved.sheets[nestSaved.sheets.length - 1];
    expect(promotedSheet.isManualEdited).toBe(true);
    expect(promotedSheet.placements).toHaveLength(2);
    expect(promotedSheet.placements.find((p) => p.uid === pushUids[0])!.rotationDeg).toBeCloseTo(45, 1);

    // Xuất thẳng .CNC / .ZIP / .PDF từ bố trí mới có tấm vừa thăng cấp từ Tấm chờ
    const cncPromoted = exportNestingSheetToCnc(promotedSheet, false);
    expect(cncPromoted.cncText).toContain('M03');
    const { zipUint8Array, fileNames } = await exportNestingToCncZip('20500', nestSaved);
    expect(fileNames).toHaveLength(nestSaved.sheets.length);
    const zip = await JSZip.loadAsync(zipUint8Array);
    expect(await zip.file(fileNames[fileNames.length - 1])!.async('string')).toBe(cncPromoted.cncText);
    const pdfBuf = exportNestingPdfArrayBuffer('20500', nestSaved);
    expect(new TextDecoder('latin1').decode(new Uint8Array(pdfBuf).slice(0, 8))).toContain('%PDF-');

    // (c) Rào chắn đổi khe cắt & quy cách: tăng gap lên 25 mm / đổi L → tự rơi về xếp tự động an toàn, 0 mất phôi
    const nestGapChanged = computeNestingLayout([item15, item20], {
      ...baseCfg,
      gap: 25,
      manualSheetLayouts: ovWithStaging.overrides,
    });
    expect(nestGapChanged.totalPartsPlaced).toBe(nestMulti.totalPartsPlaced);

    const item20Resized = makeBichVItem({
      id: 'st-20',
      itemNo: '2',
      L: 1050,
      W: 600,
      wing: 40,
      thickness: 2,
      quantity: 2,
    });
    const nestResized = computeNestingLayout([item15, item20Resized], {
      ...baseCfg,
      manualSheetLayouts: ovWithStaging.overrides,
    });
    expect(nestResized.totalPartsPlaced).toBe(nestMulti.totalPartsPlaced);

    // (d) Khóa bố trí tay độc lập không nhảy domino khi đổi Xoay riêng tấm khác
    const itemDomino = makeBichVItem({
      id: 'domino-20',
      itemNo: '7',
      L: 1200,
      W: 700,
      wing: 50,
      thickness: 2,
      quantity: 12,
    });
    const nestDomino = computeNestingLayout([itemDomino], baseCfg);
    expect(nestDomino.sheets.length).toBeGreaterThanOrEqual(2);
    let sDom = createNestingEditSession(nestDomino, 1);
    const p2Uid = sDom.current.sheets[1].parts[0].placement.uid;
    const mvDom = commitTranslateInSession(sDom, [p2Uid], 40, 0);
    expect(mvDom.ok).toBe(true);
    sDom = mvDom.session;
    const expectedSheet2 = sDom.current.sheets[1].parts.map((p) => ({
      uid: p.placement.uid,
      x: p.placement.x,
      y: p.placement.y,
      rot: p.placement.rotationDeg,
    }));
    const domOv = buildManualOverridesFromSession(sDom);
    expect(domOv.ok).toBe(true);
    if (!domOv.ok) return;

    const nestRotSheet1 = computeNestingLayout([itemDomino], {
      ...baseCfg,
      manualSheetLayouts: domOv.overrides,
      sheetOrientationOverrides: { [makeSheetOrientationKey(2, 1)]: '90' },
    });
    expect(nestRotSheet1.totalPartsPlaced).toBe(nestDomino.totalPartsPlaced);
    expect(nestRotSheet1.sheets[1].isManualEdited).toBe(true);
    expect(
      nestRotSheet1.sheets[1].placements.map((p) => ({
        uid: p.uid,
        x: p.x,
        y: p.y,
        rot: p.rotationDeg,
      })),
    ).toEqual(expectedSheet2);
  });

  it('[EDIT-1B] Bóng mờ CAMduct kéo thả: kéo vượt qua vật cản sang khoảng trống hợp lệ cho viền xanh & chốt 100% không bật mất (đồng bộ EDITOR_BOUND_EPS), kéo đè phôi hoặc vượt khổ cho viền đỏ & trả vị trí gốc, tự hít mép tấm và khe cắt (giữ Alt tắt hít)', () => {
    expect(EDITOR_BOUND_EPS).toBeCloseTo(5e-4, 6);
    const item = makeBichVItem({
      id: 'camduct-drag',
      itemNo: '15',
      L: 800,
      W: 500,
      wing: 40,
      thickness: 2,
      quantity: 1,
    });

    // (a) Cắt thường gap = 3 mm: đặt 2 phôi cách nhau, kéo phôi dưới xuyên qua vật cản lên trên cùng
    const nestGap = computeNestingLayout([item], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
    });
    const s0 = createNestingEditSession(nestGap, 0);
    const sh0 = s0.current.sheets[0];
    const sorted = [...sh0.parts].sort((a, b) => a.placement.y - b.placement.y);
    const bottomUid = sorted[0].placement.uid;
    const secondPart = sorted[1];

    // Kéo đè trực tiếp lên phôi thứ 2 -> viền đỏ (valid=false, collidingPartUids có phôi bị đè) -> commit từ chối, không đổi gốc
    const overlapEval = evaluateCamductTranslation(
      sh0,
      [bottomUid],
      0,
      secondPart.bbox.minY - sorted[0].bbox.minY + 15,
      s0.config,
    );
    expect(overlapEval.valid).toBe(false);
    expect(overlapEval.collidingPartUids.length).toBeGreaterThan(0);
    expect(overlapEval.outOfBounds).toBe(false);

    // Kéo vượt quá mép trái tấm -> viền đỏ (outOfBounds=true)
    const oobEval = evaluateCamductTranslation(sh0, [bottomUid], -200, 0, s0.config);
    expect(oobEval.valid).toBe(false);
    expect(oobEval.outOfBounds).toBe(true);

    // Kéo xuyên qua các phôi phía trên tới khoảng trống cao (dy = +550 mm) -> viền xanh (valid=true) & chốt thành công 100%!
    const jumpOverEval = evaluateCamductTranslation(sh0, [bottomUid], 0, 550, s0.config);
    expect(jumpOverEval.valid).toBe(true);
    const commitJump = commitCamductTranslationInSession(
      s0,
      [bottomUid],
      jumpOverEval.dx,
      jumpOverEval.dy,
    );
    expect(commitJump.ok).toBe(true);
    const movedP = commitJump.session.current.sheets[0].parts.find(
      (p) => p.placement.uid === bottomUid,
    )!;
    expect(movedP.placement.y).toBeCloseTo(sorted[0].placement.y + jumpOverEval.dy, 3);

    // Kéo lại gần mép trên phôi cao nhất trong vùng hít (cách đúng khe 3 mm + 4 mm) -> tự hít về đúng khe 3.000 mm & chốt 100%!
    const shAfterJump = commitJump.session.current.sheets[0];
    const topStatic = shAfterJump.parts
      .filter((p) => p.placement.uid !== bottomUid)
      .sort((a, b) => b.bbox.maxY - a.bbox.maxY)[0];
    const rawDyNearSnap = topStatic.bbox.maxY + 3 + 4 - movedP.bbox.minY;
    const snappedEval = evaluateCamductTranslation(
      shAfterJump,
      [bottomUid],
      0,
      rawDyNearSnap,
      commitJump.session.config,
    );
    expect(snappedEval.valid).toBe(true);
    expect(snappedEval.snappedEdgeY).toBe(true);
    expect(movedP.bbox.minY + snappedEval.dy - topStatic.bbox.maxY).toBeCloseTo(3, 3);
    const commitSnapped = commitCamductTranslationInSession(
      commitJump.session,
      [bottomUid],
      snappedEval.dx,
      snappedEval.dy,
    );
    expect(commitSnapped.ok).toBe(true);

    // Giữ Alt (disableSnap=true) -> không hít, giữ nguyên tọa độ tự do
    const freeEval = evaluateCamductTranslation(
      shAfterJump,
      [bottomUid],
      0,
      rawDyNearSnap,
      commitJump.session.config,
      { disableSnap: true },
    );
    expect(freeEval.valid).toBe(true);
    expect(freeEval.snappedEdgeY).toBe(false);
    expect(freeEval.dy).toBeCloseTo(rawDyNearSnap, 3);

    // (b) Cắt Trùng Đường (gap = 0 mm): kéo sát mép tấm & sát mép phôi -> hít chính xác 0.000 mm & chốt 100% không bật mất!
    const nestCo = computeNestingLayout([item], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 0,
      coEdge: true,
      rotationMode: '0',
      smartRotate: false,
    });
    const sCo = createNestingEditSession(nestCo, 0);
    const coTop = [...sCo.current.sheets[0].parts].sort((a, b) => b.bbox.maxY - a.bbox.maxY)[0];
    const coBelow = [...sCo.current.sheets[0].parts].sort((a, b) => b.bbox.maxY - a.bbox.maxY)[1];
    const sCoLifted = commitCamductTranslationInSession(sCo, [coTop.placement.uid], 0, 200);
    expect(sCoLifted.ok).toBe(true);
    const shCoLifted = sCoLifted.session.current.sheets[0];
    const curCoTop = shCoLifted.parts.find((p) => p.placement.uid === coTop.placement.uid)!;
    const snapCoEval = evaluateCamductTranslation(
      shCoLifted,
      [coTop.placement.uid],
      0,
      coBelow.bbox.maxY + 3 - curCoTop.bbox.minY,
      sCoLifted.session.config,
    );
    expect(snapCoEval.valid).toBe(true);
    expect(curCoTop.bbox.minY + snapCoEval.dy - coBelow.bbox.maxY).toBeCloseTo(0, 3);
    expect(
      commitCamductTranslationInSession(
        sCoLifted.session,
        [coTop.placement.uid],
        snapCoEval.dx,
        snapCoEval.dy,
      ).ok,
    ).toBe(true);
  });

  it('[EDIT-2B] Bóng mờ CAMduct xoay mượt chuột phải: xoay xuyên qua góc bị cản (viền đỏ) sang góc hợp lệ (viền xanh), hít 45° (±5°), giữ Alt xoay tự do & chốt 100% 0 nhảy lệch', () => {
    const item = makeBichVItem({
      id: 'camduct-rot',
      itemNo: '16',
      L: 800,
      W: 500,
      wing: 40,
      thickness: 2,
      quantity: 1,
    });
    const nest = computeNestingLayout([item], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0',
      smartRotate: false,
    });

    const s0 = createNestingEditSession(nest, 0);
    const uid = s0.current.sheets[0].parts[0].placement.uid;
    // Đưa phôi ra vùng trống thoáng ở giữa tấm (x≈1400, y≈550) để thử hít 45°, Alt tự do và 0 nhảy lệch
    const mv = commitCamductTranslationInSession(s0, [uid], 1400, 550);
    expect(mv.ok).toBe(true);
    const shMid = mv.session.current.sheets[0];
    const pivot = computeSelectionPivot(shMid, [uid])!;

    // Xoay tới 42.2° -> tự hít về đúng 45.0° (viền xanh) & chốt thành công 100% với 0 nhảy lệch giữa preview và commit
    const rotSnap45 = evaluateCamductRotation(shMid, [uid], 42.2, mv.session.config, { pivot });
    expect(rotSnap45.valid).toBe(true);
    expect(rotSnap45.snapped).toBe(true);
    expect(rotSnap45.targetAbsDeg).toBe(45);
    const commit45 = commitCamductRotationInSession(
      mv.session,
      [uid],
      rotSnap45.deltaDeg,
      pivot,
    );
    expect(commit45.ok).toBe(true);
    const partAfter45 = commit45.session.current.sheets[0].parts.find(
      (p) => p.placement.uid === uid,
    )!;
    expect(partAfter45.placement.rotationDeg).toBeCloseTo(45, 2);

    // Giữ Alt (disableSnap=true) tại 42.2° -> không hít, giữ nguyên góc lẻ 42.2°
    const rotFreeAlt = evaluateCamductRotation(shMid, [uid], 42.2, mv.session.config, {
      pivot,
      disableSnap: true,
    });
    expect(rotFreeAlt.valid).toBe(true);
    expect(rotFreeAlt.snapped).toBe(false);
    expect(rotFreeAlt.targetAbsDeg).toBeCloseTo(42.2, 1);

    // Xoay sát mép dưới (y = 100 mm): góc 90° vượt mép dưới -> viền đỏ (outOfBounds=true), còn xoay tiếp sang 180° lại hợp lệ (viền xanh)!
    const orig0 = s0.current.sheets[0].parts[0];
    const mvLow = commitCamductTranslationInSession(s0, [uid], 1400, 100 - orig0.placement.y);
    expect(mvLow.ok).toBe(true);
    const shLow = mvLow.session.current.sheets[0];
    const pivotLow = computeSelectionPivot(shLow, [uid])!;

    const rot90Blocked = evaluateCamductRotation(shLow, [uid], 90, mvLow.session.config, {
      pivot: pivotLow,
    });
    expect(rot90Blocked.valid).toBe(false);
    expect(rot90Blocked.outOfBounds).toBe(true);

    const rot180PassThrough = evaluateCamductRotation(shLow, [uid], 180, mvLow.session.config, {
      pivot: pivotLow,
    });
    expect(rot180PassThrough.valid).toBe(true);
    const commit180 = commitCamductRotationInSession(
      mvLow.session,
      [uid],
      rot180PassThrough.deltaDeg,
      pivotLow,
    );
    expect(commit180.ok).toBe(true);
    expect(
      commit180.session.current.sheets[0].parts.find((p) => p.placement.uid === uid)!.placement
        .rotationDeg,
    ).toBeCloseTo(180, 1);
  });

  it('[ARCH-UI] Kiểm định kiến trúc 1 chiều src/core/*, dọn gọn Chỉnh sửa 2D 1 tầng <= 44 px, ẩn Thanh 1 & cột phải, bóng mờ CAMduct xanh/đỏ, Menu chuột phải sạch tiếng Việt xưởng', () => {
    const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    const editorSrc = readSrc('src/core/nestingEditor.ts');
    const viewportSrc = readSrc('src/core/components/NestingViewport.tsx');
    const menuSrc = readSrc('src/core/components/SmartContextMenu.tsx');
    const previewSrc = readSrc('src/core/components/DxfPreviewModal.tsx');

    // nestingEditor.ts thuần TS: 0 phụ thuộc React/DOM, không import flanges/batch, bỏ sạch Khay tạm
    expect(editorSrc).not.toMatch(/from\s+['"]react['"]/);
    expect(editorSrc).not.toMatch(/\b(window|document|HTMLElement|SVGElement)\b/);
    expect(editorSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);
    expect(editorSrc).not.toMatch(/Khay tạm|moveSelectionToTray|EditorTrayItem/);
    expect(editorSrc).toContain('evaluateCamductTranslation');
    expect(editorSrc).toContain('evaluateCamductRotation');

    // NestingViewport.tsx: bỏ sạch Khay tạm, thanh Chỉnh sửa 2D đúng 1 tầng <= 44 px, tự ẩn Thanh 1 & cột phải
    expect(viewportSrc).not.toContain('Khay tạm');
    expect(viewportSrc).toContain('Chỉnh sửa 2D');
    expect(viewportSrc).toContain('Lưu chỉnh sửa');
    expect(viewportSrc).toContain('Khôi phục gốc');
    expect(viewportSrc).toContain('Tấm chờ');
    expect(viewportSrc).toContain('Đẩy sang tấm chờ');
    expect(viewportSrc).toContain('max-h-[44px]');
    expect(viewportSrc).toContain('Đẩy trái 1 mm');
    expect(viewportSrc).toContain('Đẩy lên 1 mm');
    expect(viewportSrc).toContain('Đẩy xuống 1 mm');
    expect(viewportSrc).toContain('Đẩy phải 1 mm');
    expect(viewportSrc).toContain('ghostOriginGroupRef');
    expect(viewportSrc).toContain('evaluateCamductTranslation');
    expect(viewportSrc).toContain('evaluateCamductRotation');
    expect(viewportSrc).toContain('cancelAndResetTransientPreview');
    expect(viewportSrc).toContain('#22c55e');
    expect(viewportSrc).toContain('#ef4444');
    // translate(microDx, -microDy) đặt NGOÀI rotate(-deltaDeg pivotSvg.x pivotSvg.y) để 0 giật khi thả chuột
    expect(viewportSrc).toContain(
      'const rotPart = `rotate(${-evalRes.deltaDeg} ${st.pivotSvg.x} ${st.pivotSvg.y})`;',
    );
    expect(viewportSrc).toContain(
      '`translate(${evalRes.microDx}, ${-evalRes.microDy}) ${rotPart}`',
    );
    expect(viewportSrc).toContain('#0B0E14');
    expect(viewportSrc).toContain('Giữ chuột phải xoay hít 45° (giữ phím Alt tự do)');
    expect(viewportSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
    expect(viewportSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);

    // Kiểm tra sạch tuyệt đối không có dấu `/` hay `_` trong nhãn tiếng Việt thanh Chỉnh sửa 2D + thanh nổi chọn phôi
    const editBarStart = viewportSrc.indexOf('max-h-[44px]');
    const editBarEnd = viewportSrc.indexOf('!activeSheet ?', editBarStart);
    expect(editBarStart).toBeGreaterThan(-1);
    expect(editBarEnd).toBeGreaterThan(editBarStart);
    const editBarSrc = viewportSrc.slice(editBarStart, editBarEnd);
    const visibleSpans = Array.from(editBarSrc.matchAll(/<span[^>]*>([^<{}]+)<\/span>/g)).map((m) =>
      m[1].trim(),
    );
    expect(visibleSpans.length).toBeGreaterThan(5);
    for (const lbl of visibleSpans) {
      expect(lbl, `Nhãn "${lbl}" trong Chỉnh sửa 2D không được chứa "/" hoặc "_"`).not.toMatch(/[/_]/);
    }

    // SmartContextMenu.tsx (NestingSheetContextMenu): mọi Hook đặt trước early return, nhãn 0 "/" hoặc "_"
    const menuCompStart = menuSrc.indexOf('export const NestingSheetContextMenu');
    expect(menuCompStart).toBeGreaterThan(-1);
    const menuCompSrc = menuSrc.slice(menuCompStart);
    const idxMenuHook = menuCompSrc.indexOf('useEffect(');
    const idxMenuEarlyReturn = menuCompSrc.indexOf('if (!menu || !containerRef.current) return null;');
    expect(idxMenuHook).toBeGreaterThan(-1);
    expect(idxMenuEarlyReturn).toBeGreaterThan(idxMenuHook);
    const menuSpans = Array.from(menuCompSrc.matchAll(/<span[^>]*>([^<{}]+)<\/span>/g)).map((m) =>
      m[1].trim(),
    );
    expect(menuSpans.length).toBeGreaterThan(5);
    for (const lbl of menuSpans) {
      expect(lbl, `Nhãn "${lbl}" trong NestingSheetContextMenu không được chứa "/" hoặc "_"`).not.toMatch(/[/_]/);
    }

    // DxfPreviewModal.tsx giữ nguyên hiển thị chấm & đếm Gap giữ phôi, đặt Hook trước early return
    expect(previewSrc).toContain('Gap giữ phôi');
    expect(previewSrc).toContain('Điểm Gap giữ phôi');
    expect(previewSrc).toContain('thanh có Gap giữ phôi 0.8 mm');
    const idxHookGap = previewSrc.indexOf('useState(true);');
    const idxEarlyReturn = previewSrc.indexOf('if (!open) return null;');
    expect(idxHookGap).toBeGreaterThan(-1);
    expect(idxEarlyReturn).toBeGreaterThan(idxHookGap);
    expect(previewSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
  });

  it('[GAP-UI] Một nguồn chân lý computeSheetGapSummary khớp 100% exportNestingSheetToCnc, chấm đỏ #ef4444 gọn trên bản vẽ, badge Gap cột trái & nút động Ẩn/Hiện Gap giữ phôi trong Menu chuột phải', () => {
    const itemV40 = makeBichVItem({
      id: 'gap-ui-v40',
      itemNo: '1',
      L: 800,
      W: 500,
      wing: 40,
      thickness: 2,
      quantity: 2,
    });
    const nest = computeNestingLayout([itemV40], {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 2,
      coEdge: false,
      rotationMode: '90',
      smartRotate: false,
    });
    expect(nest.sheets.length).toBeGreaterThanOrEqual(1);
    const sh = nest.sheets[0];
    const summary = computeSheetGapSummary(sh);
    const cnc = exportNestingSheetToCnc(sh, false);

    expect(summary.gapPartCount).toBe(cnc.gapPartCount);
    expect(summary.gapPartCount).toBeGreaterThan(0);
    expect(summary.gapMarkers).toEqual(cnc.gapMarkers);

    const viewportSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    const menuSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/SmartContextMenu.tsx'),
      'utf8',
    );
    expect(viewportSrc).toContain('computeSheetGapSummary');
    expect(viewportSrc).toContain("from '../cncExporter'");
    expect(viewportSrc).toContain('fill="#ef4444"');
    expect(viewportSrc).toContain('Gap giữ phôi:');
    expect(viewportSrc).toContain('showGapMarkers');
    expect(viewportSrc).toContain('bg-rose-500/25');
    expect(menuSrc).toContain('Ẩn Gap giữ phôi');
    expect(menuSrc).toContain('Hiện Gap giữ phôi');
    expect(viewportSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
    expect(viewportSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);
  });
});
