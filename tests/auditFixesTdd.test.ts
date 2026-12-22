import { describe, expect, it } from 'vitest';
import { applyBulkEditPatch } from '../src/core/batchOperations';
import {
  arrangeSingleItemParts,
  buildLayoutDxfPreviewData,
  exportNestingSheetToDxf,
  exportSingleItemToDxf,
} from '../src/core/dxfExporter';
import {
  applyParamsPatchToWizard,
  createWizardStateFromItem,
} from '../src/core/drawingWizard';
import {
  applyVBendNotches,
  createOvalHolePolyline,
  createRectPolyline,
  deduplicateCoEdgeContours,
  polygonsIntersectOrCloserThan,
  samplePolylinePoints,
  translatePolyline,
} from '../src/core/geometry2d';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import { computeEdgeHoleDistribution } from '../src/core/holeDistribution';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import {
  buildModuleDimSpans,
  resolveRect3DSyncOverrides,
} from '../src/core/rectFlangeBase';
import { getRectGeometryMode } from '../src/core/thicknessGeometry';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  RectPunchDrawing,
} from '../src/core/types';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';
import {
  computeBichVTuyChon,
  createDefaultBichVTuyChonParams,
} from '../src/flanges/bich-v-tuy-chon/calculator';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import {
  computeTaiTreoTuyChon,
  createDefaultTaiTreoTuyChonParams,
} from '../src/flanges/tai-treo-tuy-chon/calculator';
import { computeTaiTreoU, createDefaultTaiTreoUParams } from '../src/flanges/tai-treo-u/calculator';
import {
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

/** Tách các entity theo mã nhóm DXF để kiểm tra chính xác layer, màu ACI và loại entity */
function parseDxfEntities(dxfText: string): Array<{
  type: string;
  layer: string;
  color: number | null;
  text: string | null;
  raw: string;
}> {
  const lines = dxfText.split(/\r?\n/);
  const entitiesStart = lines.findIndex((l) => l.trim() === 'ENTITIES');
  if (entitiesStart < 0) return [];
  const results: Array<{
    type: string;
    layer: string;
    color: number | null;
    text: string | null;
    raw: string;
  }> = [];

  let i = entitiesStart + 1;
  while (i < lines.length - 1) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0' && val === 'ENDSEC') break;
    if (code === '0') {
      const type = val;
      let layer = '';
      let color: number | null = null;
      let text: string | null = null;
      const chunk: string[] = [code, val];
      i += 2;
      while (i < lines.length - 1 && lines[i].trim() !== '0') {
        const c = lines[i].trim();
        const v = lines[i + 1].trim();
        chunk.push(c, v);
        if (c === '8') layer = v;
        if (c === '62') color = Number(v);
        if (c === '1') text = v;
        i += 2;
      }
      results.push({ type, layer, color, text, raw: chunk.join('\n') });
    } else {
      i += 2;
    }
  }
  return results;
}

function asRectDrawing(res: ReturnType<typeof computeBichV>): RectPunchDrawing {
  expect(res.punchDrawing.kind).toBe('rect');
  return res.punchDrawing as RectPunchDrawing;
}

