import { describe, expect, it } from 'vitest';
import { parseExcelPaste } from '../src/batch/excelPasteParser';
import { applyBulkEditPatch } from '../src/core/batchOperations';
import {
  exportNestingSheetToCnc,
  resolveCoilCutoffYHigh,
} from '../src/core/cncExporter';
import {
  buildItemFromWizardState,
  createBlankWizardState,
  createParamsFromProductPreset,
  isVMaterialFlangeType,
  isWizardReadyToPreview,
  isWizardReadyToSave,
} from '../src/core/drawingWizard';
import { exportSingleItemToDxf } from '../src/core/dxfExporter';
import {
  buildBatchExportFilename,
  buildNestingSheetCncFilename,
  buildSingleExportFilename,
} from '../src/core/fileNaming';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import {
  buildDrawingHistoryRecord,
  parseHistoryRecordJson,
  serializeHistoryRecordJson,
} from '../src/core/historyStorage';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { exportPdfToBlob } from '../src/core/pdfExporter';
import { extractStandaloneBarsFromRectEdge } from '../src/core/rectFlangeBase';
import {
  computeChamferAngleDeg,
  getStandaloneBarDefaultHoleEdgeOffset,
} from '../src/core/standaloneBarBase';
import {
  buildBatchItemsFromTemplate,
  buildDrawingTemplateRecord,
  createEmptyQuickBatchRow,
  createWizardStateFromTemplate,
  detectTemplateWarnings,
  validateQuickBatchRow,
} from '../src/core/templateStorage';
import type {
  BatchFlangeItem,
  ComputedFlangeResult,
  StandaloneBarPunchDrawing,
  ThanhVUParams,
} from '../src/core/types';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { getFlangeModule } from '../src/flanges/registry';
import { computeThanhVU, createDefaultThanhVUParams } from '../src/flanges/thanh-v-u/calculator';

function hasErrorMessage(res: ComputedFlangeResult): boolean {
  return res.messages.some((m) => m.severity === 'error');
}

function makeBarItem(
  overrides: Partial<ThanhVUParams> = {},
  metaOverrides: Partial<BatchFlangeItem['meta']> = {},
): BatchFlangeItem {
  const params: ThanhVUParams = {
    ...createDefaultThanhVUParams(overrides.barShape ?? 'v'),
    ...overrides,
  };
  return {
    id: `bar-${Math.random().toString(36).slice(2, 7)}`,
    flangeType: 'thanh-v-u',
    meta: {
      lsx: '10999',
      itemNo: '1',
      quantity: 2,
      ...metaOverrides,
    },
    params,
  };
}

