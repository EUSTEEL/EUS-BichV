import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  exportBatchToDxf,
  exportNestingSheetToDxf,
  exportNestingToZip,
  exportSingleItemToDxf,
} from '../src/core/dxfExporter';
import {
  createDefaultGlobalSettings,
  normalizeGlobalSettings,
} from '../src/core/globalSettings';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import {
  computeTaiTreoTuyChon,
  createDefaultTaiTreoTuyChonParams,
} from '../src/flanges/tai-treo-tuy-chon/calculator';
import {
  computeTaiTreoU,
  createDefaultTaiTreoUParams,
} from '../src/flanges/tai-treo-u/calculator';
import {
  computeTaiTreoV,
  createDefaultTaiTreoVParams,
} from '../src/flanges/tai-treo-v/calculator';
import {
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

interface ParsedDxfEntity {
  type: string;
  layer: string;
  color?: string;
  pairs: Array<[string, string]>;
}

function parseDxfEntities(dxfText: string): ParsedDxfEntity[] {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length - 1) {
    if (lines[i].trim() === '2' && lines[i + 1].trim() === 'ENTITIES') {
      i += 2;
      break;
    }
    i += 2;
  }

  const entities: ParsedDxfEntity[] = [];
  let current: ParsedDxfEntity | null = null;
  while (i < lines.length - 1) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    i += 2;
    if (code === '0') {
      if (current) entities.push(current);
      if (val === 'ENDSEC') break;
      current = { type: val, layer: '', pairs: [] };
    } else if (current) {
      current.pairs.push([code, val]);
      if (code === '8' && current.layer === '') current.layer = val;
      if (code === '62') current.color = val;
    }
  }
  return entities;
}

function parseDxfLayerColors(dxfText: string): Map<string, string> {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  const layers = new Map<string, string>();
  let inLayerRecord = false;
  let layerName = '';
  let layerColor = '';

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0' && val === 'LAYER') {
      if (inLayerRecord && layerName) layers.set(layerName, layerColor);
      inLayerRecord = true;
      layerName = '';
      layerColor = '';
      continue;
    }
    if (inLayerRecord && code === '0') {
      if (layerName) layers.set(layerName, layerColor);
      inLayerRecord = false;
      continue;
    }
    if (inLayerRecord) {
      if (code === '2') layerName = val;
      if (code === '62') layerColor = val;
    }
  }
  return layers;
}

function hasAnyGroup62EqualTo(dxfText: string, colorCode: string): boolean {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i].trim() === '62' && lines[i + 1].trim() === colorCode) {
      return true;
    }
  }
  return false;
}

function getEntityNumberPair(ent: ParsedDxfEntity, groupCode: string): number | null {
  const found = ent.pairs.find(([c]) => c === groupCode);
  return found ? Number(found[1]) : null;
}