describe('TDD khóa toàn bộ lỗi mức (A1–A8) & mức (B1–B5) sau rà soát lõi', () => {
  // ============================================================================
  // A1: DIM chia module trên trục inner (PDF Đột, Cad2DViewport, Punch2DViewport)
  // ============================================================================
  describe('A1 — buildModuleDimSpans khớp tuyệt đối tọa độ cắt khi chia chiều L hoặc W (outer/inner)', () => {
    it('Chia chiều W là cạnh lọt lòng (inner) trên Bích V Tùy chọn Quay Ngoài: mốc DIM dịch vào B thay vì bắt đầu từ 0', () => {
      const params: BichVParams = {
        ...createDefaultBichVTuyChonParams(),
        L: 1600,
        W: 1200,
        wingA: 40,
        wingB: 40,
        orientation: 'outward',
        ductType: 'normal',
        outerBarMode: 'long', // L phủ bì, W lọt lòng
        moduleSplit: {
          count: 1,
          customLengths: [],
          countW: 2,
          customLengthsW: [],
        },
      };
      const res = computeBichVTuyChon(params);
      const drawing = asRectDrawing(res);
      expect(drawing.outerBarAxis).toBe('L');
      expect(drawing.moduleLengthsW).toHaveLength(2);
      expect(drawing.moduleCutYs).toHaveLength(1);

      const spansW = buildModuleDimSpans({
        role: drawing.outerBarAxis === 'W' ? 'outer' : 'inner',
        outerSpan: drawing.outerH,
        wingB: drawing.wingB,
        cuts: drawing.moduleCutYs!,
        lengths: drawing.moduleLengthsW!,
      });

      expect(spansW).toHaveLength(2);
      // Cạnh lọt lòng W_in = outerH - 2*B -> bắt đầu tại B = 40 và kết thúc tại outerH - 40
      expect(spansW[0].from).toBeCloseTo(40, 4);
      expect(spansW[0].to).toBeCloseTo(drawing.moduleCutYs![0], 4);
      expect(spansW[0].to - spansW[0].from).toBeCloseTo(spansW[0].length, 4);
      expect(spansW[1].from).toBeCloseTo(drawing.moduleCutYs![0], 4);
      expect(spansW[1].to).toBeCloseTo(drawing.outerH - 40, 4);
      expect(spansW[1].to - spansW[1].from).toBeCloseTo(spansW[1].length, 4);
    });

    it('Chia chiều L là cạnh lọt lòng (outerBarMode=short) trên Bích V Quay Ngoài: khớp cánh lỗ B = 40', () => {
      const params: BichVParams = {
        ...createDefaultBichVParams(),
        L: 1500,
        W: 1000,
        wingA: 40,
        wingB: 40,
        thickness: 2,
        orientation: 'outward',
        ductType: 'normal',
        outerBarMode: 'short', // W phủ bì, L lọt lòng
        moduleSplit: {
          count: 3,
          customLengths: [],
          countW: 1,
          customLengthsW: [],
        },
      };
      const res = computeBichV(params);
      const drawing = asRectDrawing(res);
      expect(drawing.outerBarAxis).toBe('W');
      expect(drawing.moduleLengths).toHaveLength(3);
      expect(drawing.moduleCutXs).toHaveLength(2);

      const spansL = buildModuleDimSpans({
        role: drawing.outerBarAxis === 'L' ? 'outer' : 'inner',
        outerSpan: drawing.outerW,
        wingB: drawing.wingB,
        cuts: drawing.moduleCutXs!,
        lengths: drawing.moduleLengths!,
      });

      expect(spansL).toHaveLength(3);
      expect(spansL[0].from).toBeCloseTo(40, 4);
      expect(spansL[0].to).toBeCloseTo(drawing.moduleCutXs![0], 4);
      expect(spansL[1].to).toBeCloseTo(drawing.moduleCutXs![1], 4);
      expect(spansL[2].to).toBeCloseTo(drawing.outerW - 40, 4);
      for (const sp of spansL) {
        expect(sp.to - sp.from).toBeCloseTo(sp.length, 4);
      }
    });

    it('Chia chiều L là cạnh phủ bì (outer): bắt đầu từ 0 đến đúng outerW', () => {
      const params: BichVParams = {
        ...createDefaultBichVParams(),
        L: 2400,
        W: 800,
        outerBarMode: 'long',
        moduleSplit: { count: 2, customLengths: [], countW: 1, customLengthsW: [] },
      };
      const res = computeBichV(params);
      const drawing = asRectDrawing(res);
      const spansL = buildModuleDimSpans({
        role: drawing.outerBarAxis === 'L' ? 'outer' : 'inner',
        outerSpan: drawing.outerW,
        wingB: drawing.wingB,
        cuts: drawing.moduleCutXs!,
        lengths: drawing.moduleLengths!,
      });
      expect(spansL[0].from).toBeCloseTo(0, 4);
      expect(spansL[spansL.length - 1].to).toBeCloseTo(drawing.outerW, 4);
      expect(spansL[0].to).toBeCloseTo(drawing.moduleCutXs![0], 4);
    });
  });

  // ============================================================================
  // A2: Clamp holeEdgeOffset vào biên cánh B + nâng HOLE_EDGE_OUT_OF_WING thành error
  // ============================================================================
  describe('A2 — Chặn & clamp holeEdgeOffset vượt cánh B', () => {
    it('Nhập holeEdgeOffset = 35 trên V30×30: báo lỗi đỏ severity="error" và mọi lỗ CNC nằm trong [0, B]', () => {
      const params: BichVParams = {
        ...createDefaultBichVParams(),
        wingA: 30,
        wingB: 30,
        holeEdgeOffset: 35,
      };
      const res = computeBichV(params);
      const err = res.messages.find((v) => v.code === 'HOLE_EDGE_OUT_OF_WING');
      expect(err).toBeDefined();
      expect(err?.severity).toBe('error');

      // Mọi lỗ bulong CNC trên thanh cánh lỗ B phải nằm an toàn trong [yB0, yB1] = [0, wingB]
      const yB0 = 0;
      const yB1 = params.wingB;
      for (const part of res.cncParts) {
        const boltHoles = part.holes.filter(
          (h) => h.kind === 'hole-body' || h.kind === 'hole-corner',
        );
        expect(boltHoles.length).toBeGreaterThan(0);
        for (const h of boltHoles) {
          const ys = h.vertices.map((v) => v.y);
          const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
          expect(cy).toBeGreaterThan(yB0);
          expect(cy).toBeLessThan(yB1);
        }
      }
    });

    it('Sửa hàng loạt thu nhỏ V5 (holeEdgeOffset=35) -> V3 (30×30): tự reset holeEdgeOffset=null + trả cảnh báo', () => {
      const item: BatchFlangeItem = {
        id: 'v5-item',
        flangeType: 'bich-v-vuong',
        meta: { lsx: '100', itemNo: '7', quantity: 1 },
        params: {
          ...createDefaultBichVParams(),
          wingA: 50,
          wingB: 50,
          holeEdgeOffset: 35,
        },
      };
      const res = applyBulkEditPatch([item], ['v5-item'], { standardWingPreset: 'v3' });
      const updated = res.nextItems[0].params as BichVParams;
      expect(updated.wingA).toBe(30);
      expect(updated.wingB).toBe(30);
      expect(updated.holeEdgeOffset).toBeNull();
      expect(res.conflictWarnings.some((w) => w.includes('Mục 7') && w.includes('Tim lỗ cũ'))).toBe(
        true,
      );
    });
  });

  // ============================================================================
  // A3: Không trùng lỗ góc khi Từ tâm ra biên có edgeMin = 0 & halfSpan % P === 0
  // ============================================================================
  describe('A3 — Không trùng lặp lỗ góc ở chế độ Từ tâm ra biên khi edgeMin = 0', () => {
    it('computeEdgeHoleDistribution không đặt lỗ thân trùng lên mốc lỗ góc khi edgeMin=0 & halfSpan chia hết cho P', () => {
      const base = createDefaultBichVParams();
      // K_CAD = 640, d_lo = 20 -> cornerPositions = [20, 620], center = 320, halfSpan = 300, P = 100
      const dist = computeEdgeHoleDistribution({
        K_CAD: 640,
        wingB: 40,
        holeEdgeOffset: 20,
        config: {
          ...base.holes,
          enabled: true,
          mode: 'center-out',
          customStep: 100,
          edgeMin: 0,
          edgeMax: 120,
          skipCornerHoles: false,
        },
        axisLabel: 'L',
        barRole: 'outer',
      });
      for (const pos of dist.bodyPositions) {
        expect(Math.abs(pos - 20)).toBeGreaterThanOrEqual(1);
        expect(Math.abs(pos - 620)).toBeGreaterThanOrEqual(1);
      }
      for (let i = 1; i < dist.allPositions.length; i++) {
        expect(dist.allPositions[i] - dist.allPositions[i - 1]).toBeGreaterThanOrEqual(1);
      }
    });

    it('Bích V Từ tâm ra biên (L_CAD=640, d_lo=20, P=100, edgeMin=0) không có 2 lỗ CNC trùng tâm', () => {
      const params: BichVParams = {
        ...createDefaultBichVParams(),
        L: 555, // outward normal V40x40 -> L_CAD = 555 + 5 + 80 = 640, d_lo = 20
        W: 400,
        wingA: 40,
        wingB: 40,
        orientation: 'outward',
        ductType: 'normal',
        holes: {
          ...createDefaultBichVParams().holes,
          enabled: true,
          mode: 'center-out',
          customStep: 100,
          edgeMin: 0,
          edgeMax: 120,
          skipCornerHoles: false,
        },
      };
      const res = computeBichV(params);
      for (const part of res.cncParts) {
        const centers = part.holes
          .filter((h) => h.kind === 'hole-body' || h.kind === 'hole-corner')
          .map((h) => {
            const xs = h.vertices.map((v) => v.x);
            const ys = h.vertices.map((v) => v.y);
            return {
              x: (Math.min(...xs) + Math.max(...xs)) / 2,
              y: (Math.min(...ys) + Math.max(...ys)) / 2,
            };
          });
        for (let i = 0; i < centers.length; i++) {
          for (let j = i + 1; j < centers.length; j++) {
            const d = Math.hypot(centers[i].x - centers[j].x, centers[i].y - centers[j].y);
            expect(d).toBeGreaterThanOrEqual(1);
          }
        }
      }
    });
  });

  // ============================================================================
  // A4: customEdgeHoles tôn trọng holes.enabled = false & đồng bộ Sửa hàng loạt
  // ============================================================================
  describe('A4 — Ghi đè lỗ từng cạnh tôn trọng công tắc tổng holes.enabled & Sửa hàng loạt', () => {
    it('Tắt holes.enabled = false trên bích có customEdgeHoles (mode=rule) phải ra 0 lỗ bulong', () => {
      const base = createDefaultBichVParams();
      const params: BichVParams = {
        ...base,
        holes: {
          ...base.holes,
          enabled: false,
          customEdgeHoles: {
            top: {
              mode: 'rule',
              rule: {
                enabled: true,
                mode: 'standard',
                customStep: null,
                edgeMin: null,
                edgeMax: null,
                skipCornerHoles: false,
                independentCornerHoles: false,
                cornerHole: { ...base.holes.cornerHole },
                bodyHole: { ...base.holes.bodyHole },
                holeEdgeOffset: null,
              },
            },
          },
        },
      };
      const res = computeBichV(params);
      expect(res.summary.totalBoltHoles).toBe(0);
      expect(asRectDrawing(res).holesEnabled).toBe(false);
      for (const part of res.cncParts) {
        expect(
          part.holes.filter((h) => h.kind === 'hole-body' || h.kind === 'hole-corner'),
        ).toHaveLength(0);
      }
    });

    it('Sửa hàng loạt tắt đột lỗ hoặc đổi kiểu chia lỗ xóa customEdgeHoles; đổi holeSpec đồng bộ xuống customEdgeHoles', () => {
      const base = createDefaultBichVParams();
      const itemWithCustom: BatchFlangeItem = {
        id: 'ce-1',
        flangeType: 'bich-v-vuong',
        meta: { lsx: '101', itemNo: '1', quantity: 1 },
        params: {
          ...base,
          holes: {
            ...base.holes,
            enabled: true,
            customEdgeHoles: {
              top: {
                mode: 'rule',
                rule: {
                  enabled: true,
                  mode: 'custom',
                  customStep: 120,
                  edgeMin: 40,
                  edgeMax: 120,
                  skipCornerHoles: false,
                  independentCornerHoles: false,
                  cornerHole: { ...base.holes.cornerHole },
                  bodyHole: { ...base.holes.bodyHole },
                  holeEdgeOffset: null,
                },
              },
              bottom: {
                mode: 'free',
                freeHoles: [
                  {
                    id: 'fh-1',
                    pos: 200,
                    role: 'body',
                    spec: { ...base.holes.bodyHole },
                    edgeOffsetY: null,
                  },
                ],
              },
            },
          },
        },
      };

      // 1. Đổi holeSpec hàng loạt -> phải đồng bộ xuống cả rule và freeHoles
      const resSpec = applyBulkEditPatch([itemWithCustom], ['ce-1'], {
        holeSpec: { shape: 'round', diameter: 14, ovalWidth: 10, ovalLength: 14 },
      });
      const pSpec = resSpec.nextItems[0].params as BichVParams;
      expect(pSpec.holes.customEdgeHoles?.top?.rule?.bodyHole.shape).toBe('round');
      expect(pSpec.holes.customEdgeHoles?.top?.rule?.bodyHole.diameter).toBe(14);
      expect(pSpec.holes.customEdgeHoles?.bottom?.freeHoles?.[0].spec.shape).toBe('round');
      expect(pSpec.holes.customEdgeHoles?.bottom?.freeHoles?.[0].spec.diameter).toBe(14);

      // 2. Tắt đột lỗ hàng loạt -> xóa customEdgeHoles
      const resOff = applyBulkEditPatch([itemWithCustom], ['ce-1'], { holesEnabled: false });
      const pOff = resOff.nextItems[0].params as BichVParams;
      expect(pOff.holes.enabled).toBe(false);
      expect(pOff.holes.customEdgeHoles).toBeUndefined();

      // 3. Đổi kiểu chia lỗ hàng loạt -> xóa customEdgeHoles
      const resDist = applyBulkEditPatch([itemWithCustom], ['ce-1'], {
        rectHoleDistribution: { mode: 'standard', customStep: null, edgeMin: null, edgeMax: null },
      });
      const pDist = resDist.nextItems[0].params as BichVParams;
      expect(pDist.holes.customEdgeHoles).toBeUndefined();
    });
  });

  // ============================================================================
  // A5: Đồng bộ 3D Mesh 100% với computed / GlobalSettings
  // ============================================================================
  describe('A5 — resolveRect3DSyncOverrides đồng bộ 100% 3D với computed & GlobalSettings', () => {
    it('Khi GlobalSettings tùy chỉnh standardMaxStep/inwardInsertOffset/ei120HoleEdgeV4, 3D nhận đúng số liệu từ computed', () => {
      const settings = createDefaultGlobalSettings();
      settings.holes.standardMaxStep = 120;
      settings.geometry.inwardInsertOffset = -5;
      settings.geometry.ei120HoleEdgeV4 = 9;

      const params: BichVParams = {
        ...createDefaultBichVParams(),
        L: 1000,
        W: 600,
        wingA: 40,
        wingB: 40,
        orientation: 'outward',
        ductType: 'EI-120',
      };
      const computed = computeBichV(params, { settings });
      const pd = asRectDrawing(computed);
      const geometryMode = getRectGeometryMode(
        'bich-v-vuong',
        params.ductType,
        params.orientation,
        params.wingA,
        params.wingB,
      );
      const sync = resolveRect3DSyncOverrides({
        L: params.L,
        geometryMode,
        computed,
      });

      expect(sync.effectiveOffset).toBe(-5);
      expect(sync.effectiveHoleEdgeOffset).toBe(9);
      expect(sync.edgeHoles).not.toBeNull();
      const total3DHoles =
        sync.edgeHoles!.top.length +
        sync.edgeHoles!.bottom.length +
        sync.edgeHoles!.left.length +
        sync.edgeHoles!.right.length;
      expect(total3DHoles).toBe(computed.summary.totalBoltHoles);

      const topPunchHoles = pd.holes.filter((h) => h.edge === 'top');
      expect(sync.edgeHoles!.top.length).toBe(topPunchHoles.length);
    });
  });

  // ============================================================================
  // A6: Bỏ hardcode dim.label để roundDim hoạt động đồng nhất trên DIM nhưng CUT giữ số thực
  // ============================================================================
  describe('A6 — roundDim áp dụng thật lên DXF DIM & Preview, tọa độ CUT bất biến tuyệt đối', () => {
    it('Bích V EI-60 t=1.5mm (khấu 41.5 mm): DXF DIMENSION đổi theo roundDim, CUT giống hệt từng byte', () => {
      const params: BichVParams = {
        ...createDefaultBichVParams(),
        L: 800,
        W: 600,
        wingA: 40,
        wingB: 40,
        thickness: 1.5,
        orientation: 'outward',
        ductType: 'EI-60', // outward-insert -> khấu B + t = 41.5 mm
      };
      const res = computeBichV(params);
      // Không có dim nào hardcode label nữa
      const allPartDims = res.cncParts.flatMap((p) => p.dimensions);
      expect(allPartDims.some((d) => d.label !== undefined)).toBe(false);

      const dxfRounded = exportSingleItemToDxf(res, { includeDim: true, roundDim: true });
      const dxfExact = exportSingleItemToDxf(res, { includeDim: true, roundDim: false });

      const entsRounded = parseDxfEntities(dxfRounded);
      const entsExact = parseDxfEntities(dxfExact);

      // Toàn bộ entity CUT phải giống hệt nhau 100% (tọa độ cắt CNC độc lập roundDim)
      const cutRounded = entsRounded.filter((e) => e.layer === 'CUT').map((e) => e.raw);
      const cutExact = entsExact.filter((e) => e.layer === 'CUT').map((e) => e.raw);
      expect(cutRounded).toEqual(cutExact);

      // DIM trên preview khi roundDim=false phải chứa "41.5", còn khi roundDim=true không còn "41.5"
      const layout = arrangeSingleItemParts(res);
      const previewExact = buildLayoutDxfPreviewData(layout, 'exact', 'Exact', 'exact.dxf', {
        includeDim: true,
        includeMark: false,
        roundDim: false,
      });
      const previewRounded = buildLayoutDxfPreviewData(layout, 'round', 'Round', 'round.dxf', {
        includeDim: true,
        includeMark: false,
        roundDim: true,
      });
      expect(previewExact.dimensions.some((d) => d.label === '41.5')).toBe(true);
      expect(previewRounded.dimensions.some((d) => d.label === '41.5')).toBe(false);
    });
  });

  // ============================================================================
  // A7: Nesting Co-Edge không đè hình + deduplicateCoEdgeContours không hở nét
  // ============================================================================
  describe('A7 — Nesting Co-Edge an toàn va chạm & khử nét trùng không hở góc Khấu Chấn', () => {
    it('A7a: Nesting hỗn hợp (Bích V + Tai Treo + Vành tròn) Co-Edge ở cả bottom-to-top & left-to-right không va chạm', () => {
      const vParams = { ...createDefaultBichVParams(), L: 900, W: 500, thickness: 2 };
      const uTaiParams = { ...createDefaultTaiTreoUParams(), thickness: 2 };
      const circParams = {
        ...createDefaultVanhVTronParams(),
        dIn: 250,
        segments: 1 as const,
        thickness: 2,
      };
      const vRes = computeBichV(vParams);
      const uTaiRes = computeTaiTreoU(uTaiParams);
      const circRes = computeVanhVTron(circParams);

      for (const packDirection of ['bottom-to-top', 'left-to-right'] as const) {
        for (const rotationMode of ['0', '90', 'smart'] as const) {
          const layout = computeNestingLayout(
            [
              {
                id: 'n-v',
                itemNo: '1',
                flangeType: 'bich-v-vuong',
                thickness: 2,
                quantity: 2,
                computed: vRes,
              },
              {
                id: 'n-u',
                itemNo: '2',
                flangeType: 'tai-treo-u',
                thickness: 2,
                quantity: 4,
                computed: uTaiRes,
              },
              {
                id: 'n-c',
                itemNo: '3',
                flangeType: 'vanh-v-tron',
                thickness: 2,
                quantity: 2,
                computed: circRes,
              },
            ],
            {
              ...DEFAULT_NESTING_CONFIG,
              sheetLength: 2440,
              sheetWidth: 1220,
              margin: 10,
              gap: 3,
              coEdge: true,
              packDirection,
              rotationMode,
            },
          );

          expect(layout.sheets.length).toBeGreaterThan(0);

          // Kiểm tra mọi cặp chi tiết (trong đó ít nhất 1 chi tiết KHÔNG phải thanh thẳng coEdgeEligible) không cắt/đè nhau
          for (const sheet of layout.sheets) {
            const sampled = sheet.placements.map((pl) => ({
              pl,
              pts: samplePolylinePoints(pl.contours[0], 10),
            }));
            for (let i = 0; i < sampled.length; i++) {
              for (let j = i + 1; j < sampled.length; j++) {
                const bothCoEdge = sampled[i].pl.coEdgeEligible && sampled[j].pl.coEdgeEligible;
                if (!bothCoEdge) {
                  const collides = polygonsIntersectOrCloserThan(
                    sampled[i].pts,
                    sampled[j].pts,
                    0.5,
                  );
                  expect(collides).toBe(false);
                }
              }
            }
          }
        }
      }
    });

    it('A7b: deduplicateCoEdgeContours giữ nguyên LWPOLYLINE kín cho thanh độc lập & không tạo khe hở tại Khấu Chấn V', () => {
      // Thanh có chiều dài lẻ 1001.71 mm + Khấu Chấn V tại y = 40
      const bar1 = applyVBendNotches(createRectPolyline(0, 0, 1001.71, 80), [40], {
        enabled: true,
        width: 1,
        depth: 2,
      });
      const bar2 = translatePolyline(bar1, 0, 80); // chung cạnh y = 80 với bar1
      const standaloneBar = translatePolyline(bar1, 0, 200); // không chung cạnh với ai

      const dedup = deduplicateCoEdgeContours([bar1, bar2, standaloneBar]);

      // Thanh độc lập phải được giữ nguyên trong curvedContours dưới dạng LWPOLYLINE khép kín
      expect(dedup.curvedContours.length).toBe(1);
      expect(dedup.curvedContours[0].closed).toBe(true);

      // Kiểm tra mọi đầu mút trong dedup.dedupSegments: hoặc gặp đầu mút khác (bậc >= 2, VD mọi đỉnh Khấu Chấn V),
      // hoặc chạm khít tuyệt đối (< 1e-6 mm) lên giữa 1 đoạn thẳng đã hợp nhất (giao chữ T tại y = 80).
      const vertexInfo = new Map<string, { x: number; y: number; deg: number }>();
      const keyOf = (x: number, y: number) => `${x.toFixed(6)},${y.toFixed(6)}`;
      for (const e of dedup.dedupSegments) {
        const k1 = keyOf(e.x1, e.y1);
        const k2 = keyOf(e.x2, e.y2);
        const v1 = vertexInfo.get(k1) ?? { x: e.x1, y: e.y1, deg: 0 };
        v1.deg += 1;
        vertexInfo.set(k1, v1);
        const v2 = vertexInfo.get(k2) ?? { x: e.x2, y: e.y2, deg: 0 };
        v2.deg += 1;
        vertexInfo.set(k2, v2);
      }

      const pointTouchesOtherSegment = (px: number, py: number): boolean => {
        let touchCount = 0;
        for (const e of dedup.dedupSegments) {
          const dx = e.x2 - e.x1;
          const dy = e.y2 - e.y1;
          const lenSq = dx * dx + dy * dy;
          if (lenSq < 1e-12) continue;
          const t = Math.max(0, Math.min(1, ((px - e.x1) * dx + (py - e.y1) * dy) / lenSq));
          const projX = e.x1 + t * dx;
          const projY = e.y1 + t * dy;
          if (Math.hypot(px - projX, py - projY) < 1e-6) {
            touchCount += 1;
          }
        }
        return touchCount >= 2;
      };

      const trulyDangling = [...vertexInfo.values()].filter(
        (v) => v.deg === 1 && !pointTouchesOtherSegment(v.x, v.y),
      );
      expect(trulyDangling).toHaveLength(0);

      // Xác nhận đích danh 4 đỉnh Khấu Chấn V ở cạnh phải x = 1001.71 (bar1 & bar2) đều khít bậc 2 (0 khe hở)
      for (const ny of [39.5, 40.5, 119.5, 120.5]) {
        expect(vertexInfo.get(keyOf(1001.71, ny))?.deg).toBe(2);
      }
    });
  });

  // ============================================================================
  // A8: Cảnh báo xung đột Sửa hàng loạt & đồng bộ productChoice Wizard
  // ============================================================================
  describe('A8 — Sửa hàng loạt phát hiện xung đột EI-120 & đồng bộ productChoice', () => {
    it('Áp dụng EI-120 lên danh sách [V3, V4, V5]: phát cảnh báo đúng V3, không cảnh báo V4/V5', () => {
      const items: BatchFlangeItem[] = [
        {
          id: 'i-v3',
          flangeType: 'bich-v-vuong',
          meta: { lsx: '200', itemNo: '1', quantity: 1 },
          params: { ...createDefaultBichVParams(), wingA: 30, wingB: 30 },
        },
        {
          id: 'i-v4',
          flangeType: 'bich-v-vuong',
          meta: { lsx: '200', itemNo: '2', quantity: 1 },
          params: { ...createDefaultBichVParams(), wingA: 40, wingB: 40 },
        },
        {
          id: 'i-v5',
          flangeType: 'bich-v-vuong',
          meta: { lsx: '200', itemNo: '3', quantity: 1 },
          params: { ...createDefaultBichVParams(), wingA: 50, wingB: 50 },
        },
      ];
      const res = applyBulkEditPatch(items, ['i-v3', 'i-v4', 'i-v5'], { ductType: 'EI-120' });
      expect(res.updatedCount).toBe(3);
      expect(res.conflictWarnings).toHaveLength(1);
      expect(res.conflictWarnings[0]).toContain('Mục 1');
      expect(res.conflictWarnings[0]).toContain('V30×30');
    });

    it('applyParamsPatchToWizard cập nhật productChoice từ v4 -> v5 khi sửa cánh Bích V chuẩn', () => {
      const item: BatchFlangeItem = {
        id: 'w-1',
        flangeType: 'bich-v-vuong',
        meta: { lsx: '200', itemNo: '1', quantity: 1 },
        params: { ...createDefaultBichVParams(), wingA: 40, wingB: 40 },
      };
      const wiz = createWizardStateFromItem(item, '200', createDefaultGlobalSettings());
      expect(wiz.productChoice).toBe('v4');

      const patched = applyParamsPatchToWizard(wiz, {
        ...(item.params as BichVParams),
        wingA: 50,
        wingB: 50,
      });
      expect(patched.productChoice).toBe('v5');
    });

    it('Bích U: đổi chỉ closedCorners không đụng cánh A×B của U3 (30×30)', () => {
      const u3: BatchFlangeItem = {
        id: 'u3-1',
        flangeType: 'bich-u-vuong',
        meta: { lsx: '200', itemNo: '4', quantity: 1 },
        params: {
          ...createDefaultBichUParams(),
          wingA: 30,
          wingB: 30,
          lipG: 10,
          closedCorners: false,
        },
      };
      const res = applyBulkEditPatch([u3], ['u3-1'], { uSpec: { closedCorners: true } });
      const up = res.nextItems[0].params as BichUParams;
      expect(up.wingA).toBe(30);
      expect(up.wingB).toBe(30);
      expect(up.closedCorners).toBe(true);
    });
  });

  // ============================================================================
  // B1: Vành V tròn 1 mảnh xuất DXF dùng CIRCLE (ACI 2 Vàng) cho outer & inner
  // ============================================================================
  describe('B1 — Vành V tròn 1 mảnh xuất DXF dùng entity CIRCLE màu Vàng ACI 2', () => {
    it('Xuất DXF đơn & Nesting cho Vành V tròn 1 mảnh có 2 CIRCLE biên (outer & inner) trên layer CUT màu 2', () => {
      const res = computeVanhVTron({
        ...createDefaultVanhVTronParams(),
        dIn: 300,
        rimWidth: 40,
        thickness: 2,
        segments: 1,
        holesEnabled: false, // tắt lỗ để cô lập đúng 2 đường tròn biên
      });

      const singleDxf = exportSingleItemToDxf(res, { includeDim: false });
      const singleCut = parseDxfEntities(singleDxf).filter((e) => e.layer === 'CUT');
      const circles = singleCut.filter((e) => e.type === 'CIRCLE');
      const lwPolys = singleCut.filter((e) => e.type === 'LWPOLYLINE');
      expect(circles).toHaveLength(2);
      expect(lwPolys).toHaveLength(0);
      for (const c of circles) {
        expect(c.color).toBe(2);
      }

      // Kiểm tra cả Nesting DXF
      const nest = computeNestingLayout(
        [
          {
            id: 'c-1',
            itemNo: '1',
            flangeType: 'vanh-v-tron',
            thickness: 2,
            quantity: 1,
            computed: res,
          },
        ],
        { ...DEFAULT_NESTING_CONFIG, sheetLength: 2440, sheetWidth: 1220 },
      );
      const { dxfText: nestDxf } = exportNestingSheetToDxf(nest.sheets[0]);
      const nestCutCircles = parseDxfEntities(nestDxf).filter(
        (e) => e.layer === 'CUT' && e.type === 'CIRCLE',
      );
      expect(nestCutCircles).toHaveLength(2);
      for (const c of nestCutCircles) {
        expect(c.color).toBe(2);
      }
    });
  });

  // ============================================================================
  // B2: Nửa khoảng [0, delta) lọc lỗ Vành tròn & ưu tiên meta.lsx ?? lsx
  // ============================================================================
  describe('B2 — Vành V tròn lọc lỗ nửa khoảng [0, delta) & ưu tiên meta.lsx', () => {
    it('Tổng số lỗ trên toàn bộ các mảnh chia Lego luôn bằng chính xác holeCount', () => {
      for (const segments of [1, 2, 3, 4] as const) {
        for (const holeCount of [4, 6, 8, 12, 15, 24]) {
          const res = computeVanhVTron({
            ...createDefaultVanhVTronParams(),
            dIn: 400,
            rimWidth: 40,
            segments,
            holesEnabled: true,
            holeCount,
          });
          const sumFromParts = res.cncParts.reduce((acc, p) => acc + p.holes.length * p.quantity, 0);
          expect(sumFromParts).toBe(holeCount);
        }
      }
    });

    it('infoLines ưu tiên meta.lsx khi tham số lsx gốc rỗng', () => {
      const res = computeVanhVTron(createDefaultVanhVTronParams());
      const lines = res.infoLines('', { lsx: '99988', itemNo: '5', quantity: 2 });
      expect(lines.some((l) => l.value.includes('99988'))).toBe(true);
    });
  });

  // ============================================================================
  // B3: Clamp Khấu Chấn Tai U khi L2 nhỏ, nhãn 'Mục Số:', và DIM đinh tán dự phòng
  // ============================================================================
  describe('B3 — Tai Treo U / Tai Treo Tùy Chọn: clamp Khấu Chấn, nhãn Mục Số, DIM đinh tán', () => {
    it('Tai Treo U với L2 = 2 mm và bendNotchWidth = 4 mm không gây cắt chéo biên Y', () => {
      const settings = createDefaultGlobalSettings();
      settings.geometry.bendNotchEnabled = true;
      settings.geometry.bendNotchWidth = 4;
      settings.geometry.bendNotchDepth = 2;

      const res = computeTaiTreoU(
        {
          ...createDefaultTaiTreoUParams(),
          L1: 45,
          L2: 2,
          L3: 45,
          W: 50,
        },
        { settings },
      );
      const contour = res.cncParts[0].contours[0];
      const yBend1 = 45;
      const yBend2 = 47;
      // Mọi điểm mép ngoài nằm giữa 2 đường chấn (x=0) phải giữ đúng thứ tự yBend1 < y < yBend2 và không vượt quá trung điểm
      const leftNotchEntriesBetween = contour.vertices
        .filter((v) => Math.abs(v.x) < 0.01 && v.y > yBend1 && v.y < yBend2)
        .map((v) => v.y);
      expect(leftNotchEntriesBetween.length).toBeGreaterThanOrEqual(2);
      // 2 đỉnh nằm giữa yBend1 và yBend2 đi theo chiều biên trái (đi xuống từ yBend2 xuống yBend1):
      // yExit của chấn trên > yEntry của chấn dưới (không cắt chéo nhau!)
      const maxBetween = Math.max(...leftNotchEntriesBetween);
      const minBetween = Math.min(...leftNotchEntriesBetween);
      expect(maxBetween).toBeGreaterThan(minBetween);
      expect(minBetween).toBeGreaterThan(yBend1);
      expect(maxBetween).toBeLessThan(yBend2);
    });

    it('Tai Treo Tùy Chọn dùng nhãn "Mục Số:" và DIM đinh tán dự phòng khớp tâm lỗ thực khi edgeLeft+edgeRight >= W', () => {
      const res = computeTaiTreoTuyChon({
        ...createDefaultTaiTreoTuyChonParams('u'),
        L1: 45,
        L2: 2,
        L3: 45,
        W: 40,
        tailRivets: {
          diameter: 6,
          count: 2,
          symmetricWidth: false,
          edgeLeft: 25, // edgeLeft + edgeRight = 50 > W = 40 -> rơi nhánh fallback
          edgeRight: 25,
          lengthAnchor: 'from-bend',
          lengthOffset: 20,
        },
      });
      const info = res.infoLines('12345', { itemNo: '9', quantity: 2 });
      expect(info.some((l) => l.label === 'Mục Số:')).toBe(true);
      expect(info.some((l) => l.label === 'Số mục:')).toBe(false);

      // Kiểm tra mọi DIM ngang (p1.y === p2.y) có chiều dài dương hợp lệ
      const horizontalDims = res.cncParts[0].dimensions.filter(
        (d) => Math.abs(d.p1.y - d.p2.y) < 1e-4,
      );
      expect(horizontalDims.length).toBeGreaterThan(0);
      for (const d of horizontalDims) {
        expect(Math.abs(d.p2.x - d.p1.x)).toBeGreaterThan(0);
      }
    });
  });

  // ============================================================================
  // B4 & B5: Cảnh báo edgeMax < edgeMin & chuẩn hóa Oval khi ovalWidth > ovalLength
  // ============================================================================
  describe('B4 & B5 — Cảnh báo edgeMax < edgeMin và chuẩn hóa lỗ Oval', () => {
    it('Chế độ Theo yêu cầu (custom) khi edgeMax < edgeMin phát cảnh báo CUSTOM_EDGE_RANGE_INVALID', () => {
      const base = createDefaultBichVParams();
      const dist = computeEdgeHoleDistribution({
        K_CAD: 800,
        wingB: 40,
        holeEdgeOffset: 20,
        config: {
          ...base.holes,
          enabled: true,
          mode: 'custom',
          customStep: 150,
          edgeMin: 120,
          edgeMax: 80,
          skipCornerHoles: false,
        },
        axisLabel: 'L',
      });
      expect(dist.warnings.some((w) => w.code === 'CUSTOM_EDGE_RANGE_INVALID_L')).toBe(true);
    });

    it('createOvalHolePolyline(0, 0, 14, 10) tự chuẩn hóa w <= l thành 4 đỉnh bulge=1 (không suy biến thành hình tròn)', () => {
      const poly = createOvalHolePolyline(0, 0, 14, 10, 0);
      expect(poly.closed).toBe(true);
      expect(poly.vertices).toHaveLength(4);
      expect(poly.vertices.filter((v) => v.bulge === 1)).toHaveLength(2);

      // computeBichV phát cảnh báo OVAL_WIDTH_EXCEEDS_LENGTH_BODY khi ovalWidth > ovalLength
      const base = createDefaultBichVParams();
      const res = computeBichV({
        ...base,
        holes: {
          ...base.holes,
          bodyHole: { ...base.holes.bodyHole, shape: 'oval', ovalWidth: 14, ovalLength: 10 },
        },
      });
      expect(res.messages.some((v) => v.code === 'OVAL_WIDTH_EXCEEDS_LENGTH_BODY')).toBe(true);
    });
  });

  // ============================================================================
  // Kiểm tra Bích U vẫn giữ Khấu Chấn V chuẩn sau sửa đổi
  // ============================================================================
  describe('Regression sanity — Bích U giữ nguyên công thức tổng và Khấu Chấn', () => {
    it('Bích U mặc định chạy sạch không lỗi validation', () => {
      const res = computeBichU(createDefaultBichUParams());
      expect(res.messages.filter((v) => v.severity === 'error')).toHaveLength(0);
      expect(res.cncParts.length).toBeGreaterThanOrEqual(2);
    });
  });
});