describe('Thanh V / Thanh U rời — Hình học lõi, Vát đầu, Khấu tự do & Đột lỗ', () => {
  it('[TVU-1] Thanh V dùng chiều dài phôi cắt thật L (0 bù trừ), khổ phẳng = A + B, không sinh MARK và hỗ trợ Vật Liệu V', () => {
    const p = createDefaultThanhVUParams('v');
    p.L = 1000;
    p.wingA = 40;
    p.wingB = 40;
    p.thickness = 2;

    const res = computeThanhVU(p, {
      lsx: '10501',
      itemNo: '1',
      autoIndex: 1,
      forceMark: true,
    });

    expect(hasErrorMessage(res)).toBe(false);
    expect(res.cncParts).toHaveLength(1);
    const part = res.cncParts[0];
    expect(part.width).toBe(1000);
    expect(part.height).toBe(80); // A + B không trừ chấn
    expect(part.marks ?? []).toHaveLength(0);
    expect(part.noLaserMark).toBe(true);
    expect(part.coEdgeBlocked).toBeFalsy();
    expect(res.punchDrawing.kind).toBe('bar');
    const draw = res.punchDrawing as StandaloneBarPunchDrawing;
    expect(draw.L).toBe(1000);
    expect(draw.blankHeight).toBe(80);
    expect(draw.bendGuides).toHaveLength(1);
    expect(draw.bendGuides[0].y1).toBe(40);
    expect(isVMaterialFlangeType('thanh-v-u', p)).toBe(true);
  });

  it('[TVU-2] Thanh U có khổ phẳng đúng A + B + G (2 đường chấn), không MARK và ẩn Vật Liệu V', () => {
    const p = createDefaultThanhVUParams('u');
    p.L = 1200;
    p.wingA = 40;
    p.wingB = 40;
    p.lipG = 12;
    p.thickness = 2;

    const res = computeThanhVU(p);
    expect(hasErrorMessage(res)).toBe(false);
    expect(res.cncParts).toHaveLength(1);
    const part = res.cncParts[0];
    expect(part.width).toBe(1200);
    expect(part.height).toBe(92); // 40 + 40 + 12 không trừ chấn
    expect(part.marks ?? []).toHaveLength(0);
    const draw = res.punchDrawing as StandaloneBarPunchDrawing;
    expect(draw.bendGuides).toHaveLength(2);
    // 2 đường chấn ở y = lipG + B = 52 (chấn A|B) và y = lipG = 12 (chấn B|G)
    expect(draw.bendGuides.map((g) => g.y1).sort((a, b) => a - b)).toEqual([12, 52]);
    expect(isVMaterialFlangeType('thanh-v-u', p)).toBe(false);
  });

  it('[TVU-3] Bật/tắt Khấu điểm chấn (1×2 mm), Vát đầu 45° & Tùy chỉnh dx×dy (góc °), Khấu tự do cánh A/B/G', () => {
    expect(computeChamferAngleDeg(40, 40)).toBeCloseTo(45, 1);
    expect(computeChamferAngleDeg(50, 25)).toBeCloseTo(26.6, 1);

    // Tắt khấu điểm chấn -> hình chữ nhật thuần 4 đỉnh
    const pNoNotch = createDefaultThanhVUParams('v');
    pNoNotch.L = 800;
    pNoNotch.bendNotch = { enabled: false, depth: 2, width: 1 };
    const rNoNotch = computeThanhVU(pNoNotch);
    expect(rNoNotch.cncParts[0].contours[0].vertices.length).toBe(4);

    // Bật khấu điểm chấn -> thêm đỉnh chữ V tại đường chấn 2 đầu
    const pWithNotch = createDefaultThanhVUParams('v');
    pWithNotch.L = 800;
    pWithNotch.bendNotch = { enabled: true, depth: 2, width: 1 };
    const rWithNotch = computeThanhVU(pWithNotch);
    expect(rWithNotch.cncParts[0].contours[0].vertices.length).toBeGreaterThan(4);

    // Vát đầu trái 45° trên cánh A + vát đầu phải tùy chỉnh 50×25 trên cánh A + vết khấu tự do giữa thanh & gờ G
    const pCut = createDefaultThanhVUParams('u');
    pCut.L = 1000;
    pCut.wingA = 40;
    pCut.wingB = 40;
    pCut.lipG = 15;
    pCut.endChamfers.left = {
      enabled: true,
      mode: '45deg',
      size: 35,
      lengthX: 35,
      depthY: 35,
      wings: ['A'],
    };
    pCut.endChamfers.right = {
      enabled: true,
      mode: 'custom',
      size: 30,
      lengthX: 50,
      depthY: 25,
      wings: ['A'],
    };
    pCut.freeNotches = [
      { id: 'n1', wing: 'A', anchor: 'x', x: 450, length: 60, depth: 15 },
      { id: 'n2', wing: 'G', anchor: 'left', length: 40, depth: 15 },
    ];
    pCut.holes.enabled = false;
    const rCut = computeThanhVU(pCut);
    expect(hasErrorMessage(rCut)).toBe(false);
    expect(rCut.cncParts[0].coEdgeBlocked).toBe(true);
    // Biên trên cùng (cánh A) ở Y = 95 phải có điểm vát tại x = 35, x = 950 và đáy vết khấu tại y = 95 - 15 = 80
    const verts = rCut.cncParts[0].contours[0].vertices;
    expect(verts.some((v) => Math.abs(v.x - 35) < 0.05 && Math.abs(v.y - 95) < 0.05)).toBe(true);
    expect(verts.some((v) => Math.abs(v.x - 950) < 0.05 && Math.abs(v.y - 95) < 0.05)).toBe(true);
    expect(verts.some((v) => Math.abs(v.x - 450) < 0.05 && Math.abs(v.y - 80) < 0.05)).toBe(true);
  });

  it('[TVU-4] Validate chống vết khấu vượt biên / chồng chéo và báo lỗi khi lỗ đột rơi vào vùng vát/khấu', () => {
    const pOverlap = createDefaultThanhVUParams('v');
    pOverlap.L = 600;
    pOverlap.wingA = 40;
    pOverlap.freeNotches = [
      { id: 'n1', wing: 'A', anchor: 'left', length: 120, depth: 20 },
      { id: 'n2', wing: 'A', anchor: 'x', x: 100, length: 80, depth: 20 },
    ];
    const rOverlap = computeThanhVU(pOverlap);
    // Chồng lấn vết khấu phát cảnh báo và tự hợp nhất biên an toàn chống tự cắt
    expect(
      rOverlap.messages.some((m) => m.severity === 'warning' && m.code === 'NOTCH_OVERLAP_A'),
    ).toBe(true);

    // Khấu sâu quá cánh A
    const pDeep = createDefaultThanhVUParams('v');
    pDeep.L = 600;
    pDeep.wingA = 40;
    pDeep.freeNotches = [{ id: 'n-deep', wing: 'A', anchor: 'left', length: 40, depth: 45 }];
    const rDeep = computeThanhVU(pDeep);
    expect(hasErrorMessage(rDeep)).toBe(true);

    // Lỗ đột nằm trong vùng khấu trên cánh B -> báo lỗi
    const pHoleHit = createDefaultThanhVUParams('v');
    pHoleHit.L = 600;
    pHoleHit.wingA = 40;
    pHoleHit.wingB = 40;
    pHoleHit.holes.enabled = true;
    pHoleHit.holes.cornerHolesOnly = true; // 2 lỗ ở x = 20 và x = 580
    pHoleHit.freeNotches = [{ id: 'n-hit', wing: 'B', anchor: 'left', length: 60, depth: 30 }];
    const rHoleHit = computeThanhVU(pHoleHit);
    expect(hasErrorMessage(rHoleHit)).toBe(true);
  });

  it('[TVU-5] Hỗ trợ đủ 5 chế độ chia lỗ, Theo yêu cầu tính trực tiếp trên [0..L] (không trừ 2*B), lỗ tự do và tán đinh Ø4 né khấu', () => {
    // 1. Theo yêu cầu trên [0..L] (không trừ 2*B): mặc định có 2 lỗ góc ở 20 & 980 + 5 lỗ thân [100..900]
    const pCustom = createDefaultThanhVUParams('v');
    pCustom.L = 1000;
    pCustom.wingB = 40;
    pCustom.holes.enabled = true;
    pCustom.holes.mode = 'custom';
    pCustom.holes.customStep = 200;
    pCustom.holes.edgeMin = 100;
    pCustom.holes.edgeMax = 100;
    const rCustomWithCorner = computeThanhVU(pCustom);
    expect((rCustomWithCorner.punchDrawing as StandaloneBarPunchDrawing).holeXs).toEqual([
      20, 100, 300, 500, 700, 900, 980,
    ]);

    pCustom.holes.skipCornerHoles = true;
    const rCustom = computeThanhVU(pCustom);
    const drawCustom = rCustom.punchDrawing as StandaloneBarPunchDrawing;
    // Khi bỏ 2 lỗ góc, trên [0..1000], mép 100, bước 200 => đúng 5 lỗ 100, 300, 500, 700, 900
    expect(drawCustom.holeXs).toEqual([100, 300, 500, 700, 900]);

    // 2. Chỉ 2 lỗ góc
    const pCornerOnly = createDefaultThanhVUParams('v');
    pCornerOnly.L = 1000;
    pCornerOnly.wingB = 40;
    pCornerOnly.holes.cornerHolesOnly = true;
    const rCornerOnly = computeThanhVU(pCornerOnly);
    const drawCO = rCornerOnly.punchDrawing as StandaloneBarPunchDrawing;
    expect(drawCO.holeXs).toEqual([20, 980]);

    // 3. 1 lỗ chính giữa (mặc định gồm 2 lỗ góc 20 & 980 + 1 lỗ tâm 500; bỏ lỗ góc còn đúng [500])
    const pCenterOne = createDefaultThanhVUParams('v');
    pCenterOne.L = 1000;
    pCenterOne.holes.mode = 'center-one';
    const rCenterOne = computeThanhVU(pCenterOne);
    expect((rCenterOne.punchDrawing as StandaloneBarPunchDrawing).holeXs).toEqual([20, 500, 980]);
    pCenterOne.holes.skipCornerHoles = true;
    expect((computeThanhVU(pCenterOne).punchDrawing as StandaloneBarPunchDrawing).holeXs).toEqual([
      500,
    ]);

    // 4. Từ tâm ra biên (L = 1000, P = 200, Min = 50, Max = 150 -> 20, 100, 300, 500, 700, 900, 980)
    const pCenterOut = createDefaultThanhVUParams('v');
    pCenterOut.L = 1000;
    pCenterOut.holes.mode = 'center-out';
    pCenterOut.holes.customStep = 200;
    pCenterOut.holes.edgeMin = 50;
    pCenterOut.holes.edgeMax = 150;
    const rCenterOut = computeThanhVU(pCenterOut);
    const xsCO = (rCenterOut.punchDrawing as StandaloneBarPunchDrawing).holeXs;
    expect(xsCO).toEqual([20, 100, 300, 500, 700, 900, 980]);
    expect(xsCO[0] + xsCO[xsCO.length - 1]).toBeCloseTo(1000, 2);

    // 5. Sửa lỗ tự do (customEdgeHoles.top) + Vị trí tim lỗ
    const pFree = createDefaultThanhVUParams('v');
    pFree.L = 800;
    pFree.wingA = 40;
    pFree.wingB = 40;
    pFree.holeEdgeOffset = 15;
    pFree.holes.customEdgeHoles = {
      top: {
        mode: 'free',
        freeHoles: [
          {
            id: 'h1',
            pos: 80,
            role: 'corner',
            edgeOffsetY: null,
            spec: { shape: 'round', diameter: 10, ovalWidth: 10, ovalLength: 14 },
          },
          {
            id: 'h2',
            pos: 400,
            role: 'body',
            edgeOffsetY: null,
            spec: { shape: 'oval', diameter: 10, ovalWidth: 10, ovalLength: 14 },
          },
          {
            id: 'h3',
            pos: 720,
            role: 'corner',
            edgeOffsetY: null,
            spec: { shape: 'round', diameter: 10, ovalWidth: 10, ovalLength: 14 },
          },
        ],
      },
    };
    const rFree = computeThanhVU(pFree);
    expect(hasErrorMessage(rFree)).toBe(false);
    const drawFree = rFree.punchDrawing as StandaloneBarPunchDrawing;
    expect(drawFree.holeXs).toEqual([80, 400, 720]);
    expect(drawFree.holeEdgeOffset).toBe(15);
    expect(getStandaloneBarDefaultHoleEdgeOffset(40)).toBe(20);

    // 6. Tán đinh Ø4 né vát đầu cánh A
    const pRivet = createDefaultThanhVUParams('v');
    pRivet.L = 600;
    pRivet.wingA = 40;
    pRivet.rivet = { mode: 'rivet', diameter: 4, maxStep: 100 };
    pRivet.endChamfers.left = {
      enabled: true,
      mode: '45deg',
      size: 40,
      lengthX: 40,
      depthY: 40,
      wings: ['A'],
    };
    const rRivet = computeThanhVU(pRivet);
    expect(hasErrorMessage(rRivet)).toBe(false);
    const drawRivet = rRivet.punchDrawing as StandaloneBarPunchDrawing;
    expect(drawRivet.rivetXs.length).toBeGreaterThan(0);
    // Mọi lỗ đinh tán phải né vùng vát đầu trái (x > 40)
    expect(drawRivet.rivetXs.every((rx) => rx > 40)).toBe(true);
    expect(rRivet.cncParts[0].holes.filter((h) => h.kind === 'hole-rivet').length).toBe(
      drawRivet.rivetXs.length,
    );
  });
});