describe('Sửa 2 lỗi DXF Bodor Thinker 3.0 (ACI 2 & CIRCLE / Oval LWPOLYLINE)', () => {
  it('Lỗi 1: Layer CUT & 100% entity CUT dùng màu Vàng ACI 2 (62=2), tuyệt đối không tồn tại 62=4 & tự migrate localStorage cut=4 -> 2', async () => {
    // 1a. Tự migrate localStorage cũ đang lưu cut === 4 hoặc cutColor === 4 sang 2
    const migratedFromDxfColors = normalizeGlobalSettings({
      output: { dxfColors: { cut: 4, mark: 1, sheet: 8 } },
    });
    expect(migratedFromDxfColors.output.dxfColors.cut).toBe(2);

    const migratedFromLegacyCutColor = normalizeGlobalSettings({
      output: { cutColor: 4 },
    });
    expect(migratedFromLegacyCutColor.output.dxfColors.cut).toBe(2);

    const migratedRootLegacy = normalizeGlobalSettings({ cutColor: 4 });
    expect(migratedRootLegacy.output.dxfColors.cut).toBe(2);

    // 1b. DXF đơn (cả có DIM và không DIM, kể cả khi cố tình truyền colors.cut = 4)
    const vParams = createDefaultBichVParams();
    vParams.rivet = { mode: 'rivet', diameter: 4, maxStep: 100 };
    const vRes = computeBichV(vParams, { itemNo: '1' });

    const singleWithDim = exportSingleItemToDxf(vRes, {
      includeDim: true,
      includeMark: false,
      colors: { cut: 4, mark: 1, sheet: 8 },
    });
    expect(parseDxfLayerColors(singleWithDim).get('0')).toBe('2');
    expect(parseDxfLayerColors(singleWithDim).has('CUT')).toBe(false);
    expect(hasAnyGroup62EqualTo(singleWithDim, '4')).toBe(false);
    const singleCutEnts = parseDxfEntities(singleWithDim).filter((e) => e.layer === '0');
    expect(singleCutEnts.length).toBeGreaterThan(8);
    expect(singleCutEnts.every((e) => e.color === '2')).toBe(true);

    const singleNoDim = exportSingleItemToDxf(vRes, {
      includeDim: false,
      includeMark: false,
      colors: { cut: 4 },
    });
    expect(parseDxfLayerColors(singleNoDim).get('0')).toBe('2');
    expect(parseDxfLayerColors(singleNoDim).has('CUT')).toBe(false);
    expect(parseDxfLayerColors(singleNoDim).has('DIM')).toBe(false);
    expect(hasAnyGroup62EqualTo(singleNoDim, '4')).toBe(false);

    // 1c. DXF gộp batch
    const batchDxf = exportBatchToDxf([{ itemNo: '1', result: vRes }], {
      includeDim: true,
      includeMark: false,
      colors: { cut: 4 },
    });
    expect(parseDxfLayerColors(batchDxf).get('0')).toBe('2');
    expect(parseDxfLayerColors(batchDxf).has('CUT')).toBe(false);
    expect(hasAnyGroup62EqualTo(batchDxf, '4')).toBe(false);

    // 1d. DXF tấm trải phôi Nesting & gói .ZIP (cả coEdge = false và true)
    const nesting = computeNestingLayout(
      [
        {
          id: 'b1',
          lsx: '10099',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 2,
          computed: vRes,
        },
      ],
      { ...DEFAULT_NESTING_CONFIG, coEdge: true, rotationMode: 'smart', smartRotate: true },
    );
    expect(nesting.sheets.length).toBeGreaterThanOrEqual(1);

    for (const coEdge of [false, true]) {
      const { dxfText } = exportNestingSheetToDxf(nesting.sheets[0], coEdge, { cut: 4 });
      expect(parseDxfLayerColors(dxfText).get('0')).toBe('2');
      expect(parseDxfLayerColors(dxfText).has('CUT')).toBe(false);
      expect(hasAnyGroup62EqualTo(dxfText, '4')).toBe(false);
      const cutEnts = parseDxfEntities(dxfText).filter((e) => e.layer === '0');
      expect(cutEnts.length).toBeGreaterThan(0);
      expect(cutEnts.every((e) => e.color === '2')).toBe(true);
    }

    const { zipUint8Array, fileNames } = await exportNestingToZip(
      '10099',
      nesting,
      new Date(2026, 11, 15),
      { cut: 4 },
    );
    const loadedZip = await JSZip.loadAsync(zipUint8Array);
    for (const fn of fileNames) {
      const txt = await loadedZip.file(fn)!.async('string');
      expect(parseDxfLayerColors(txt).get('0')).toBe('2');
      expect(parseDxfLayerColors(txt).has('CUT')).toBe(false);
      expect(hasAnyGroup62EqualTo(txt, '4')).toBe(false);
      const cutEnts = parseDxfEntities(txt).filter((e) => e.layer === '0');
      expect(cutEnts.every((e) => e.color === '2')).toBe(true);
    }
  });

  it('Lỗi 2: 100% lỗ tròn (bulong Tròn, đinh tán Ø4, Vành V tròn, Tai Treo, kể cả khi xoay Nesting) xuất đúng 1 entity CIRCLE; mọi lỗ Oval xuất 4 entity LINE→ARC→LINE→ARC CCW (0 LWPOLYLINE)', () => {
    const settings = createDefaultGlobalSettings();

    // 2a. Bích V lỗ bulong Tròn Ø12 + đinh tán Ø4 -> tất cả lỗ là CIRCLE (r=6 và r=2)
    const vRound = createDefaultBichVParams();
    vRound.holes.bodyHole = {
      shape: 'round',
      diameter: 12,
      ovalWidth: 10,
      ovalLength: 14,
      ovalOrientation: 'along',
    };
    vRound.holes.cornerHole = { ...vRound.holes.bodyHole };
    vRound.rivet = { mode: 'rivet', diameter: 4, maxStep: 100 };
    const resVRound = computeBichV(vRound, { itemNo: '1', settings });

    const dxfVRound = exportSingleItemToDxf(resVRound, { includeDim: false, includeMark: false });
    const cutVRound = parseDxfEntities(dxfVRound).filter((e) => e.layer === '0');
    const circlesVRound = cutVRound.filter((e) => e.type === 'CIRCLE');
    const lwpsVRound = cutVRound.filter((e) => e.type === 'LWPOLYLINE');

    // 4 thanh biên phôi là LWPOLYLINE, toàn bộ lỗ (bulong + đinh tán) là CIRCLE
    expect(lwpsVRound).toHaveLength(4);
    expect(circlesVRound).toHaveLength(
      resVRound.summary.totalBoltHoles + resVRound.summary.totalRivetHoles,
    );
    expect(circlesVRound.filter((c) => Math.abs((getEntityNumberPair(c, '40') ?? 0) - 6) < 1e-4)).toHaveLength(
      resVRound.summary.totalBoltHoles,
    );
    expect(circlesVRound.filter((c) => Math.abs((getEntityNumberPair(c, '40') ?? 0) - 2) < 1e-4)).toHaveLength(
      resVRound.summary.totalRivetHoles,
    );
    expect(circlesVRound.every((c) => c.color === '2')).toBe(true);

    // 2b. Bích V lỗ Oval 10×14 + đinh tán Ø4 -> mỗi lỗ Oval xuất đúng 2 LINE + 2 ARC (0 LWPOLYLINE), đinh tán xuất CIRCLE (r=2)
    const vOval = createDefaultBichVParams();
    vOval.rivet = { mode: 'rivet', diameter: 4, maxStep: 100 };
    const resVOval = computeBichV(vOval, { itemNo: '2', settings });
    const dxfVOval = exportSingleItemToDxf(resVOval, { includeDim: false, includeMark: false });
    const cutVOval = parseDxfEntities(dxfVOval).filter((e) => e.layer === '0');
    const circlesVOval = cutVOval.filter((e) => e.type === 'CIRCLE');
    const ovalLwps = cutVOval.filter(
      (e) =>
        e.type === 'LWPOLYLINE' &&
        e.pairs.some(([c, v]) => c === '42' && Math.abs(Number(v) - 1) < 1e-6),
    );
    const ovalLines = cutVOval.filter((e) => e.type === 'LINE');
    const ovalArcs = cutVOval.filter((e) => e.type === 'ARC');
    expect(circlesVOval).toHaveLength(resVOval.summary.totalRivetHoles);
    expect(ovalLwps).toHaveLength(0);
    expect(ovalLines).toHaveLength(resVOval.summary.totalBoltHoles * 2);
    expect(ovalArcs).toHaveLength(resVOval.summary.totalBoltHoles * 2);
    for (const a of ovalArcs) {
      expect(getEntityNumberPair(a, '40')).toBeCloseTo(5, 4);
      expect(a.color).toBe('2');
    }

    // 2c. Vành V tròn (3 mảnh Lego) lỗ Tròn Ø10 -> toàn bộ lỗ là CIRCLE (r=5)
    const ringRound = createDefaultVanhVTronParams();
    ringRound.segments = 3;
    ringRound.holeCount = 12;
    ringRound.holeSpec = {
      shape: 'round',
      diameter: 10,
      ovalWidth: 10,
      ovalLength: 14,
      circularOvalOrientation: 'tangential',
    };
    const resRingRound = computeVanhVTron(ringRound, { itemNo: '3', settings });
    const dxfRingRound = exportSingleItemToDxf(resRingRound, { includeDim: false, includeMark: false });
    const ringCircles = parseDxfEntities(dxfRingRound).filter(
      (e) => e.layer === '0' && e.type === 'CIRCLE',
    );
    expect(ringCircles).toHaveLength(12);
    expect(ringCircles.every((c) => Math.abs((getEntityNumberPair(c, '40') ?? 0) - 5) < 1e-4)).toBe(true);

    // 2d. Tai Treo V (lỗ Tròn Ø10), Tai Treo U (lỗ Oval 11×15 -> 2 LINE + 2 ARC), Tai Treo tùy chọn (Oval 11×15 + 2 đinh tán Ø6)
    const taiV = createDefaultTaiTreoVParams();
    taiV.holeSpec = { shape: 'round', diameter: 10, ovalWidth: 11, ovalLength: 15 };
    const resTaiV = computeTaiTreoV(taiV, { settings });
    const taiVCircles = parseDxfEntities(
      exportSingleItemToDxf(resTaiV, { includeDim: false, includeMark: false }),
    ).filter((e) => e.layer === '0' && e.type === 'CIRCLE');
    expect(taiVCircles).toHaveLength(1);
    expect(getEntityNumberPair(taiVCircles[0], '40')).toBeCloseTo(5, 4);

    const resTaiU = computeTaiTreoU(createDefaultTaiTreoUParams(), { settings });
    const taiUEnts = parseDxfEntities(
      exportSingleItemToDxf(resTaiU, { includeDim: false, includeMark: false }),
    ).filter((e) => e.layer === '0');
    expect(taiUEnts.filter((e) => e.type === 'CIRCLE')).toHaveLength(0);
    expect(taiUEnts.filter((e) => e.type === 'LINE')).toHaveLength(2);
    expect(taiUEnts.filter((e) => e.type === 'ARC')).toHaveLength(2);
    expect(taiUEnts.filter((e) => e.type === 'LWPOLYLINE')).toHaveLength(1); // chỉ biên ngoài Tai U

    const resTaiCustom = computeTaiTreoTuyChon(createDefaultTaiTreoTuyChonParams(), { settings });
    const taiCustomEnts = parseDxfEntities(
      exportSingleItemToDxf(resTaiCustom, { includeDim: false, includeMark: false }),
    ).filter((e) => e.layer === '0');
    const taiCustomCircles = taiCustomEnts.filter((e) => e.type === 'CIRCLE');
    expect(taiCustomCircles).toHaveLength(2); // 2 lỗ đinh tán Ø6 -> r=3
    expect(taiCustomCircles.every((c) => Math.abs((getEntityNumberPair(c, '40') ?? 0) - 3) < 1e-4)).toBe(true);

    // 2e. Nesting có xoay tấm 90° & Smart Rotate -> 100% lỗ tròn vẫn xuất đúng CIRCLE
    const nestingRot = computeNestingLayout(
      [
        {
          id: 'n-v',
          lsx: '10100',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          computed: resVRound,
        },
        {
          id: 'n-ring',
          lsx: '10100',
          itemNo: '3',
          flangeType: 'vanh-v-tron',
          thickness: 2,
          quantity: 1,
          computed: resRingRound,
        },
        {
          id: 'n-tai',
          lsx: '10100',
          itemNo: '4',
          flangeType: 'tai-treo-tuy-chon',
          thickness: 2,
          quantity: 1,
          computed: resTaiCustom,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        rotationMode: '90',
        smartRotate: false,
        coEdge: false,
      },
    );
    const expectedTotalCircles =
      resVRound.summary.totalBoltHoles + resVRound.summary.totalRivetHoles + 12 + 2;
    let actualTotalCircles = 0;
    for (const sh of nestingRot.sheets) {
      const { dxfText } = exportNestingSheetToDxf(sh, false);
      const ents = parseDxfEntities(dxfText).filter((e) => e.layer === '0');
      const circles = ents.filter((e) => e.type === 'CIRCLE');
      actualTotalCircles += circles.length;
      // Không có bất kỳ LWPOLYLINE 2 đỉnh bulge=1 nào còn sót lại
      const legacyTwoVertCircles = ents.filter(
        (e) =>
          e.type === 'LWPOLYLINE' &&
          getEntityNumberPair(e, '90') === 2 &&
          e.pairs.some(([c, v]) => c === '42' && Math.abs(Math.abs(Number(v)) - 1) < 1e-6),
      );
      expect(legacyTwoVertCircles).toHaveLength(0);
    }
    expect(actualTotalCircles).toBe(expectedTotalCircles);
  });
});
