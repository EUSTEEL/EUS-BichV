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
  NARROW_BAR_GAP_MAX_WIDTH_MM,
  NARROW_BAR_GAP_WIDTH_MM,
} from '../src/core/cncExporter';
import {
  buildManualOverridesFromSession,
  canSaveEditSession,
  commitRotateInSession,
  commitTranslateInSession,
  createNestingEditSession,
  moveSelectionToTray,
  placeTrayPartOnSheet,
  redoEditSession,
  resolveHardCollisionTranslate,
  restoreOriginalEditSession,
  setEditorActiveSheetIdx,
  setEditorSelection,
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
}): NestingInputItem {
  const p = createDefaultBichVParams();
  p.L = opts.L;
  p.W = opts.W;
  p.wingA = opts.wing;
  p.wingB = opts.wing;
  p.thickness = opts.thickness;
  p.holes.enabled = true;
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

describe('TDD Đợt mới — Tự động Gap giữ phôi 0.8 mm (.CNC) & Chỉnh sửa 2D + Khay tạm liên tấm', () => {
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

    // Đúng 8 biên ngoài có Gap: mỗi thanh đúng 1 contour hở (không thêm điểm đục mồi thứ 2), khoảng hở start↔end đúng 0.8 mm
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
      // Điểm Gap nằm giữa cạnh dài (xa 2 đầu thanh)
      const ys = c.segments.flatMap((s) => [s.from.y, s.to.y]);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const midY = (minY + maxY) / 2;
      expect(Math.abs(c.gapMarker!.y - midY)).toBeLessThan(50);
    }

    // Tổng số điểm đục mồi cho các thanh: đúng bằng tổng số lỗ + đúng 1 điểm đục cho mỗi biên ngoài (không nhân đôi)
    const totalHoles = sheet.placements.reduce((s, pl) => s + pl.holes.length, 0);
    const holeContours = exported.contours.filter((c) => c.stage === 'hole');
    expect(holeContours).toHaveLength(totalHoles);
    const standaloneContours = exported.contours.filter((c) => c.stage === 'part-standalone');
    expect(standaloneContours).toHaveLength(8);

    // Kiểm tra 100% điểm đục mồi nằm trong [0..sheetWidth]
    const pierces = parsePiercePoints(exported.cncText);
    expect(pierces).toHaveLength(exported.stats.pierceCount);
    for (const pt of pierces) {
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(sheet.sheetWidth);
    }

    // Kiểm tra dữ liệu xem trước .CNC đồng bộ gapMarkers & gapPartCount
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

    // Thanh nằm ngang (0°): 0 Gap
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

    // V50×50 (khổ 100 mm > 80 mm) xoay đứng 90°: 0 Gap
    const itemV50 = makeBichVItem({
      id: 'no-gap-v50-v',
      itemNo: '3',
      L: 800,
      W: 600,
      wing: 50, // 50+50 = 100 mm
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
      quantity: 2, // 8 thanh 80 mm đứng
    });
    const itemV50Coil = makeBichVItem({
      id: 'co-v50-15',
      itemNo: '2',
      L: 900,
      W: 700,
      wing: 50,
      thickness: 1.5,
      quantity: 1, // 4 thanh 100 mm đứng sát kế bên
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

    // Đường cắt đứt cuối tấm cuộn 6m vẫn khóa Y: 0.0 → 1202.0
    const lastContour = cnc.contours[cnc.contours.length - 1];
    expect(lastContour.isCoilCutoff).toBe(true);
    expect(lastContour.startPoint.y).toBe(0);
    expect(lastContour.endPoint.y).toBe(1202);

    // Kiểm định toán học toàn bộ file .CNC: KHÔNG BẤT KỲ đoạn G01 nào của contour nào cắt đè qua khoảng 0.8 mm của bất kỳ điểm Gap nào!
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

    // Kiểm định rào chắn G-code sạch: 100% điểm đục mồi nằm trong [0..sheetWidth] và không sinh contour cắt thừa < 0.2 mm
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

    // Kiểm chứng bổ sung: lô THUẦN V40×40 (80 mm) trên Tôn cuộn 1.5 mm bật Cắt Trùng Đường (thanh ngoài cùng chạm đúng mainCutX)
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
    // Mọi thanh hẹp (kể cả thanh ngoài cùng chạm mainCutX) tuyệt đối KHÔNG đặt Gap lên đường cắt đứt cuộn
    for (const gm of pureCnc.gapMarkers) {
      expect(gm.x).toBeLessThan(cutoffX - 0.5);
    }
    // Khóa duy nhất 1 contour isCoilCutoff trên tấm cuộn (không rớt mảnh main-y xén cụt)
    expect(pureCnc.contours.filter((c) => c.isCoilCutoff)).toHaveLength(1);
  });

  it('[EDIT-1] Lõi nestingEditor.ts: chọn nhiều phôi, kéo va chạm cứng theo config.gap & coEdge, kẹp khổ tôn và tự cập nhật X_end & tôn thừa', () => {
    const item = makeBichVItem({
      id: 'edit-1',
      itemNo: '10',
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
      remnantCutEnabled: true,
    });

    const session0 = createNestingEditSession(nesting, 0);
    const sh0 = session0.current.sheets[0];
    expect(sh0.parts.length).toBe(4);

    // Kéo 1 phôi sang phải 400 mm (vùng trống) → X_end tăng đúng theo phôi mới và tôn thừa tự cập nhật
    const targetUid = sh0.parts[0].placement.uid;
    const oldX = sh0.parts[0].placement.x;
    const oldXEnd = sh0.effectiveCutLengthMm;
    const movedRight = commitTranslateInSession(session0, [targetUid], 400, 0);
    expect(movedRight.ok).toBe(true);
    const movedPart = movedRight.session.current.sheets[0].parts.find(
      (p) => p.placement.uid === targetUid,
    )!;
    expect(movedPart.placement.x).toBeCloseTo(oldX + 400, 1);
    expect(movedRight.session.current.sheets[0].effectiveCutLengthMm).toBeGreaterThan(oldXEnd);

    // Kéo cực quá mép phải (+5000 mm) và cực quá mép dưới (-5000 mm) → kẹp cứng trong [0..3200] × [0..1250]
    const clampedRes = resolveHardCollisionTranslate(
      movedRight.session.current.sheets[0],
      [targetUid],
      5000,
      -5000,
      movedRight.session.config,
    );
    const clampedPartX = movedPart.placement.x + clampedRes.dx;
    const clampedPartY = movedPart.placement.y + clampedRes.dy;
    expect(clampedPartX + movedPart.placement.placedWidth).toBeLessThanOrEqual(3200 + 0.01);
    expect(clampedPartY).toBeGreaterThanOrEqual(-0.01);

    // Kéo phôi lao thẳng vào 1 phôi tĩnh khác → va chạm cứng dừng đúng khe >= 3 mm, 0 đè phôi
    const staticPart = movedRight.session.current.sheets[0].parts.find(
      (p) => p.placement.uid !== targetUid,
    )!;
    const pushIntoStatic = commitTranslateInSession(
      movedRight.session,
      [targetUid],
      staticPart.placement.x - movedPart.placement.x,
      staticPart.placement.y - movedPart.placement.y,
    );
    const checkSheet = pushIntoStatic.session.current.sheets[0];
    expect(
      validatePartsNoCollisionOnSheet(
        checkSheet.sheetLength,
        checkSheet.sheetWidth,
        checkSheet.parts.map((p) => p.placement),
        checkSheet.thickness,
        checkSheet.parts.length > 0 ? movedRight.session.config : DEFAULT_NESTING_CONFIG,
      ),
    ).toBe(true);

    // Chọn 2 phôi đồng thời:
    // (a) 2 phôi dưới cùng cố dịch +50 mm lên đụng phôi thứ 3 → va chạm cứng chặn lại, 0 chồng đè
    const sortedByY = [...sh0.parts].sort((a, b) => a.placement.y - b.placement.y);
    const bottomTwoUids = [sortedByY[0].placement.uid, sortedByY[1].placement.uid];
    const blockedGroup = commitTranslateInSession(session0, bottomTwoUids, 0, 50);
    expect(blockedGroup.ok).toBe(false);

    // (b) 2 phôi trên cùng dịch lên vùng trống +250 mm → thành công và giữ nguyên vị trí tương đối giữa 2 phôi
    const topTwoUids = [
      sortedByY[sortedByY.length - 2].placement.uid,
      sortedByY[sortedByY.length - 1].placement.uid,
    ];
    const topA0 = sortedByY[sortedByY.length - 2].placement;
    const topB0 = sortedByY[sortedByY.length - 1].placement;
    const relBeforeDx = topB0.x - topA0.x;
    const relBeforeDy = topB0.y - topA0.y;
    const movedTwo = commitTranslateInSession(session0, topTwoUids, 0, 250);
    expect(movedTwo.ok).toBe(true);
    const pA = movedTwo.session.current.sheets[0].parts.find((p) => p.placement.uid === topTwoUids[0])!;
    const pB = movedTwo.session.current.sheets[0].parts.find((p) => p.placement.uid === topTwoUids[1])!;
    expect(pB.placement.x - pA.placement.x).toBeCloseTo(relBeforeDx, 2);
    expect(pB.placement.y - pA.placement.y).toBeCloseTo(relBeforeDy, 2);
    expect(pA.placement.y).toBeCloseTo(topA0.y + 250, 1);
  });

  it('[EDIT-2] Xoay 90° / 180° / góc tự do (30°) quanh tâm nhóm & lịch sử Hoàn tác / Làm lại / Khôi phục gốc', () => {
    const item = makeBichVItem({
      id: 'edit-rot',
      itemNo: '11',
      L: 700,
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
    const uid = s0.current.sheets[0].parts[0].placement.uid;
    const origPos = {
      x: s0.current.sheets[0].parts[0].placement.x,
      y: s0.current.sheets[0].parts[0].placement.y,
      rot: s0.current.sheets[0].parts[0].placement.rotationDeg,
    };

    // Đưa ra giữa tấm rộng rãi rồi xoay 90° → 180° → tự do 30° → về -30°
    const s1Res = commitTranslateInSession(s0, [uid], 900, 450);
    expect(s1Res.ok).toBe(true);
    const s2Res = commitRotateInSession(s1Res.session, [uid], 90);
    expect(s2Res.ok).toBe(true);
    const pAfter90 = s2Res.session.current.sheets[0].parts.find((p) => p.placement.uid === uid)!;
    expect(pAfter90.placement.rotationDeg).toBeCloseTo((origPos.rot + 90) % 360, 1);
    expect(pAfter90.placement.placedHeight).toBeGreaterThan(pAfter90.placement.placedWidth);

    const s3Res = commitRotateInSession(s2Res.session, [uid], 180);
    expect(s3Res.ok).toBe(true);
    const pAfter180 = s3Res.session.current.sheets[0].parts.find((p) => p.placement.uid === uid)!;
    expect(pAfter180.placement.rotationDeg).toBeCloseTo((origPos.rot + 270) % 360, 1);

    // Xoay tự do 30° → coEdgeEligible tạm tắt; xoay trả -30° → coEdgeEligible khôi phục lại true
    const s4Res = commitRotateInSession(s3Res.session, [uid], 30);
    expect(s4Res.ok).toBe(true);
    const pAfterFree = s4Res.session.current.sheets[0].parts.find((p) => p.placement.uid === uid)!;
    expect(pAfterFree.placement.coEdgeEligible).toBe(false);

    const s5Res = commitRotateInSession(s4Res.session, [uid], -30);
    expect(s5Res.ok).toBe(true);
    const pBackOrtho = s5Res.session.current.sheets[0].parts.find((p) => p.placement.uid === uid)!;
    expect(pBackOrtho.placement.coEdgeEligible).toBe(true);

    // Hoàn tác → Làm lại → Khôi phục gốc
    const sUndo = undoEditSession(s5Res.session);
    expect(sUndo.current.sheets[0].parts.find((p) => p.placement.uid === uid)!.placement.coEdgeEligible).toBe(false);
    const sRedo = redoEditSession(sUndo);
    expect(sRedo.current.sheets[0].parts.find((p) => p.placement.uid === uid)!.placement.coEdgeEligible).toBe(true);

    const sRestored = restoreOriginalEditSession(sRedo);
    const pOrig = sRestored.current.sheets[0].parts.find((p) => p.placement.uid === uid)!;
    expect(pOrig.placement.x).toBeCloseTo(origPos.x, 2);
    expect(pOrig.placement.y).toBeCloseTo(origPos.y, 2);
    expect(pOrig.placement.rotationDeg).toBeCloseTo(origPos.rot, 2);
  });

  it('[EDIT-3] Khay tạm liên tấm: gỡ phôi tấm cuối tự xóa tấm rỗng, KHÓA không xóa tấm cuối cùng của 1 độ dày, chặn thả sai độ dày, chặn lưu khi khay còn phôi & khóa độc lập không nhảy domino', () => {
    // Tạo đơn hỗn hợp: t=1.5 mm (1 tấm duy nhất) + t=2.0 mm (2 tấm, trong đó tấm cuối ít phôi để dồn sang tấm trước!)
    const item15 = makeBichVItem({
      id: 'tray-15',
      itemNo: '1',
      L: 800,
      W: 500,
      wing: 40,
      thickness: 1.5,
      quantity: 1, // 4 thanh -> 1 tấm t=1.5 mm
    });
    const item20Big = makeBichVItem({
      id: 'tray-20-big',
      itemNo: '2',
      L: 1500,
      W: 900,
      wing: 50, // 100 mm
      thickness: 2,
      quantity: 9, // 36 thanh trên khổ 1250×3200 -> 2 tấm t=2 mm, tấm 2 có ít thanh
    });

    const baseConfig = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0' as const,
      smartRotate: false,
      remnantCutEnabled: true,
    };

    const nesting = computeNestingLayout([item15, item20Big], baseConfig);
    const sheets15 = nesting.sheets.filter((s) => Math.abs(s.thickness - 1.5) < 1e-4);
    const sheets20 = nesting.sheets.filter((s) => Math.abs(s.thickness - 2) < 1e-4);
    expect(sheets15).toHaveLength(1);
    expect(sheets20.length).toBeGreaterThanOrEqual(2);

    // (a) RÀO CHẮN ĐỘ DÀY: Tấm 1.5 mm là tấm duy nhất của nhóm t=1.5 mm → gỡ hết phôi ra Khay tạm TUYỆT ĐỐI KHÔNG XÓA tấm đó!
    let sOnly15 = createNestingEditSession(nesting, 0);
    const all15Uids = sOnly15.current.sheets[0].parts.map((p) => p.placement.uid);
    sOnly15 = setEditorSelection(sOnly15, all15Uids);
    const move15Res = moveSelectionToTray(sOnly15);
    expect(move15Res.ok).toBe(true);
    const remaining15Sheets = move15Res.session.current.sheets.filter(
      (s) => Math.abs(s.thickness - 1.5) < 1e-4,
    );
    expect(remaining15Sheets).toHaveLength(1);
    expect(remaining15Sheets[0].parts).toHaveLength(0);
    expect(move15Res.session.current.tray).toHaveLength(all15Uids.length);
    // Khi còn phôi trong Khay tạm → chặn Lưu chỉnh sửa
    expect(canSaveEditSession(move15Res.session).ok).toBe(false);
    // Chặn thả phôi dày 1.5 mm sang tấm dày 2.0 mm
    const idxFirst20 = move15Res.session.current.sheets.findIndex(
      (s) => Math.abs(s.thickness - 2) < 1e-4,
    );
    const wrongThkDrop = placeTrayPartOnSheet(
      setEditorActiveSheetIdx(move15Res.session, idxFirst20),
      all15Uids[0],
    );
    expect(wrongThkDrop.ok).toBe(false);
    // Vẫn thả ngược lại được vào tấm 1.5 mm trống
    const backDrop = placeTrayPartOnSheet(
      setEditorActiveSheetIdx(move15Res.session, 0),
      all15Uids[0],
    );
    expect(backDrop.ok).toBe(true);

    // (b) Gỡ toàn bộ phôi từ tấm cuối của nhóm t=2 mm (có >= 2 tấm) sang chỗ trống trên tấm trước → tự xóa tấm rỗng!
    // V50×50 (100 mm) kích thước 1060×1060 (L_CAD = 1165 mm, W_in = 1065 mm) trên khổ 1250×3200 (0°, gap = 3):
    // 3×1065 + 6 = 3201 > 3200 nên ở 0° tối đa đúng 2 thanh/hàng × 12 hàng = 24 thanh trên tấm #1 (dư trống >= 867×1250 mm bên phải),
    // 4 thanh còn lại tràn sang tấm #2; khi gỡ ra Khay tạm & xoay 90° chỉ chiếm 409×1165 mm lọt gọn vào vùng trống tấm #1!
    const item20Xfer = makeBichVItem({
      id: 'xfer-20-v50',
      itemNo: '5',
      L: 1060,
      W: 1060,
      wing: 50, // 100 mm
      thickness: 2,
      quantity: 7, // 28 thanh -> 24 trên tấm #1 + 4 trên tấm #2
    });
    const xferItems = [item20Xfer];
    const xferConfig = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0' as const,
      smartRotate: false,
    };
    const nestXfer = computeNestingLayout(xferItems, xferConfig);
    expect(nestXfer.sheets.length).toBeGreaterThanOrEqual(2);
    const initialSheetCount = nestXfer.sheets.length;
    const lastIdx = nestXfer.sheets.length - 1;
    const lastSheetParts = nestXfer.sheets[lastIdx].placements.length;
    expect(lastSheetParts).toBeGreaterThan(0);

    // Gỡ hết phôi ở tấm cuối (tấm cuối tự xóa vì nhóm t=2 mm có >= 2 tấm!)
    let sXfer = createNestingEditSession(nestXfer, lastIdx);
    const lastUids = sXfer.current.sheets[lastIdx].parts.map((p) => p.placement.uid);
    sXfer = setEditorSelection(sXfer, lastUids);
    const removedLast = moveSelectionToTray(sXfer);
    expect(removedLast.ok).toBe(true);
    sXfer = removedLast.session;
    expect(sXfer.current.sheets).toHaveLength(initialSheetCount - 1);
    expect(sXfer.current.tray).toHaveLength(lastUids.length);
    expect(canSaveEditSession(sXfer).ok).toBe(false);

    // Thả từng phôi từ Khay tạm vào chỗ trống trên các tấm trước (tự xoay 90° lọt gọn vùng 627×830 mm)
    for (const uid of [...lastUids]) {
      let placed = false;
      for (let si = 0; si < sXfer.current.sheets.length; si++) {
        const tryRes = placeTrayPartOnSheet(setEditorActiveSheetIdx(sXfer, si), uid);
        if (tryRes.ok) {
          sXfer = tryRes.session;
          placed = true;
          break;
        }
      }
      expect(placed, `Phải tìm được chỗ trống thả phôi ${uid}`).toBe(true);
    }

    expect(sXfer.current.tray).toHaveLength(0);
    expect(canSaveEditSession(sXfer).ok).toBe(true);

    // Lưu chỉnh sửa -> chạy lại computeNestingLayout xác nhận tấm rỗng đã biến mất và đủ 100% phôi
    const builtOv = buildManualOverridesFromSession(sXfer);
    expect(builtOv.ok).toBe(true);
    if (!builtOv.ok) return;

    const savedConfig = {
      ...xferConfig,
      manualSheetLayouts: builtOv.overrides,
    };
    const nestAfterSave = computeNestingLayout(xferItems, savedConfig);
    expect(nestAfterSave.sheets).toHaveLength(initialSheetCount - 1);
    expect(nestAfterSave.totalPartsPlaced).toBe(nestXfer.totalPartsPlaced);
    expect(nestAfterSave.sheets.some((s) => s.isManualEdited)).toBe(true);

    // (c) Khóa bố trí tay độc lập KHÔNG NHẢY DOMINO: sửa riêng Tấm #2, sau đó đổi Xoay Tấm #1 → Tấm #2 giữ nguyên 100% tọa độ!
    const itemDomino = makeBichVItem({
      id: 'domino-20',
      itemNo: '7',
      L: 1200,
      W: 700,
      wing: 50,
      thickness: 2,
      quantity: 12, // 48 thanh -> 2-3 tấm trên 1250×3200
    });
    const dominoCfg = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 3,
      coEdge: false,
      rotationMode: '0' as const,
      smartRotate: false,
    };
    const nestDomino = computeNestingLayout([itemDomino], dominoCfg);
    expect(nestDomino.sheets.length).toBeGreaterThanOrEqual(2);

    let sDom = createNestingEditSession(nestDomino, 1); // Mở đúng Tấm #2
    const p2Uid = sDom.current.sheets[1].parts[0].placement.uid;
    const moveP2 = commitTranslateInSession(sDom, [p2Uid], 50, 0);
    expect(moveP2.ok).toBe(true);
    sDom = moveP2.session;
    const expectedSheet2Snapshot = sDom.current.sheets[1].parts.map((p) => ({
      uid: p.placement.uid,
      x: p.placement.x,
      y: p.placement.y,
      rot: p.placement.rotationDeg,
    }));
    const domOv = buildManualOverridesFromSession(sDom);
    expect(domOv.ok).toBe(true);
    if (!domOv.ok) return;

    // Bây giờ đổi chế độ xoay riêng Tấm #1 sang '90' → Tấm #2 vẫn phải đứng nguyên 100% tọa độ đã lưu!
    const keySheet1 = makeSheetOrientationKey(2, 1);
    const nestAfterRotateSheet1 = computeNestingLayout([itemDomino], {
      ...dominoCfg,
      manualSheetLayouts: domOv.overrides,
      sheetOrientationOverrides: { [keySheet1]: '90' },
    });
    expect(nestAfterRotateSheet1.totalPartsPlaced).toBe(nestDomino.totalPartsPlaced);
    const lockedSheet2 = nestAfterRotateSheet1.sheets[1];
    expect(lockedSheet2.isManualEdited).toBe(true);
    expect(
      lockedSheet2.placements.map((p) => ({
        uid: p.uid,
        x: p.x,
        y: p.y,
        rot: p.rotationDeg,
      })),
    ).toEqual(expectedSheet2Snapshot);
  });

  it('[EDIT-4] Rào chắn an toàn khóa tay khi đổi khe cắt / quy cách (tự rơi về xếp tự động 0 mất phôi) & xuất thẳng .CNC / .ZIP / .PDF từ bố trí sửa tay', async () => {
    const item = makeBichVItem({
      id: 'safe-export',
      itemNo: '8',
      L: 800,
      W: 600,
      wing: 40, // 80 mm
      thickness: 2,
      quantity: 1,
    });

    // 1) Lưu khóa tay ở coEdge = true, gap = 0 (các thanh áp sát 0 mm), xoay tay 1 thanh V40×40 sang đứng 90° dọc trục Y
    const cfgCo = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1250,
      sheetLength: 3200,
      gap: 0,
      coEdge: true,
      rotationMode: '0' as const,
      smartRotate: false,
    };
    const nestCo = computeNestingLayout([item], cfgCo);
    let sess = createNestingEditSession(nestCo, 0);
    const firstUid = sess.current.sheets[0].parts[0].placement.uid;
    // Kéo thanh đầu ra vùng trống bên phải và xoay đứng 90° dọc trục Y
    const mv = commitTranslateInSession(sess, [firstUid], 1200, 200);
    expect(mv.ok).toBe(true);
    const rt = commitRotateInSession(mv.session, [firstUid], 90);
    expect(rt.ok).toBe(true);
    sess = rt.session;

    const ov = buildManualOverridesFromSession(sess);
    expect(ov.ok).toBe(true);
    if (!ov.ok) return;

    const nestManual = computeNestingLayout([item], {
      ...cfgCo,
      manualSheetLayouts: ov.overrides,
    });
    expect(nestManual.sheets[0].isManualEdited).toBe(true);
    const rotatedBar = nestManual.sheets[0].placements.find((p) => p.uid === firstUid)!;
    expect(rotatedBar.placedWidth).toBeLessThanOrEqual(80.1);
    expect(rotatedBar.placedHeight).toBeGreaterThan(rotatedBar.placedWidth);

    // Xuất thẳng .CNC từ bố trí sửa tay: thanh V40×40 vừa xoay đứng tự có đúng 1 điểm Gap 0.8 mm!
    const cncManual = exportNestingSheetToCnc(nestManual.sheets[0], true);
    expect(cncManual.gapPartCount).toBe(1);
    expect(cncManual.gapMarkers).toHaveLength(1);
    expect(cncManual.cncText).toContain('M03');

    // Xuất thẳng .ZIP .CNC và .PDF từ bố trí sửa tay
    const { zipUint8Array, fileNames } = await exportNestingToCncZip('20500', nestManual);
    expect(fileNames).toEqual(['20500_#1.cnc']);
    const zip = await JSZip.loadAsync(zipUint8Array);
    const zippedCnc = await zip.file('20500_#1.cnc')!.async('string');
    expect(zippedCnc).toBe(cncManual.cncText);

    const pdfBuf = exportNestingPdfArrayBuffer('20500', nestManual);
    expect(new TextDecoder('latin1').decode(new Uint8Array(pdfBuf).slice(0, 8))).toContain('%PDF-');
    expect(pdfBuf.byteLength).toBeGreaterThan(20_000);

    // 2) RÀO CHẮN ĐỔI CẤU HÌNH KHE: đổi từ coEdge=true, gap=0 sang coEdge=false, gap=8 mm
    // Các thanh còn lại đang đặt sát 0 mm sẽ vi phạm khe 8 mm → computeNestingLayout TỰ RƠI VỀ XẾP TỰ ĐỘNG, bảo toàn 100% phôi & 0 va chạm!
    const nestTighterGap = computeNestingLayout([item], {
      ...cfgCo,
      coEdge: false,
      gap: 8,
      manualSheetLayouts: ov.overrides,
    });
    expect(nestTighterGap.totalPartsPlaced).toBe(4);
    expect(nestTighterGap.sheets[0].isManualEdited).toBeFalsy();
    for (const sh of nestTighterGap.sheets) {
      expect(
        validatePartsNoCollisionOnSheet(
          sh.sheetLength,
          sh.sheetWidth,
          sh.placements,
          sh.thickness,
          { gap: 8, coEdge: false },
        ),
      ).toBe(true);
    }

    // 3) RÀO CHẮN ĐỔI QUY CÁCH (partSignature): đổi kích thước ống L từ 800 sang 950 → tự rơi về xếp tự động, 0 mất phôi!
    const itemResized = makeBichVItem({
      id: 'safe-export',
      itemNo: '8',
      L: 950,
      W: 600,
      wing: 40,
      thickness: 2,
      quantity: 1,
    });
    const nestResized = computeNestingLayout([itemResized], {
      ...cfgCo,
      manualSheetLayouts: ov.overrides,
    });
    expect(nestResized.totalPartsPlaced).toBe(4);
    expect(nestResized.sheets[0].isManualEdited).toBeFalsy();
  });

  it('[ARCH-UI] Kiểm định kiến trúc 1 chiều src/core/*, thuần TS nestingEditor.ts, gợi ý thao tác 2D và tiếng Việt xưởng sạch', () => {
    const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
    const editorSrc = readSrc('src/core/nestingEditor.ts');
    const viewportSrc = readSrc('src/core/components/NestingViewport.tsx');
    const previewSrc = readSrc('src/core/components/DxfPreviewModal.tsx');

    // nestingEditor.ts thuần TS: 0 phụ thuộc React/DOM, không import flanges/batch
    expect(editorSrc).not.toMatch(/from\s+['"]react['"]/);
    expect(editorSrc).not.toMatch(/\b(window|document|HTMLElement|SVGElement)\b/);
    expect(editorSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);

    // NestingViewport.tsx đủ nút & gợi ý thao tác tiếng Việt sạch, không lộ từ cấm
    expect(viewportSrc).toContain('Chỉnh sửa 2D');
    expect(viewportSrc).toContain('Lưu chỉnh sửa');
    expect(viewportSrc).toContain('Gỡ ra Khay tạm');
    expect(viewportSrc).toContain('Khôi phục gốc');
    expect(viewportSrc).toContain(
      'Kéo phôi để di chuyển · Quét nền để chọn nhiều · Giữ Space hoặc chuột giữa để kéo khung nhìn',
    );
    expect(viewportSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
    expect(viewportSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);

    // DxfPreviewModal.tsx có hiển thị chấm & đếm Gap giữ phôi, đặt Hook trước if (!open) return null
    expect(previewSrc).toContain('Gap giữ phôi');
    expect(previewSrc).toContain('Điểm Gap giữ phôi');
    expect(previewSrc).toContain('thanh có Gap giữ phôi 0.8 mm');
    const idxHookGap = previewSrc.indexOf('useState(true);');
    const idxEarlyReturn = previewSrc.indexOf('if (!open) return null;');
    expect(idxHookGap).toBeGreaterThan(-1);
    expect(idxEarlyReturn).toBeGreaterThan(idxHookGap);
    expect(previewSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
  });

  it('[GAP-UI] Một nguồn chân lý computeSheetGapSummary khớp 100% exportNestingSheetToCnc & NestingViewport.tsx hiển thị chấm #fb7185, nút ẩn/hiện Thanh 2, đếm đáy và badge Gap cột trái sạch tiếng Việt', () => {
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

    // 100% khớp 1 nguồn chân lý giữa NestingViewport và file cắt .CNC
    expect(summary.gapPartCount).toBe(cnc.gapPartCount);
    expect(summary.gapPartCount).toBeGreaterThan(0);
    expect(summary.gapMarkers).toEqual(cnc.gapMarkers);

    // Kiểm chứng mã nguồn NestingViewport.tsx: tái sử dụng computeSheetGapSummary, chấm #fb7185, nút Thanh 2, trạng thái đáy & badge cột trái
    const viewportSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    expect(viewportSrc).toContain('computeSheetGapSummary');
    expect(viewportSrc).toContain("from '../cncExporter'");
    expect(viewportSrc).toContain('#fb7185');
    expect(viewportSrc).toContain('Gap giữ phôi (');
    expect(viewportSrc).toContain('Gap giữ phôi:');
    expect(viewportSrc).toContain('showGapMarkers');
    expect(viewportSrc).toContain('bg-rose-500/25');
    // Không chạm luật import 1 chiều & không lộ từ cấm
    expect(viewportSrc).not.toMatch(/SeYoung|G00|\bAPI\b|\bJSON\b/);
    expect(viewportSrc).not.toMatch(/from\s+['"]\.\.\/.*(flanges|batch)/);
  });
});