describe('Tách cạnh Bích V / Bích U -> Thanh V / Thanh U rời (Chuột phải 2D & Phôi 2D)', () => {
  it('[EXTRACT-1] Bích V quay ngoài tách cạnh phủ (vát 45°) & cạnh lọt lòng, bảo toàn lỗ sửa riêng', () => {
    const p = createDefaultBichVParams();
    p.L = 1000;
    p.W = 600;
    p.wingA = 40;
    p.wingB = 40;
    p.thickness = 2;
    p.orientation = 'outward';
    p.ductType = 'normal';
    p.holes.customEdgeHoles = {
      top: {
        mode: 'free',
        freeHoles: [
          { id: 't1', pos: 20, role: 'corner', edgeOffsetY: null, spec: p.holes.cornerHole },
          { id: 't2', pos: 250, role: 'body', edgeOffsetY: null, spec: p.holes.bodyHole },
          { id: 't3', pos: 800, role: 'body', edgeOffsetY: null, spec: p.holes.bodyHole },
          { id: 't4', pos: 1065, role: 'corner', edgeOffsetY: null, spec: p.holes.cornerHole },
        ],
      },
    };
    const computedV = computeBichV(p);
    const meta = { lsx: '10888', itemNo: '5', quantity: 3, vMaterial: 'hot-dip' as const };

    // 1. Cạnh trên (cạnh phủ dài L_CAD = 1000 + 5 + 80 = 1085)
    const topBars = extractStandaloneBarsFromRectEdge({
      flangeType: 'bich-v-vuong',
      params: p,
      meta,
      edge: 'top',
    });
    expect(topBars).toHaveLength(1);
    expect(topBars[0].params.barShape).toBe('v');
    expect(topBars[0].params.L).toBe(1085);
    expect(topBars[0].params.endChamfers.left.enabled).toBe(true);
    expect(topBars[0].params.endChamfers.right.enabled).toBe(true);
    expect(topBars[0].meta.quantity).toBe(3);
    expect(topBars[0].meta.vMaterial).toBe('hot-dip');

    const extractedTopComputed = computeThanhVU(topBars[0].params);
    expect(hasErrorMessage(extractedTopComputed)).toBe(false);
    const origTopPart = computedV.cncParts.find((pt) => pt.sourceEdge === 'top');
    expect(origTopPart).toBeDefined();
    const origBoltCount = origTopPart!.holes.filter(
      (h) => h.kind === 'hole-corner' || h.kind === 'hole-body',
    ).length;
    const extBoltCount = extractedTopComputed.cncParts[0].holes.filter(
      (h) => h.kind === 'hole-corner' || h.kind === 'hole-body',
    ).length;
    expect(extBoltCount).toBe(origBoltCount);

    // 2. Cạnh trái (cạnh lọt lòng)
    const leftBars = extractStandaloneBarsFromRectEdge({
      flangeType: 'bich-v-vuong',
      params: p,
      meta,
      edge: 'left',
    });
    expect(leftBars).toHaveLength(1);
    const origLeftPart = computedV.cncParts.find((pt) => pt.sourceEdge === 'left');
    expect(origLeftPart).toBeDefined();
    expect(leftBars[0].params.L).toBeCloseTo(origLeftPart!.width, 2);
    expect(hasErrorMessage(computeThanhVU(leftBars[0].params))).toBe(false);
  });

  it('[EXTRACT-2] Bích U (Hở góc & Kín góc) tách đúng Thanh U + vết khấu thực tế, ẩn vMaterial', () => {
    const p = createDefaultBichUParams();
    p.L = 800;
    p.W = 500;
    p.wingA = 40;
    p.wingB = 40;
    p.lipG = 10;
    p.closedCorners = false;
    const computedUOpen = computeBichU(p);

    // 1. Bích U Quay Ngoài Hở 4 góc: cánh A khấu 2 đầu (B+t = 42 mm), không có tai gờ G
    const barsOpen = extractStandaloneBarsFromRectEdge({
      flangeType: 'bich-u-vuong',
      params: p,
      meta: { lsx: '10889', itemNo: '2', quantity: 4 },
      edge: 'top',
    });
    expect(barsOpen).toHaveLength(1);
    expect(barsOpen[0].params.barShape).toBe('u');
    expect(barsOpen[0].params.lipG).toBe(10);
    expect(barsOpen[0].meta.vMaterial).toBeUndefined();
    expect(barsOpen[0].params.freeNotches.filter((n) => n.wing === 'A').length).toBe(2);
    const origTopOpen = computedUOpen.cncParts.find((pt) => pt.sourceEdge === 'top');
    expect(barsOpen[0].params.L).toBeCloseTo(origTopOpen!.width, 2);
    expect(hasErrorMessage(computeThanhVU(barsOpen[0].params))).toBe(false);

    // 2. Bích U Quay Ngoài Kín 4 góc: có thêm 2 vết khấu gờ G dài lipG để chừa tai góc G×B
    const pClosed = { ...p, closedCorners: true };
    const computedUClosed = computeBichU(pClosed);
    const barsClosed = extractStandaloneBarsFromRectEdge({
      flangeType: 'bich-u-vuong',
      params: pClosed,
      meta: { lsx: '10889', itemNo: '2', quantity: 4 },
      edge: 'top',
    });
    expect(barsClosed).toHaveLength(1);
    expect(barsClosed[0].params.freeNotches.filter((n) => n.wing === 'G').length).toBe(2);
    const origTopClosed = computedUClosed.cncParts.find((pt) => pt.sourceEdge === 'top');
    expect(barsClosed[0].params.L).toBeCloseTo(origTopClosed!.width, 2);
    expect(hasErrorMessage(computeThanhVU(barsClosed[0].params))).toBe(false);
  });

  it('[EXTRACT-3] Cạnh chia k đoạn: Phôi 2D (segIndex) xuất đúng 1 đoạn, Bản Vẽ 2D (undefined) xuất đủ k đoạn Đ1..Đk', () => {
    const p = createDefaultBichVParams();
    p.L = 3000;
    p.W = 600;
    p.moduleSplit = { count: 3, customLengths: [], countW: 1, customLengthsW: [] };

    const meta = { lsx: '10890', itemNo: '7', quantity: 2 };

    // Bản Vẽ 2D (segIndex = undefined) -> xuất đủ 3 đoạn
    const allSegs = extractStandaloneBarsFromRectEdge({
      flangeType: 'bich-v-vuong',
      params: p,
      meta,
      edge: 'top',
    });
    expect(allSegs).toHaveLength(3);
    expect(allSegs.map((s) => s.segmentIndex)).toEqual([0, 1, 2]);
    expect(allSegs.every((s) => s.meta.quantity === 2)).toBe(true);
    expect(allSegs.every((s) => !hasErrorMessage(computeThanhVU(s.params)))).toBe(true);

    // Phôi 2D click trúng đoạn giữa (segIndex = 1) -> xuất đúng 1 đoạn đó
    const singleSeg = extractStandaloneBarsFromRectEdge({
      flangeType: 'bich-v-vuong',
      params: p,
      meta,
      edge: 'top',
      segIndex: 1,
    });
    expect(singleSeg).toHaveLength(1);
    expect(singleSeg[0].segmentIndex).toBe(1);
    expect(singleSeg[0].params.L).toBeCloseTo(allSegs[1].params.L, 2);
  });
});

describe('Tên file, Xuất DXF đơn, Xuất PDF & Trải tấm .CNC cho Thanh V / Thanh U rời', () => {
  it('[NAME-1] Tiền tố ThanhV / ThanhU đúng chuẩn và thứ tự gộp V → U → ThanhV → ThanhU → TT → V_tron', () => {
    const d = new Date(2026, 11, 26); // 2612
    const pV = createDefaultThanhVUParams('v');
    const pU = createDefaultThanhVUParams('u');

    expect(
      buildSingleExportFilename('10500', '3.1', 'pdf', d, {
        flangeType: 'thanh-v-u',
        params: pV,
      }),
    ).toBe('ThanhV-10500-3.1-2612.pdf');

    expect(
      buildSingleExportFilename('10500', '3.2', 'dxf', d, {
        flangeType: 'thanh-v-u',
        params: pU,
      }),
    ).toBe('ThanhU-10500-3.2-2612.dxf');

    // Khi LSX / Mục trống không dính dấu '-' thừa
    expect(
      buildSingleExportFilename('', '', 'pdf', d, {
        flangeType: 'thanh-v-u',
        params: pV,
      }),
    ).toBe('ThanhV-2612.pdf');

    // Thứ tự gộp đa họ cố định
    expect(
      buildBatchExportFilename('10500', 'pdf', d, [
        'vanh-v-tron',
        { flangeType: 'thanh-v-u', params: pU },
        'tai-treo-v',
        'bich-u-vuong',
        { flangeType: 'thanh-v-u', params: pV },
        'bich-v-vuong',
      ]),
    ).toBe('V-U-ThanhV-ThanhU-TT-V_tron-10500-2612.pdf');

    // Tên file Trải tấm .CNC giữ nguyên chuẩn gọn v2.9
    expect(buildNestingSheetCncFilename('10500', 1)).toBe('10500_#1.cnc');
  });

  it('[EXPORT-DXF-PDF] Xuất DXF đơn (AC1021, 0 MARK, CIRCLE & Oval 2 LINE + 2 ARC) và PDF A4 (1/trang & 2/trang)', () => {
    const p = createDefaultThanhVUParams('v');
    p.L = 900;
    p.wingA = 40;
    p.wingB = 40;
    p.holes.enabled = true;
    p.holes.bodyHole.shape = 'oval';
    p.holes.independentCornerHoles = true;
    p.holes.cornerHole = {
      shape: 'round',
      diameter: 12,
      ovalWidth: 10,
      ovalLength: 14,
    };
    const res = computeThanhVU(p);

    const dxf = exportSingleItemToDxf(res, {
      includeDim: true,
      includeMark: true, // dù bật, Thanh V/U tuyệt đối không tạo layer MARK
      roundDim: true,
    });
    expect(dxf).toContain('AC1021');
    expect(dxf).toContain('CIRCLE');
    expect(dxf).toContain('ARC');
    expect(dxf).not.toContain('\nMARK\n');

    const pdf1 = exportPdfToBlob(
      '10500',
      [{ lsx: '10500', meta: { lsx: '10500', itemNo: '1', quantity: 2 }, result: res }],
      { itemsPerPage: 1, roundSymmetricInteger: true, breakPageOnLsxChange: false },
    );
    expect(pdf1.size).toBeGreaterThan(2000);

    const pU = createDefaultThanhVUParams('u');
    pU.L = 750;
    const resU = computeThanhVU(pU);
    const pdf2 = exportPdfToBlob(
      '10500',
      [
        { lsx: '10500', meta: { lsx: '10500', itemNo: '1', quantity: 2 }, result: res },
        { lsx: '10500', meta: { lsx: '10500', itemNo: '2', quantity: 3 }, result: resU },
      ],
      { itemsPerPage: 2, roundSymmetricInteger: true, breakPageOnLsxChange: false },
    );
    expect(pdf2.size).toBeGreaterThan(2000);
  });

  it('[NESTING-CNC] Trải tấm .CNC gộp Thanh V phẳng + Thanh U có vát/khấu (coEdgeBlocked) + Bích V cùng độ dày & cắt đứt 6m', () => {
    const pBarPlain = createDefaultThanhVUParams('v');
    pBarPlain.L = 1000;
    pBarPlain.thickness = 2;

    const pBarChamfer = createDefaultThanhVUParams('u');
    pBarChamfer.L = 900;
    pBarChamfer.thickness = 2;
    pBarChamfer.endChamfers.left = {
      enabled: true,
      mode: '45deg',
      size: 35,
      lengthX: 35,
      depthY: 35,
      wings: ['A'],
    };
    pBarChamfer.freeNotches = [{ id: 'n-cnc', wing: 'A', anchor: 'right', length: 50, depth: 15 }];

    const pFlange = createDefaultBichVParams();
    pFlange.L = 800;
    pFlange.W = 500;
    pFlange.thickness = 2;

    const cPlain = computeThanhVU(pBarPlain);
    const cChamfer = computeThanhVU(pBarChamfer);
    const cFlange = computeBichV(pFlange);

    expect(cPlain.cncParts[0].coEdgeBlocked).toBeFalsy();
    expect(cChamfer.cncParts[0].coEdgeBlocked).toBe(true);

    const nesting = computeNestingLayout(
      [
        {
          id: 'b-plain',
          lsx: '10600',
          itemNo: '1',
          flangeType: 'thanh-v-u',
          thickness: 1.5,
          quantity: 2,
          totalLengthL: pBarPlain.L,
          computed: cPlain,
        },
        {
          id: 'b-chamfer',
          lsx: '10600',
          itemNo: '2',
          flangeType: 'thanh-v-u',
          thickness: 1.5,
          quantity: 2,
          totalLengthL: pBarChamfer.L,
          computed: cChamfer,
        },
        {
          id: 'f-v4',
          lsx: '10600',
          itemNo: '3',
          flangeType: 'bich-v-vuong',
          thickness: 1.5,
          quantity: 1,
          totalLengthL: 885,
          computed: cFlange,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetLength: 6000,
        sheetWidth: 1200,
        coEdge: true,
      },
    );

    expect(nesting.sheets).toHaveLength(1);
    const sheet = nesting.sheets[0];
    // Thanh có vát/khấu bắt buộc coEdgeEligible === false để xuất biên khép kín độc lập an toàn
    const chamferPlacements = sheet.placements.filter((pl) => pl.sourceItemId === 'b-chamfer');
    expect(chamferPlacements).toHaveLength(2);
    expect(chamferPlacements.every((pl) => pl.coEdgeEligible === false)).toBe(true);

    // Xuất .CNC tôn cuộn 6m: phải có đường cắt đứt cuối cùng Y: 0.0 → 1202.0
    const exported = exportNestingSheetToCnc(sheet, true);
    expect(exported.cncText.length).toBeGreaterThan(100);
    expect(exported.cncText).toContain(`Y${resolveCoilCutoffYHigh(1200).toFixed(1)}`);
    expect(exported.cncText).toContain('M03');
    expect(exported.cncText).not.toContain('-0.0');
  });
});

describe('Wizard, Vẽ Hàng Loạt, Sửa hàng loạt, Lịch sử, Mẫu hay dùng & Dán Excel', () => {
  it('[WIZARD-BULK-STORAGE-EXCEL] Luồng đầy đủ Thanh V / Thanh U rời không vỡ bất kỳ phân hệ nào', () => {
    const settings = createDefaultGlobalSettings();

    // 1. Registry đăng ký đúng module thanh-v-u
    const mod = getFlangeModule('thanh-v-u');
    expect(mod.id).toBe('thanh-v-u');
    expect(mod.phase).toBe(1);

    // 2. Wizard Mốc 1 & Mốc 2 ("Vẽ là phải chọn" — Thanh V bắt buộc chọn Vật Liệu V)
    const ws = createBlankWizardState(settings);
    ws.productChoice = 'thanh-v-u';
    ws.barShape = 'v';
    ws.wingA = 40;
    ws.wingB = 40;
    ws.thickness = 2;
    ws.L = 1000;
    ws.fabricationChoice = 'weld';
    expect(isWizardReadyToPreview(ws)).toBe(false); // chưa chọn Vật Liệu V
    ws.vMaterial = 'default';
    expect(isWizardReadyToPreview(ws)).toBe(true);
    expect(isWizardReadyToSave(ws)).toBe(false); // chưa chọn Đột Lỗ

    ws.holesChoice = 'punch';
    ws.holeTypeChoice = 'eus';
    ws.holeDistChoice = 'standard';
    ws.holeSpecChosen = true;
    expect(isWizardReadyToSave(ws)).toBe(true);
    const built = buildItemFromWizardState(ws, settings, 'w-bar-1');
    expect(built).not.toBeNull();
    expect(built!.flangeType).toBe('thanh-v-u');
    expect((built!.params as ThanhVUParams).L).toBe(1000);

    // 3. Preset thêm nhanh Vẽ Hàng Loạt
    const presetV = createParamsFromProductPreset('thanh-v', settings);
    const presetU = createParamsFromProductPreset('thanh-u', settings);
    expect(presetV.flangeType).toBe('thanh-v-u');
    expect((presetV.params as ThanhVUParams).barShape).toBe('v');
    expect((presetU.params as ThanhVUParams).barShape).toBe('u');

    // 4. Sửa hàng loạt: vMaterial chỉ áp cho Thanh V, bỏ qua Thanh U
    const itemV = makeBarItem({ barShape: 'v', L: 1000 }, { itemNo: '1' });
    const itemU = makeBarItem({ barShape: 'u', L: 1000 }, { itemNo: '2' });
    const bulkRes = applyBulkEditPatch([itemV, itemU], [itemV.id, itemU.id], {
      thickness: 3,
      vMaterial: 'hot-dip',
    });
    expect(bulkRes.nextItems[0].params.thickness).toBe(3);
    expect(bulkRes.nextItems[1].params.thickness).toBe(3);
    expect(bulkRes.nextItems[0].meta.vMaterial).toBe('hot-dip');
    expect(bulkRes.nextItems[1].meta.vMaterial).toBeUndefined();

    // 5. Lịch sử vẽ round-trip
    const histRec = buildDrawingHistoryRecord({
      lsx: '10700',
      items: [itemV, itemU],
      saveSource: 'manual',
    });
    const parsedHist = parseHistoryRecordJson(serializeHistoryRecordJson(histRec));
    expect(parsedHist.error).toBeNull();
    expect(parsedHist.record).not.toBeNull();
    expect(parsedHist.record!.items).toHaveLength(2);
    expect(parsedHist.record!.items[0].flangeType).toBe('thanh-v-u');

    // 6. Mẫu hay dùng: bỏ L, cảnh báo fixed-free-notches, quick-batch validate L
    const itemWithNotch = makeBarItem({
      barShape: 'v',
      L: 1200,
      freeNotches: [{ id: 'nx', wing: 'A', anchor: 'x', x: 500, length: 40, depth: 15 }],
    });
    const tpl = buildDrawingTemplateRecord({
      name: 'Mẫu Thanh V4 có khấu',
      category: 'Thanh V / Thanh U rời',
      sourceItem: itemWithNotch,
    });
    expect('L' in tpl.spec).toBe(false);
    expect(detectTemplateWarnings(tpl).includes('fixed-free-notches')).toBe(true);
    const tplWiz = createWizardStateFromTemplate(tpl, '10701', settings);
    expect(tplWiz.L).toBeNull();

    const emptyRow = createEmptyQuickBatchRow(tpl, 'row-1', '1');
    expect(validateQuickBatchRow(tpl, emptyRow).valid).toBe(false);
    const validRow = { ...emptyRow, L: 1100, quantity: 2 };
    expect(validateQuickBatchRow(tpl, validRow).valid).toBe(true);
    const builtFromTpl = buildBatchItemsFromTemplate(tpl, [validRow], {
      lsx: '10701',
      makeId: () => 'tpl-bar-1',
    });
    expect(builtFromTpl).toHaveLength(1);
    expect((builtFromTpl[0].params as ThanhVUParams).L).toBe(1100);

    // 7. Dán Excel nhận diện Thanh V và Thanh U
    const pasted = parseExcelPaste(
      [
        'LSX\tMục\tLoại\tL / D / L1\tW / Vành / W\tQuy cách\tt\tHệ ống\tQuay\tSL\tLỗ\tChia lỗ',
        '10702\t1\tThanh V\t1200\t—\tV40x40\t2\t—\t—\t4\tOval D8 (10x14)\tTiêu chuẩn',
        '10702\t2\tThanh U\t950\t—\tU40x40x12\t2\t—\t—\t2\tTròn 10\tTiêu chuẩn',
      ].join('\n'),
      1,
      '10702',
    );
    expect(pasted.errors).toHaveLength(0);
    expect(pasted.items).toHaveLength(2);
    expect(pasted.items[0].flangeType).toBe('thanh-v-u');
    expect((pasted.items[0].params as ThanhVUParams).barShape).toBe('v');
    expect((pasted.items[0].params as ThanhVUParams).L).toBe(1200);
    expect((pasted.items[1].params as ThanhVUParams).barShape).toBe('u');
    expect((pasted.items[1].params as ThanhVUParams).lipG).toBe(12);
    expect((pasted.items[1].params as ThanhVUParams).L).toBe(950);
  });
});
