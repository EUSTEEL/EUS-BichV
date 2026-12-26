import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  buildNestingSheetDxfPreviewData,
  buildSheetCutPlan,
  exportBatchToDxf,
  exportNestingSheetToDxf,
  exportNestingToZip,
  exportSingleItemToDxf,
} from '../src/core/dxfExporter';
import {
  computeSheetRemnantPlan,
  createOvalHolePolyline,
  extractOvalSlotFromPolyline,
  rotatePolylineDeg,
  translatePolyline,
} from '../src/core/geometry2d';
import {
  createDefaultGlobalSettings,
  createNestingConfigFromSettings,
  DEFAULT_GLOBAL_SETTINGS,
  normalizeGlobalSettings,
} from '../src/core/globalSettings';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { exportNestingPdfArrayBuffer } from '../src/core/pdfExporter';
import type { NestedPartPlacement } from '../src/core/types';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import {
  computeBichVTuyChon,
  createDefaultBichVTuyChonParams,
} from '../src/flanges/bich-v-tuy-chon/calculator';
import {
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

interface ParsedEntity {
  index: number;
  type: string;
  layer: string;
  color: string | null;
  trueColor: string | null;
  pairs: Array<[string, string]>;
}

function parseDxfEntities(dxfText: string): ParsedEntity[] {
  const lines = dxfText.split(/\r?\n/);
  const entIdx = lines.findIndex((l, i) => l.trim() === 'ENTITIES' && lines[i - 1]?.trim() === '2');
  if (entIdx < 0) return [];
  const endIdx = lines.findIndex(
    (l, i) => i > entIdx && l.trim() === 'ENDSEC' && lines[i - 1]?.trim() === '0',
  );
  const slice = lines.slice(entIdx + 1, endIdx > entIdx ? endIdx - 1 : lines.length);

  const entities: ParsedEntity[] = [];
  let cur: ParsedEntity | null = null;
  for (let i = 0; i + 1 < slice.length; i += 2) {
    const code = slice[i].trim();
    const val = slice[i + 1].trim();
    if (code === '0') {
      if (cur) entities.push(cur);
      cur = {
        index: entities.length,
        type: val,
        layer: '',
        color: null,
        trueColor: null,
        pairs: [],
      };
    } else if (cur) {
      cur.pairs.push([code, val]);
      if (code === '8') cur.layer = val;
      if (code === '62') cur.color = val;
      if (code === '420') cur.trueColor = val;
    }
  }
  if (cur) entities.push(cur);
  return entities;
}

function getNumPair(ent: ParsedEntity, code: string): number {
  const found = ent.pairs.find(([c]) => c === code);
  return found ? Number(found[1]) : NaN;
}

function getEntityXRange(ent: ParsedEntity): { minX: number; maxX: number; minY: number; maxY: number } {
  if (ent.type === 'LINE') {
    const x1 = getNumPair(ent, '10');
    const y1 = getNumPair(ent, '20');
    const x2 = getNumPair(ent, '11');
    const y2 = getNumPair(ent, '21');
    return {
      minX: Math.min(x1, x2),
      maxX: Math.max(x1, x2),
      minY: Math.min(y1, y2),
      maxY: Math.max(y1, y2),
    };
  }
  if (ent.type === 'CIRCLE' || ent.type === 'ARC') {
    const cx = getNumPair(ent, '10');
    const cy = getNumPair(ent, '20');
    const r = getNumPair(ent, '40');
    return { minX: cx - r, maxX: cx + r, minY: cy - r, maxY: cy + r };
  }
  const xs = ent.pairs.filter(([c]) => c === '10').map(([, v]) => Number(v));
  const ys = ent.pairs.filter(([c]) => c === '20').map(([, v]) => Number(v));
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

function parseLayerRecords(dxfText: string): Array<{
  name: string;
  color: string | null;
  trueColor: string | null;
  has390: boolean;
  pairs: Array<[string, string]>;
}> {
  const lines = dxfText.split(/\r?\n/);
  const tabIdx = lines.findIndex((l, i) => l.trim() === 'LAYER' && lines[i - 1]?.trim() === '2');
  if (tabIdx < 0) return [];
  const endIdx = lines.findIndex(
    (l, i) => i > tabIdx && l.trim() === 'ENDTAB' && lines[i - 1]?.trim() === '0',
  );
  const slice = lines.slice(tabIdx + 1, endIdx > tabIdx ? endIdx - 1 : lines.length);

  const records: Array<{
    name: string;
    color: string | null;
    trueColor: string | null;
    has390: boolean;
    pairs: Array<[string, string]>;
  }> = [];
  let cur: (typeof records)[number] | null = null;

  for (let i = 0; i + 1 < slice.length; i += 2) {
    const code = slice[i].trim();
    const val = slice[i + 1].trim();
    if (code === '0' && val === 'LAYER') {
      if (cur) records.push(cur);
      cur = { name: '', color: null, trueColor: null, has390: false, pairs: [] };
    } else if (cur) {
      cur.pairs.push([code, val]);
      if (code === '2') cur.name = val;
      if (code === '62') cur.color = val;
      if (code === '420') cur.trueColor = val;
      if (code === '390') cur.has390 = true;
    }
  }
  if (cur) records.push(cur);
  return records;
}

/** Đọc mã nhóm 70 (tổng số bản ghi bảng LAYER) trong header AcDbSymbolTable */
function parseLayerTableHeaderCount(dxfText: string): number | null {
  const lines = dxfText.split(/\r?\n/);
  let inLayerTable = false;
  let seenSymbolTable = false;
  for (let i = 0; i < lines.length - 1; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0' && val === 'TABLE') {
      if (lines[i + 2]?.trim() === '2' && lines[i + 3]?.trim() === 'LAYER') {
        inLayerTable = true;
        seenSymbolTable = false;
      }
      continue;
    }
    if (!inLayerTable) continue;
    if (code === '0' && (val === 'LAYER' || val === 'ENDTAB')) break;
    if (code === '100' && val === 'AcDbSymbolTable') {
      seenSymbolTable = true;
      continue;
    }
    if (seenSymbolTable && code === '70') {
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

interface ParsedBlockRecord {
  name: string;
  handle: string;
  ownerHandle: string;
}

/** Đọc bảng TABLES -> BLOCK_RECORD (kèm header count mã 70) */
function parseBlockRecords(dxfText: string): {
  headerCount: number | null;
  records: ParsedBlockRecord[];
} {
  const lines = dxfText.split(/\r?\n/);
  const tabIdx = lines.findIndex(
    (l, i) => l.trim() === 'BLOCK_RECORD' && lines[i - 1]?.trim() === '2' && lines[i - 2]?.trim() === 'TABLE',
  );
  if (tabIdx < 0) return { headerCount: null, records: [] };
  const endIdx = lines.findIndex(
    (l, i) => i > tabIdx && l.trim() === 'ENDTAB' && lines[i - 1]?.trim() === '0',
  );
  const slice = lines.slice(tabIdx + 1, endIdx > tabIdx ? endIdx - 1 : lines.length);

  let headerCount: number | null = null;
  let seenSymbolTable = false;
  const records: ParsedBlockRecord[] = [];
  let cur: ParsedBlockRecord | null = null;

  for (let i = 0; i + 1 < slice.length; i += 2) {
    const code = slice[i].trim();
    const val = slice[i + 1].trim();
    if (code === '0' && val === 'BLOCK_RECORD') {
      if (cur) records.push(cur);
      cur = { name: '', handle: '', ownerHandle: '' };
      continue;
    }
    if (!cur) {
      if (code === '100' && val === 'AcDbSymbolTable') seenSymbolTable = true;
      else if (seenSymbolTable && code === '70') {
        const n = Number(val);
        if (Number.isFinite(n)) headerCount = n;
      }
      continue;
    }
    if (code === '2') cur.name = val;
    if (code === '5') cur.handle = val;
    if (code === '330') cur.ownerHandle = val;
  }
  if (cur) records.push(cur);
  return { headerCount, records };
}

interface ParsedBlockDef {
  name: string;
  name3: string;
  layer: string;
  ownerHandle: string;
  baseX: number;
  baseY: number;
  baseZ: number;
  hasEndBlk: boolean;
  endBlkLayer: string;
  entities: ParsedEntity[];
}

/** Đọc định nghĩa 1 BLOCK cụ thể trong section BLOCKS kèm toàn bộ entity theo đúng thứ tự bên trong */
function parseBlockDefinition(dxfText: string, blockName: string): ParsedBlockDef | null {
  const lines = dxfText.split(/\r?\n/);
  const secIdx = lines.findIndex((l, i) => l.trim() === 'BLOCKS' && lines[i - 1]?.trim() === '2');
  if (secIdx < 0) return null;
  const endSecIdx = lines.findIndex(
    (l, i) => i > secIdx && l.trim() === 'ENDSEC' && lines[i - 1]?.trim() === '0',
  );
  const slice = lines.slice(secIdx + 1, endSecIdx > secIdx ? endSecIdx - 1 : lines.length);

  let i = 0;
  while (i + 1 < slice.length) {
    if (slice[i].trim() !== '0' || slice[i + 1].trim() !== 'BLOCK') {
      i += 2;
      continue;
    }
    i += 2;
    const def: ParsedBlockDef = {
      name: '',
      name3: '',
      layer: '',
      ownerHandle: '',
      baseX: NaN,
      baseY: NaN,
      baseZ: NaN,
      hasEndBlk: false,
      endBlkLayer: '',
      entities: [],
    };
    while (i + 1 < slice.length && slice[i].trim() !== '0') {
      const code = slice[i].trim();
      const val = slice[i + 1].trim();
      if (code === '2') def.name = val;
      if (code === '3') def.name3 = val;
      if (code === '8') def.layer = val;
      if (code === '330') def.ownerHandle = val;
      if (code === '10') def.baseX = Number(val);
      if (code === '20') def.baseY = Number(val);
      if (code === '30') def.baseZ = Number(val);
      i += 2;
    }

    let cur: ParsedEntity | null = null;
    while (i + 1 < slice.length) {
      const code = slice[i].trim();
      const val = slice[i + 1].trim();
      if (code === '0' && val === 'ENDBLK') {
        if (cur) def.entities.push(cur);
        cur = null;
        def.hasEndBlk = true;
        i += 2;
        while (i + 1 < slice.length && slice[i].trim() !== '0') {
          if (slice[i].trim() === '8') def.endBlkLayer = slice[i + 1].trim();
          i += 2;
        }
        break;
      }
      if (code === '0') {
        if (cur) def.entities.push(cur);
        cur = {
          index: def.entities.length,
          type: val,
          layer: '',
          color: null,
          trueColor: null,
          pairs: [],
        };
      } else if (cur) {
        cur.pairs.push([code, val]);
        if (code === '8') cur.layer = val;
        if (code === '62') cur.color = val;
        if (code === '420') cur.trueColor = val;
      }
      i += 2;
    }
    if (def.name === blockName) return def;
  }
  return null;
}

/** Lấy danh sách entity cắt lớp '0' thực tế (từ block EUS_COEDGE_SHEET nếu bọc block, ngược lại từ ENTITIES) */
function getCutGeometryEntities(dxfText: string): ParsedEntity[] {
  const blk = parseBlockDefinition(dxfText, 'EUS_COEDGE_SHEET');
  if (blk) return blk.entities.filter((e) => e.layer === '0');
  return parseDxfEntities(dxfText).filter((e) => e.layer === '0');
}

/** Kiểm định cấu trúc DXF AC1021 mở sạch trên AutoCAD 2021 & Bodor Thinker 3.0 (Ô 1 Big Graph = Layer 0 Vàng) */
function assertValidAutoCad2021BodorDxf(
  dxfText: string,
  opts?: { expectSingleLayer0?: boolean; expectCoEdgeBlock?: boolean },
): void {
  // 1. Cấu trúc cặp (groupCode, value) hợp lệ toàn file, 0 mã TrueColor 420, kết thúc bằng 0 / EOF
  const rawLines = dxfText.split(/\r?\n/);
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop();
  expect(rawLines.length % 2).toBe(0);
  for (let i = 0; i < rawLines.length; i += 2) {
    const codeStr = rawLines[i].trim();
    expect(/^-?\d+$/.test(codeStr)).toBe(true);
    expect(codeStr).not.toBe('420');
  }
  expect(rawLines[rawLines.length - 2].trim()).toBe('0');
  expect(rawLines[rawLines.length - 1].trim()).toBe('EOF');

  // 2. HEADER chuẩn AC1021: $INSUNITS=4, $CLAYER=0, KHÔNG có $CECOLOR thừa
  expect(dxfText).toMatch(/\$ACADVER[\r\n]+\s*1[\r\n]+AC1021/);
  expect(dxfText).toMatch(/\$INSUNITS[\r\n]+\s*70[\r\n]+4/);
  expect(dxfText).toMatch(/\$CLAYER[\r\n]+\s*8[\r\n]+0(?:\r?\n|$)/);
  expect(dxfText).not.toContain('$CECOLOR');

  // 3. Bảng LAYER: lớp #1 bắt buộc là lớp '0' màu 62=2 (Vàng Ô 1 Big Graph), 0 CUT, 0 SHEET, đủ 390, 0 mã 420
  const layers = parseLayerRecords(dxfText);
  expect(layers.length).toBeGreaterThanOrEqual(1);
  expect(layers[0].name).toBe('0');
  expect(layers[0].color).toBe('2');
  expect(layers[0].has390).toBe(true);
  expect(layers[0].trueColor).toBeNull();
  expect(layers.some((l) => l.name === 'CUT')).toBe(false);
  expect(layers.some((l) => l.name === 'SHEET')).toBe(false);
  if (opts?.expectSingleLayer0) {
    expect(layers).toHaveLength(1);
    expect(parseLayerTableHeaderCount(dxfText)).toBe(1);
  }
  for (const l of layers) {
    expect(l.has390).toBe(true);
    expect(l.trueColor).toBeNull();
  }

  // 4. ENTITIES & BLOCKS: 0 CUT, 0 SHEET, 0 ACI 4 (Cyan), 0 mã 420 thừa, 100% đường cắt trên lớp '0' có 62=2 (Vàng)
  const ents = parseDxfEntities(dxfText);
  expect(ents.some((e) => e.layer === 'CUT')).toBe(false);
  expect(ents.some((e) => e.layer === 'SHEET')).toBe(false);
  expect(ents.some((e) => e.color === '4')).toBe(false);
  expect(ents.some((e) => e.trueColor !== null)).toBe(false);

  const blockRecs = parseBlockRecords(dxfText);
  expect(blockRecs.headerCount).toBe(blockRecs.records.length);

  if (opts?.expectCoEdgeBlock === true) {
    const rec = blockRecs.records.find((r) => r.name === 'EUS_COEDGE_SHEET');
    expect(rec).toBeDefined();
    const blk = parseBlockDefinition(dxfText, 'EUS_COEDGE_SHEET');
    expect(blk).not.toBeNull();
    expect(blk!.name3).toBe('EUS_COEDGE_SHEET');
    expect(blk!.layer).toBe('0');
    expect(blk!.ownerHandle).toBe(rec!.handle);
    expect(blk!.baseX).toBe(0);
    expect(blk!.baseY).toBe(0);
    expect(blk!.baseZ).toBe(0);
    expect(blk!.hasEndBlk).toBe(true);
    expect(blk!.entities.length).toBeGreaterThan(0);
    for (const e of blk!.entities) {
      expect(e.layer).toBe('0');
      expect(e.color).toBe('2');
      expect(e.trueColor).toBeNull();
    }

    const inserts = ents.filter((e) => e.type === 'INSERT');
    expect(inserts).toHaveLength(1);
    expect(inserts[0].layer).toBe('0');
    expect(inserts[0].color).toBe('2');
    expect(inserts[0].pairs.find(([c]) => c === '2')?.[1]).toBe('EUS_COEDGE_SHEET');
    expect(getNumPair(inserts[0], '10')).toBe(0);
    expect(getNumPair(inserts[0], '20')).toBe(0);
    expect(getNumPair(inserts[0], '30')).toBe(0);
    // Không có entity hình học cắt lớp '0' nào bị rớt ra ngoài Model_Space ngoài 1 INSERT duy nhất
    expect(ents.filter((e) => e.layer === '0')).toHaveLength(1);
  } else {
    if (opts?.expectCoEdgeBlock === false) {
      expect(blockRecs.records.some((r) => r.name === 'EUS_COEDGE_SHEET')).toBe(false);
      expect(parseBlockDefinition(dxfText, 'EUS_COEDGE_SHEET')).toBeNull();
      expect(ents.some((e) => e.type === 'INSERT')).toBe(false);
    }
    const cutEnts = ents.filter((e) => e.layer === '0');
    expect(cutEnts.length).toBeGreaterThan(0);
    for (const e of cutEnts) {
      expect(e.color).toBe('2');
      expect(e.trueColor).toBeNull();
    }
  }
}

describe('Khóa TDD 4 hạng mục — AutoCAD 2021 AC1021, Cắt gọn theo cột/thanh, Tự tối ưu Dưới-Trái & Tôn thừa X_end / Tôn cuộn', () => {
  it('[1] Vá lỗi AutoCAD 2021: giữ nguyên mã 390 trong LAYER, bỏ 420 & $CECOLOR, ghi thẳng lên Layer 0 Vàng ACI 2, 0 CUT, 0 SHEET, CIRCLE/Oval 2 LINE+2 ARC', async () => {
    const settings = createDefaultGlobalSettings();
    const vRes = computeBichV(createDefaultBichVParams(), { itemNo: '1', settings });

    assertValidAutoCad2021BodorDxf(
      exportSingleItemToDxf(vRes, { includeDim: false, includeMark: false }),
      { expectSingleLayer0: true, expectCoEdgeBlock: false },
    );
    assertValidAutoCad2021BodorDxf(
      exportBatchToDxf([{ itemNo: '1', result: vRes }], { includeDim: false, includeMark: false }),
      { expectSingleLayer0: true, expectCoEdgeBlock: false },
    );

    const nesting = computeNestingLayout(
      [
        {
          id: 'i1',
          lsx: '10200',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 2,
          computed: vRes,
        },
      ],
      { ...DEFAULT_NESTING_CONFIG, coEdge: false, remnantCutEnabled: true },
    );

    for (const coEdge of [false, true]) {
      const { dxfText } = exportNestingSheetToDxf(nesting.sheets[0], coEdge);
      assertValidAutoCad2021BodorDxf(dxfText, {
        expectSingleLayer0: true,
        expectCoEdgeBlock: coEdge,
      });
    }

    const { zipUint8Array, fileNames } = await exportNestingToZip('10200', nesting);
    const zip = await JSZip.loadAsync(zipUint8Array);
    for (const fn of fileNames) {
      const text = await zip.file(fn)!.async('string');
      assertValidAutoCad2021BodorDxf(text, { expectSingleLayer0: true, expectCoEdgeBlock: false });
    }

    // Kiểm tra lỗ Oval nối khít < 1e-6 mm ở mọi góc xoay & Vành V tròn 1 mảnh xuất CIRCLE
    const baseOval = createOvalHolePolyline(125.5, 64.25, 10, 14, 0);
    for (const ang of [0, 45, 90, 135, 180, 270]) {
      const slot = extractOvalSlotFromPolyline(
        translatePolyline(rotatePolylineDeg(baseOval, ang), 33.7, 19.4),
      );
      expect(slot).not.toBeNull();
      const s = slot!;
      const arcPt = (c: { x: number; y: number }, r: number, deg: number) => ({
        x: c.x + r * Math.cos((deg * Math.PI) / 180),
        y: c.y + r * Math.sin((deg * Math.PI) / 180),
      });
      expect(Math.hypot(s.p1.x - arcPt(s.c1, s.radius, s.arc1StartDeg).x, s.p1.y - arcPt(s.c1, s.radius, s.arc1StartDeg).y)).toBeLessThan(1e-6);
      expect(Math.hypot(arcPt(s.c1, s.radius, s.arc1EndDeg).x - s.p2.x, arcPt(s.c1, s.radius, s.arc1EndDeg).y - s.p2.y)).toBeLessThan(1e-6);
      expect(Math.hypot(s.p3.x - arcPt(s.c2, s.radius, s.arc2StartDeg).x, s.p3.y - arcPt(s.c2, s.radius, s.arc2StartDeg).y)).toBeLessThan(1e-6);
      expect(Math.hypot(arcPt(s.c2, s.radius, s.arc2EndDeg).x - s.p0.x, arcPt(s.c2, s.radius, s.arc2EndDeg).y - s.p0.y)).toBeLessThan(1e-6);
    }

    const ringParams = createDefaultVanhVTronParams();
    ringParams.segments = 1;
    ringParams.holeCount = 8;
    ringParams.holeSpec = {
      shape: 'round',
      diameter: 10,
      ovalWidth: 10,
      ovalLength: 14,
      circularOvalOrientation: 'tangential',
    };
    const ringCut = parseDxfEntities(
      exportSingleItemToDxf(computeVanhVTron(ringParams), { includeDim: false, includeMark: false }),
    ).filter((e) => e.layer === '0');
    expect(ringCut.filter((e) => e.type === 'LWPOLYLINE')).toHaveLength(0);
    expect(ringCut.filter((e) => e.type === 'CIRCLE')).toHaveLength(10);
  });

  it('[2] Chu trình cắt gọn theo cột (Trái→Phải): trong mỗi cột cắt trọn bộ lỗ từng thanh (zíc-zắc Dưới→Lên), chia ngang trong cột không xuyên nhiều cột, rồi dứt trục Y chốt cột & gỡ UI Xem thứ tự cắt', () => {
    // 16 thanh (4 bộ × 4 thanh) kích thước 800×800 Quay Trong (L_CAD=797, cao 80mm) trên tấm 1200×3200
    // -> xếp thành ĐÚNG 2 cột: cột 1 [0..797] (15 thanh? lấy 2 bộ 150mm = 16 thanh -> cột 1: 8 thanh [0..797], cột 2: 8 thanh [797..1594])
    const p150 = createDefaultBichVTuyChonParams();
    p150.orientation = 'inward';
    p150.wingA = 75;
    p150.wingB = 75; // cao 150 mm -> 8 thanh vừa khít 1200 mm mỗi cột!
    p150.L = 800; // L_CAD = 797
    p150.W = 800; // cánh ôm = 793 (chữ T có ngàm vuông + Khấu Chấn V 1×2 mm)
    const res150 = computeBichVTuyChon(p150);

    const nesting = computeNestingLayout(
      [
        {
          id: 'two-cols',
          lsx: '10204',
          itemNo: '1',
          flangeType: 'bich-v-tuy-chon',
          thickness: 2,
          quantity: 4, // 16 thanh -> 2 cột × 8 thanh
          computed: res150,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 3200,
        margin: 0,
        gap: 0,
        coEdge: true,
        rotationMode: '0',
        smartRotate: false,
        remnantCutEnabled: true,
      },
    );

    expect(nesting.sheets).toHaveLength(1);
    const sheet = nesting.sheets[0];
    expect(sheet.placements).toHaveLength(16);

    const plan = buildSheetCutPlan(sheet, true);
    const { dxfText } = exportNestingSheetToDxf(sheet, true);
    assertValidAutoCad2021BodorDxf(dxfText, { expectSingleLayer0: true, expectCoEdgeBlock: true });

    // 2a. Không có bất kỳ đường ngang nào kéo xuyên qua 2 cột (chiều dài đường ngang <= 797 + 0.5 mm)
    const cutEnts = getCutGeometryEntities(dxfText);
    const col1RightX = 797;
    for (const ent of cutEnts) {
      if (ent.type === 'LINE') {
        const y1 = getNumPair(ent, '20');
        const y2 = getNumPair(ent, '21');
        if (Math.abs(y1 - y2) < 0.05) {
          const x1 = getNumPair(ent, '10');
          const x2 = getNumPair(ent, '11');
          const minX = Math.min(x1, x2);
          const maxX = Math.max(x1, x2);
          // Không kéo ngang từ bên trái ranh giới cột 1 (< 796) sang hẳn bên phải ranh giới cột 1 (> 798)
          expect(minX < col1RightX - 1 && maxX > col1RightX + 1).toBe(false);
        }
      }
    }

    // 2b. Chạy tuần tự theo cột: toàn bộ bước của cột 1 (lỗ + chia ngang + chốt trục Y tại x≈797)
    // phải nằm TRƯỚC toàn bộ lỗ của cột 2 (x > 798)!
    const col1YReleaseStepIdx = plan.cutSteps.findIndex(
      (s) => s.stage === 'y-release' && Math.abs(s.start.x - col1RightX) < 1,
    );
    const col2FirstHoleStepIdx = plan.cutSteps.findIndex(
      (s) => s.stage === 'hole' && s.start.x > col1RightX + 1,
    );
    expect(col1YReleaseStepIdx).toBeGreaterThan(0);
    expect(col2FirstHoleStepIdx).toBeGreaterThan(col1YReleaseStepIdx);

    // 2c. Trong cột 1: cắt trọn bộ lỗ của từng thanh một (từ Dưới → Lên, không nhảy xuyên nhiều thanh theo cột X)
    const col1HoleSteps = plan.cutSteps
      .slice(0, col1YReleaseStepIdx)
      .filter((s) => s.stage === 'hole');
    expect(col1HoleSteps.length).toBeGreaterThan(16);
    // Tọa độ Y của các lỗ trong cột 1 phải KHÔNG BAO GIỜ giảm mạnh (mọi lỗ cùng thanh gần Y nhau, thanh sau Y > thanh trước)
    let prevBarBandY = -Infinity;
    for (const hs of col1HoleSteps) {
      const barIdx = Math.floor(hs.start.y / 150);
      expect(barIdx).toBeGreaterThanOrEqual(prevBarBandY);
      prevBarBandY = barIdx;
    }
    // Kiểm tra zíc-zắc Trái ↔ Phải giữa thanh 0 và thanh 1 trong cột 1:
    const bar0Holes = col1HoleSteps.filter((h) => Math.floor(h.start.y / 150) === 0);
    const bar1Holes = col1HoleSteps.filter((h) => Math.floor(h.start.y / 150) === 1);
    expect(bar0Holes.length).toBeGreaterThanOrEqual(2);
    expect(bar1Holes.length).toBeGreaterThanOrEqual(2);
    const dir0 = bar0Holes[bar0Holes.length - 1].start.x - bar0Holes[0].start.x;
    const dir1 = bar1Holes[bar1Holes.length - 1].start.x - bar1Holes[0].start.x;
    expect(dir0 * dir1).toBeLessThan(0); // Thanh 0 đi Trái→Phải, thanh 1 đảo chiều Phải→Trái!

    // 2d. Giữ liền Khấu Chấn V 1×2 mm trên chuỗi dọc
    const chainsWithNotch = plan.orderedCoEdgeChains.filter(
      ({ poly }) => !poly.closed && poly.vertices.length >= 5,
    );
    expect(chainsWithNotch.length).toBeGreaterThan(0);

    // 2e. Gỡ hoàn toàn UI `Xem thứ tự cắt` khỏi NestingViewport & DxfPreviewModal
    const nestSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    const dxfModalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/DxfPreviewModal.tsx'),
      'utf8',
    );
    expect(nestSrc).not.toContain('Xem thứ tự cắt');
    expect(nestSrc).not.toContain('showCutOrder');
    expect(dxfModalSrc).not.toContain('Xem thứ tự cắt');
    expect(dxfModalSrc).not.toContain('showCutOrder');
  });

  it('[3] Bỏ chọn hướng thủ công trên UI & tự tối ưu dồn Dưới-Trái để mảng tôn thừa Trên-Phải vuông vắn nhất (ưu tiên cạnh ngắn lớn nhất)', () => {
    // 3a. UI không còn nút chọn hướng thủ công Trái → Phải / Dưới → Lên
    const nestSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    const settingsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/GlobalSettingsModal.tsx'),
      'utf8',
    );
    expect(nestSrc).not.toContain('Trái → Phải');
    expect(nestSrc).not.toContain('Dưới → Lên');
    expect(settingsSrc).not.toContain('Hướng xếp phôi mặc định');

    // 3b. Xếp khít 8 × 150 = 1200 mm trên khổ 1200 × 3200 (margin=0, gap=0) mà KHÔNG CẦN truyền packDirection='bottom-to-top':
    // Lõi tự chọn dồn cột về góc Dưới-Trái (X_end = 805 mm, tôn thừa 2395×1200 mm thay vì trải ngang 4 thanh dài 3220 phải sang tấm 2 hoặc để dải hẹp!)
    const customV = createDefaultBichVTuyChonParams();
    customV.wingA = 75;
    customV.wingB = 75;
    customV.L = 650;
    customV.W = 650;
    const res150 = computeBichVTuyChon(customV);

    const nesting = computeNestingLayout(
      [
        {
          id: 'auto-dir-1',
          lsx: '10202',
          itemNo: '1',
          flangeType: 'bich-v-tuy-chon',
          thickness: 2,
          quantity: 2, // 8 thanh 805×150 mm
          computed: res150,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 3200,
        margin: 0,
        gap: 0,
        coEdge: true,
        rotationMode: '0',
        smartRotate: false,
        packDirection: 'left-to-right', // Dù config cũ ghi left-to-right, lõi tự động tối ưu chọn dồn Dưới-Trái!
      },
    );

    expect(nesting.sheets).toHaveLength(1);
    const sh = nesting.sheets[0];
    expect(sh.placements).toHaveLength(8);
    // Dồn trọn 8 thanh vào 1 cột sát trái (X_end ≈ 805 mm, mảng tôn thừa vuông lớn bên phải ≈ 2395 × 1200 mm)
    const maxX = Math.max(...sh.placements.map((p) => p.x + p.placedWidth));
    expect(maxX).toBeLessThan(900);
    const rightRem = sh.remnantPlan?.remnants.find((r) => r.kind === 'right-main');
    expect(rightRem).toBeDefined();
    expect(Math.min(rightRem!.width, rightRem!.height)).toBeGreaterThanOrEqual(1199);

    // 3c. Trường hợp bậc thang 4 thanh dài + 4 thanh ngắn: mảng tôn thừa góc Trên-Phải phải vuông vắn (cạnh ngắn lớn hơn dải hẹp 150 mm)
    const pStep = createDefaultBichVTuyChonParams();
    pStep.orientation = 'inward';
    pStep.wingA = 75;
    pStep.wingB = 75;
    pStep.L = 1000; // 997 mm
    pStep.W = 500; // 493 mm
    const resStep = computeBichVTuyChon(pStep);
    const nestStep = computeNestingLayout(
      [
        {
          id: 'auto-step',
          lsx: '10203',
          itemNo: '1',
          flangeType: 'bich-v-tuy-chon',
          thickness: 2,
          quantity: 2,
          computed: resStep,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 3200,
        margin: 0,
        gap: 0,
        coEdge: true,
        rotationMode: '0',
        smartRotate: false,
      },
    );
    expect(nestStep.sheets).toHaveLength(1);
    const stepMaxX = Math.max(...nestStep.sheets[0].placements.map((p) => p.x + p.placedWidth));
    expect(stepMaxX).toBeLessThan(1050); // Dồn chặt về Dưới-Trái thay vì trải ngang ra ~2000-3000 mm
  });

  it('[4] Chuẩn hóa tôn thừa dừng đúng X_end (không kéo lố), bỏ khe hẹp < 100 mm & tôn cuộn >= 6000 mm luôn cắt đứt đứng X_end ở bước cuối DXF', () => {
    // Mặc định vẫn BẬT tách tôn thừa
    expect(DEFAULT_GLOBAL_SETTINGS.output.nestingRemnantCut).toBe(true);
    expect(DEFAULT_NESTING_CONFIG.remnantCutEnabled).toBe(true);
    expect(normalizeGlobalSettings(null).output.nestingRemnantCut).toBe(true);
    expect(createNestingConfigFromSettings(DEFAULT_GLOBAL_SETTINGS).remnantCutEnabled).toBe(true);

    // Helper tạo nhanh placement chữ nhật thẳng
    const makeBar = (uid: string, x: number, y: number, w: number, h: number): NestedPartPlacement => ({
      uid,
      sourceItemId: 's1',
      sourceLsx: '10300',
      sourceItemNo: '1',
      flangeType: 'bich-v-vuong',
      partLabel: uid,
      pdfLabel: '1',
      pdfLabelPos: { x: x + w / 2, y: y + h / 2 },
      x,
      y,
      rotationDeg: 0,
      placedWidth: w,
      placedHeight: h,
      contours: [
        {
          closed: true,
          kind: 'outer',
          vertices: [
            { x, y },
            { x: x + w, y },
            { x: x + w, y: y + h },
            { x, y: y + h },
          ],
        },
      ],
      holes: [],
      marks: [],
      coEdgeEligible: true,
    });

    // 4a. Tấm rời 850 × 1200 mm: tầng dưới X_end = 797 (dư bên phải chỉ 53 mm < 100 mm), tầng trên chỉ tới x = 493
    // -> Mảng tôn thừa bậc trên PHẢI dừng đúng tại X_end = 797 (width = 304, KHÔNG kéo lố sang 850!)
    // -> KHÔNG sinh đường cắt cho khe hẹp 53 mm bên phải (không có main-y trên tấm rời < 6000 khi dư phải < 100 mm)
    const steppedBars: NestedPartPlacement[] = [
      makeBar('b1', 0, 0, 797, 600),
      makeBar('b2', 0, 600, 493, 600),
    ];
    const planTightRight = computeSheetRemnantPlan({
      sheetLength: 850,
      sheetWidth: 1200,
      placements: steppedBars,
      enabled: true,
      coEdge: true,
      gap: 0,
    });
    expect(planTightRight.remnants.length).toBe(1);
    const topStepRem = planTightRight.remnants[0];
    expect(topStepRem.x).toBeCloseTo(493, 2);
    expect(topStepRem.x + topStepRem.width).toBeCloseTo(797, 2); // Dừng đúng tại X_end = 797, KHÔNG lố sang 850!
    expect(topStepRem.width).toBeCloseTo(304, 2);
    expect(topStepRem.height).toBeCloseTo(600, 2);
    // Không sinh đường cắt cho khe hẹp 53 mm < 100 mm ở mép phải tấm rời
    expect(planTightRight.cutLines.some((c) => c.kind === 'main-y')).toBe(false);

    // 4b. Khe hẹp trên đỉnh < 100 mm (VD thanh cao 1120 mm trên khổ 1200 -> còn 80 mm < 100 mm) -> KHÔNG sinh mảng/nét cắt khe hẹp
    const narrowTopPlan = computeSheetRemnantPlan({
      sheetLength: 3200,
      sheetWidth: 1200,
      placements: [makeBar('b-tall', 0, 0, 797, 1120)],
      enabled: true,
      coEdge: true,
      gap: 0,
    });
    expect(narrowTopPlan.remnants.some((r) => Math.min(r.width, r.height) < 100)).toBe(false);
    expect(narrowTopPlan.cutLines.some((c) => c.kind === 'branch-horizontal')).toBe(false);
    // Mảng cuối tấm bên phải vẫn giữ nguyên vuông liền khối [797..3200] × [0..1200]
    expect(narrowTopPlan.remnants).toHaveLength(1);
    expect(narrowTopPlan.remnants[0]).toMatchObject({ x: 797, y: 0, width: 2403, height: 1200 });

    // 4c. Khổ tôn cuộn (>= 6000 mm, kể cả khi phần dư phải chỉ 50 mm < 100 mm):
    // LUÔN sinh 1 đường cắt đứng trục Y (Y: 0 -> sheetWidth) tại X_end ở BƯỚC CUỐI CÙNG trong DXF!
    const vCoil = createDefaultBichVTuyChonParams();
    vCoil.orientation = 'inward';
    vCoil.wingA = 75;
    vCoil.wingB = 75;
    vCoil.L = 800; // 797 mm
    vCoil.W = 500; // 493 mm
    const resCoil = computeBichVTuyChon(vCoil);

    for (const coEdge of [false, true]) {
      const nestCoil = computeNestingLayout(
        [
          {
            id: 'coil-1',
            lsx: '10301',
            itemNo: '1',
            flangeType: 'bich-v-tuy-chon',
            thickness: 2,
            quantity: 2,
            computed: resCoil,
          },
        ],
        {
          ...DEFAULT_NESTING_CONFIG,
          sheetWidth: 1200,
          sheetLength: 6000, // Tôn cuộn >= 6000 mm
          margin: 0,
          gap: coEdge ? 0 : 3,
          coEdge,
          rotationMode: '0',
          smartRotate: false,
          remnantCutEnabled: true,
        },
      );

      const sh = nestCoil.sheets[0];
      expect(sh.remnantPlan?.enabled).toBe(true);
      expect(sh.remnantPlan?.mainCutX).not.toBeNull();
      const xEnd = sh.remnantPlan!.mainCutX!;

      // Kiểm tra mọi mảng tôn thừa bậc trên đều dừng <= xEnd
      for (const rem of sh.remnantPlan!.remnants) {
        if (rem.kind !== 'right-main') {
          expect(rem.x + rem.width).toBeLessThanOrEqual(xEnd + 0.05);
        }
      }

      // Kiểm tra 0 đường cắt đè 4 mép ngoài
      for (const rc of sh.remnantPlan!.cutLines) {
        const onLeft = Math.abs(rc.x1) < 0.5 && Math.abs(rc.x2) < 0.5;
        const onRight = Math.abs(rc.x1 - 6000) < 0.5 && Math.abs(rc.x2 - 6000) < 0.5;
        const onBottom = Math.abs(rc.y1) < 0.5 && Math.abs(rc.y2) < 0.5;
        const onTop = Math.abs(rc.y1 - 1200) < 0.5 && Math.abs(rc.y2 - 1200) < 0.5;
        expect(onLeft || onRight || onBottom || onTop).toBe(false);
      }

      // Kiểm tra trong DXF: entity CUỐI CÙNG của layer 0 phải là đường cắt đứng trục Y tại x = xEnd (Y: 0 -> 1200)!
      const { dxfText } = exportNestingSheetToDxf(sh, coEdge);
      assertValidAutoCad2021BodorDxf(dxfText, { expectSingleLayer0: true, expectCoEdgeBlock: coEdge });
      const cutEnts = getCutGeometryEntities(dxfText);
      const lastEnt = cutEnts[cutEnts.length - 1];
      const lastRange = getEntityXRange(lastEnt);
      expect(lastRange.maxX).toBeCloseTo(xEnd, 1);
      expect(lastRange.minY).toBeCloseTo(0, 1);
      expect(lastRange.maxY).toBeCloseTo(1200, 1);

      // Xuất PDF Trải tấm có tôn thừa thành công
      const pdfBuf = exportNestingPdfArrayBuffer('10301', nestCoil);
      expect(new TextDecoder().decode(new Uint8Array(pdfBuf).slice(0, 5))).toBe('%PDF-');
    }

    // Kiểm tra tôn cuộn 6000 mm khi X_end = 5950 (dư phải chỉ 50 mm < 100 mm) VẪN sinh đường cắt đứng cắt đứt cuộn tại X_end = 5950!
    const coilNearEndPlan = computeSheetRemnantPlan({
      sheetLength: 6000,
      sheetWidth: 1200,
      placements: [makeBar('coil-end', 0, 0, 5950, 1200)],
      enabled: true,
      coEdge: true,
      gap: 0,
    });
    expect(coilNearEndPlan.mainCutX).toBeCloseTo(5950, 2);
    expect(coilNearEndPlan.cutLines.some((c) => c.kind === 'main-y' && Math.abs(c.x1 - 5950) < 0.1 && Math.abs(c.y1) < 0.1 && Math.abs(c.y2 - 1200) < 0.1)).toBe(true);
  });

  it('[5] Bỏ cài đặt Lề Tấm khỏi UI và khóa cứng margin = 0 trong globalSettings & nestingEngine (tương thích ngược JSON cũ)', () => {
    // 5a. Không còn ô nhập "Lề Tấm" trên NestingViewport & GlobalSettingsModal
    const nestSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/NestingViewport.tsx'),
      'utf8',
    );
    const settingsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/core/components/GlobalSettingsModal.tsx'),
      'utf8',
    );
    expect(nestSrc).not.toContain('Lề Tấm');
    expect(settingsSrc).not.toContain('Lề Tấm');

    // 5b. Mặc định và normalize luôn khóa margin = 0 (đọc JSON cũ có nestingMargin: 8 không lỗi)
    expect(DEFAULT_GLOBAL_SETTINGS.output.nestingMargin).toBe(0);
    expect(DEFAULT_NESTING_CONFIG.margin).toBe(0);
    const legacyNorm = normalizeGlobalSettings({
      output: { nestingMargin: 8, nestingGap: 4 },
    });
    expect(legacyNorm.output.nestingMargin).toBe(0);
    expect(legacyNorm.output.nestingGap).toBe(4);

    const cfgFromSettings = createNestingConfigFromSettings({
      ...createDefaultGlobalSettings(),
      output: { ...createDefaultGlobalSettings().output, nestingMargin: 10 },
    });
    expect(cfgFromSettings.margin).toBe(0);

    // 5c. computeNestingLayout luôn khóa margin = 0 kể cả khi caller cũ truyền margin: 15
    const p150 = createDefaultBichVTuyChonParams();
    p150.orientation = 'inward';
    p150.wingA = 75;
    p150.wingB = 75;
    p150.L = 800;
    p150.W = 800;
    const res150 = computeBichVTuyChon(p150);

    const nestLocked = computeNestingLayout(
      [
        {
          id: 'margin-lock-1',
          lsx: '10400',
          itemNo: '1',
          flangeType: 'bich-v-tuy-chon',
          thickness: 2,
          quantity: 2, // 8 thanh × 150 mm = 1200 mm vừa khít khi margin = 0
          computed: res150,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 3200,
        margin: 15, // config cũ truyền margin = 15 phải bị khóa về 0!
        gap: 0,
        coEdge: true,
        rotationMode: '0',
      },
    );
    expect(nestLocked.config.margin).toBe(0);
    expect(nestLocked.sheets).toHaveLength(1);
    expect(nestLocked.sheets[0].placements).toHaveLength(8);
    expect(Math.min(...nestLocked.sheets[0].placements.map((p) => p.x))).toBeCloseTo(0, 3);
    expect(Math.min(...nestLocked.sheets[0].placements.map((p) => p.y))).toBeCloseTo(0, 3);
  });

  it('[6] Tôn cuộn (>= 6000 mm) cắt đứt đứng X_end (Y: 0→sheetWidth) trên MỌI tấm (cả tấm đầy sát 6m lẫn tấm dở, tách khỏi dư tôn thừa), 0 cắt đúp lên cạnh phôi', () => {
    // Helper gom toàn bộ các khoảng đứng trên đường x = targetX trong layer 0 (hỗ trợ cả bọc block khi coEdge=true)
    const collectVerticalIntervalsAtX = (dxfText: string, targetX: number): Array<[number, number]> => {
      const ents = getCutGeometryEntities(dxfText);
      const ivs: Array<[number, number]> = [];
      for (const e of ents) {
        if (e.type === 'LINE') {
          const x1 = getNumPair(e, '10');
          const y1 = getNumPair(e, '20');
          const x2 = getNumPair(e, '11');
          const y2 = getNumPair(e, '21');
          if (Math.abs(x1 - targetX) <= 0.15 && Math.abs(x2 - targetX) <= 0.15 && Math.abs(y2 - y1) > 0.1) {
            ivs.push([Math.min(y1, y2), Math.max(y1, y2)]);
          }
        } else if (e.type === 'LWPOLYLINE') {
          const xs = e.pairs.filter(([c]) => c === '10').map(([, v]) => Number(v));
          const ys = e.pairs.filter(([c]) => c === '20').map(([, v]) => Number(v));
          const isClosed = (getNumPair(e, '70') & 1) === 1;
          const cnt = xs.length;
          for (let i = 0; i < (isClosed ? cnt : cnt - 1); i++) {
            const ni = (i + 1) % cnt;
            if (Math.abs(xs[i] - targetX) <= 0.15 && Math.abs(xs[ni] - targetX) <= 0.15 && Math.abs(ys[ni] - ys[i]) > 0.1) {
              ivs.push([Math.min(ys[i], ys[ni]), Math.max(ys[i], ys[ni])]);
            }
          }
        }
      }
      return ivs.sort((a, b) => a[0] - b[0]);
    };

    const makeFullBar = (uid: string, x: number, y: number, w: number, h: number): NestedPartPlacement => ({
      uid,
      sourceItemId: 'coil-full',
      sourceLsx: '10500',
      sourceItemNo: '1',
      flangeType: 'bich-v-vuong',
      partLabel: uid,
      pdfLabel: '1',
      pdfLabelPos: { x: x + w / 2, y: y + h / 2 },
      x,
      y,
      rotationDeg: 0,
      placedWidth: w,
      placedHeight: h,
      contours: [
        {
          closed: true,
          kind: 'outer',
          vertices: [
            { x, y },
            { x: x + w, y },
            { x: x + w, y: y + h },
            { x, y: y + h },
          ],
        },
      ],
      holes: [],
      marks: [],
      coEdgeEligible: true,
    });

    // 6a. Tấm cuộn ĐẦY SÁT 6000 mm nhưng chỉ chiếm nửa chiều cao Y (0..600) trên khổ 6000 × 1200,
    // kể cả khi remnantCutEnabled = FALSE lẫn TRUE, cả coEdge = TRUE lẫn FALSE:
    for (const remnantEnabled of [false, true]) {
      for (const coEdge of [false, true]) {
        const placements = [makeFullBar('f1', 0, 0, 3000, 600), makeFullBar('f2', 3000, 0, 3000, 600)];
        const remPlan = computeSheetRemnantPlan({
          sheetLength: 6000,
          sheetWidth: 1200,
          placements,
          enabled: remnantEnabled,
          coEdge,
          gap: 0,
        });
        expect(remPlan.mainCutX).toBeCloseTo(6000, 2);
        expect(remPlan.cutLines.some((c) => c.kind === 'main-y' && Math.abs(c.x1 - 6000) < 0.1)).toBe(true);

        const fakeSheet = {
          sheetIndex: 1,
          groupIndex: 1,
          thickness: 2,
          sheetLength: 6000,
          sheetWidth: 1200,
          placements,
          utilizationPct: 50,
          usedAreaMm2: 3600000,
          totalAreaMm2: 7200000,
          remnantPlan: remPlan,
        };
        const { dxfText } = exportNestingSheetToDxf(fakeSheet, coEdge);
        assertValidAutoCad2021BodorDxf(dxfText, {
          expectSingleLayer0: true,
          expectCoEdgeBlock: coEdge,
        });

        // Kiểm tra phủ thông suốt Y: 0..1200 tại x = 6000 VÀ 0 cắt đúp (tổng độ dài không vượt quá 1200 + 0.5)!
        const ivs = collectVerticalIntervalsAtX(dxfText, 6000);
        expect(ivs.length).toBeGreaterThan(0);
        expect(ivs[0][0]).toBeCloseTo(0, 1);
        expect(ivs[ivs.length - 1][1]).toBeCloseTo(1200, 1);
        for (let i = 1; i < ivs.length; i++) {
          // Không có 2 đoạn nào chồng đè lên nhau (0 cắt đúp!) và không có khe hở giữa 0..1200
          expect(ivs[i][0]).toBeGreaterThanOrEqual(ivs[i - 1][1] - 0.1);
          expect(ivs[i][0]).toBeLessThanOrEqual(ivs[i - 1][1] + 0.2);
        }

        // Entity cuối cùng trên layer 0 PHẢI là đoạn cắt tại x = 6000 chạm tới Y = 1200!
        const cutEnts = getCutGeometryEntities(dxfText);
        const lastRange = getEntityXRange(cutEnts[cutEnts.length - 1]);
        expect(lastRange.maxX).toBeCloseTo(6000, 1);
        expect(lastRange.maxY).toBeCloseTo(1200, 1);
      }
    }

    // 6b. Nhiều tấm trên tôn cuộn 6000 × 1200 (tấm 1 đầy sát 6m + tấm 2 dở): MỌI tấm đều có mainCutX và cắt đứt X_end ở bước cuối DXF!
    const pCoilMulti = createDefaultBichVTuyChonParams();
    pCoilMulti.orientation = 'inward';
    pCoilMulti.wingA = 75;
    pCoilMulti.wingB = 75; // 150 mm
    pCoilMulti.L = 2003; // L_CAD = 2000 -> 3 cột = 6000 mm khít 100%!
    pCoilMulti.W = 2003;
    const resCoilMulti = computeBichVTuyChon(pCoilMulti);

    const nestMulti = computeNestingLayout(
      [
        {
          id: 'coil-multi',
          lsx: '10501',
          itemNo: '1',
          flangeType: 'bich-v-tuy-chon',
          thickness: 2,
          quantity: 7, // 28 thanh -> tấm 1 đầy (24 thanh = 3 cột × 8 thanh = 6000×1200), tấm 2 dở (4 thanh)!
          computed: resCoilMulti,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 6000,
        margin: 0,
        gap: 0,
        coEdge: true,
        rotationMode: '0',
        remnantCutEnabled: true,
      },
    );
    expect(nestMulti.sheets.length).toBeGreaterThanOrEqual(2);
    for (const sh of nestMulti.sheets) {
      expect(sh.remnantPlan?.mainCutX).not.toBeNull();
      const xEnd = sh.remnantPlan!.mainCutX!;
      const { dxfText } = exportNestingSheetToDxf(sh, true);
      assertValidAutoCad2021BodorDxf(dxfText, { expectSingleLayer0: true, expectCoEdgeBlock: true });
      const cutEnts = getCutGeometryEntities(dxfText);
      const lastRange = getEntityXRange(cutEnts[cutEnts.length - 1]);
      expect(lastRange.maxX).toBeCloseTo(xEnd, 1);
      expect(lastRange.maxY).toBeCloseTo(1200, 1);
    }
  });

  it('[7] Khoanh tôn thừa Kiểu B: tận dụng mép cuộn Y=sheetWidth (0 cắt mép ngoài), dừng đúng X_end, chỉ cắt cạnh nội bộ chưa trùng phôi kịch tới Y=sheetWidth hoặc X_end', () => {
    const makeRect = (uid: string, x: number, y: number, w: number, h: number): NestedPartPlacement => ({
      uid,
      sourceItemId: 'type-b',
      sourceLsx: '10600',
      sourceItemNo: '1',
      flangeType: 'bich-v-vuong',
      partLabel: uid,
      pdfLabel: '1',
      pdfLabelPos: { x: x + w / 2, y: y + h / 2 },
      x,
      y,
      rotationDeg: 0,
      placedWidth: w,
      placedHeight: h,
      contours: [
        {
          closed: true,
          kind: 'outer',
          vertices: [
            { x, y },
            { x: x + w, y },
            { x: x + w, y: y + h },
            { x, y: y + h },
          ],
        },
      ],
      holes: [],
      marks: [],
      coEdgeEligible: true,
    });

    // Bố trí 2 cột bậc thang trên cuộn 6000 × 1200:
    // Cột 1: [0..800] × [0..900] (trên còn mảng 800 × 300 chạm Y=1200)
    // Cột 2: [800..1600] × [0..600] (trên còn mảng 800 × 600 chạm Y=1200 và X_end=1600)
    // => Mảng lớn [800..1600]×[600..1200] (800×600) và [0..800]×[900..1200] (800×300) đều dừng <= X_end=1600!
    // Khi gap=0 (cả coEdge=false & coEdge=true): cạnh nội bộ chưa trùng phôi DUY NHẤT giữa 2 mảng là đoạn đứng x=800, y: 900→1200 (kéo kịch lên Y=1200), 0 cắt đúp lên cạnh phôi và 0 cắt đè 4 mép ngoài!
    const bars = [makeRect('c1', 0, 0, 800, 900), makeRect('c2', 800, 0, 800, 600)];

    for (const coEdge of [false, true]) {
      const plan = computeSheetRemnantPlan({
        sheetLength: 6000,
        sheetWidth: 1200,
        placements: bars,
        enabled: true,
        coEdge,
        gap: 0,
      });

      expect(plan.mainCutX).toBeCloseTo(1600, 2);
      // Mọi mảng bậc trên đều dừng đúng <= X_end = 1600
      const upperRems = plan.remnants.filter((r) => r.kind !== 'right-main');
      expect(upperRems.length).toBeGreaterThanOrEqual(2);
      for (const r of upperRems) {
        expect(r.x + r.width).toBeLessThanOrEqual(1600 + 0.05);
        expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(100 - 0.05);
        expect(Math.max(r.width, r.height)).toBeGreaterThanOrEqual(500 - 0.05);
      }

      // Phải có mảng vuông 800 × 600 ở [800..1600] × [600..1200] (ưu tiên Kiểu B cạnh ngắn lớn chạm Y=1200)
      expect(
        upperRems.some(
          (r) =>
            Math.abs(r.x - 800) < 1 &&
            Math.abs(r.y - 600) < 1 &&
            Math.abs(r.width - 800) < 1 &&
            Math.abs(r.height - 600) < 1,
        ),
      ).toBe(true);

      // Không cắt đè 4 mép ngoài tấm tôn (x=0, x=6000, y=0, y=1200)
      for (const rc of plan.cutLines) {
        const onLeft = Math.abs(rc.x1) < 0.5 && Math.abs(rc.x2) < 0.5;
        const onRight = Math.abs(rc.x1 - 6000) < 0.5 && Math.abs(rc.x2 - 6000) < 0.5;
        const onBot = Math.abs(rc.y1) < 0.5 && Math.abs(rc.y2) < 0.5;
        const onTop = Math.abs(rc.y1 - 1200) < 0.5 && Math.abs(rc.y2 - 1200) < 0.5;
        expect(onLeft || onRight || onBot || onTop).toBe(false);
      }

      // Phải có đúng nhánh đứng nội bộ x=800 từ y=900 kéo thẳng kịch tới Y=1200 (KHÔNG cắt đúp lên cạnh phôi c1 [0..900] tại x=800!)
      const bvAt800 = plan.cutLines.filter(
        (c) => c.kind === 'branch-vertical' && Math.abs(c.x1 - 800) < 0.2,
      );
      expect(bvAt800).toHaveLength(1);
      expect(Math.min(bvAt800[0].y1, bvAt800[0].y2)).toBeCloseTo(900, 1);
      expect(Math.max(bvAt800[0].y1, bvAt800[0].y2)).toBeCloseTo(1200, 1);
    }
  });

  it('[8] Sửa dứt điểm Bodor Thinker 3.0 Ô 1 (Big Graph - Vàng): bảng LAYER Trải tấm không khắc số mục chỉ có ĐÚNG 1 lớp duy nhất là lớp 0 (62=2, $CLAYER=0, đủ 390, 0 CUT, 0 SHEET, 0 mã 420)', async () => {
    const settings = createDefaultGlobalSettings();
    const vRes = computeBichV(createDefaultBichVParams(), { itemNo: '1', settings });

    // 8a. Trải tấm KHÔNG bật Khắc Số Mục (cả tôn cuộn 6000mm có tôn thừa + cắt đứt cuối tấm, cả coEdge=false & true)
    const nestNoMark = computeNestingLayout(
      [
        {
          id: 'bodor-slot1-1',
          lsx: '10800',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 3,
          computed: vRes,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetLength: 6000,
        sheetWidth: 1200,
        coEdge: true,
        remnantCutEnabled: true,
        laserMarkEnabled: false,
      },
    );
    expect(nestNoMark.sheets.length).toBeGreaterThanOrEqual(1);

    for (const coEdge of [false, true]) {
      const { dxfText } = exportNestingSheetToDxf(nestNoMark.sheets[0], coEdge);
      assertValidAutoCad2021BodorDxf(dxfText, {
        expectSingleLayer0: true,
        expectCoEdgeBlock: coEdge,
      });

      const layers = parseLayerRecords(dxfText);
      expect(layers).toHaveLength(1);
      expect(layers[0]).toMatchObject({
        name: '0',
        color: '2',
        trueColor: null,
        has390: true,
      });
      expect(parseLayerTableHeaderCount(dxfText)).toBe(1);
      expect(dxfText).not.toMatch(/\r?\n2\r?\nCUT\r?\n/);
      expect(dxfText).not.toMatch(/\r?\n8\r?\nCUT\r?\n/);

      // Toàn bộ entity hình học cắt (lỗ, biên phôi, tôn thừa, đường cắt đứt cuối tấm) 100% ở lớp '0' màu 2
      const cutGeomEnts = getCutGeometryEntities(dxfText);
      expect(cutGeomEnts.length).toBeGreaterThan(10);
      expect(cutGeomEnts.every((e) => e.layer === '0' && e.color === '2')).toBe(true);
    }

    // 8b. Gói .ZIP Trải tấm không khắc số mục (coEdge=true): 100% file DXF trong ZIP chỉ có đúng 1 lớp '0' & bọc block EUS_COEDGE_SHEET
    const { zipUint8Array, fileNames } = await exportNestingToZip('10800', nestNoMark);
    const loadedZip = await JSZip.loadAsync(zipUint8Array);
    for (const fn of fileNames) {
      const text = await loadedZip.file(fn)!.async('string');
      assertValidAutoCad2021BodorDxf(text, { expectSingleLayer0: true, expectCoEdgeBlock: true });
      expect(parseLayerRecords(text).map((l) => l.name)).toEqual(['0']);
    }

    // 8c. Trải tấm CÓ bật Khắc Số Mục: bảng LAYER chỉ gồm ['0', 'MARK'], lớp '0' vẫn đứng vị trí #1 (Ô 1 Big Graph)
    const vResMarked = computeBichV(createDefaultBichVParams(), {
      itemNo: '1',
      settings,
      forceMark: true,
    });
    const nestWithMark = computeNestingLayout(
      [
        {
          id: 'bodor-slot1-mark',
          lsx: '10801',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          computed: vResMarked,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        laserMarkEnabled: true,
      },
    );
    const { dxfText: markedDxf } = exportNestingSheetToDxf(nestWithMark.sheets[0], true);
    assertValidAutoCad2021BodorDxf(markedDxf, { expectCoEdgeBlock: true });
    expect(parseLayerRecords(markedDxf).map((l) => l.name)).toEqual(['0', 'MARK']);
    expect(parseLayerTableHeaderCount(markedDxf)).toBe(2);

    // 8d. DXF đơn & DXF gộp batch:
    // - Không DIM, không MARK -> đúng 1 lớp duy nhất ['0'], không bọc block
    // - Có DIM, không MARK -> ['0', 'DIM'], lớp '0' đứng vị trí #1 màu 2, không bọc block
    const singleNoDim = exportSingleItemToDxf(vRes, { includeDim: false, includeMark: false });
    assertValidAutoCad2021BodorDxf(singleNoDim, { expectSingleLayer0: true, expectCoEdgeBlock: false });
    expect(parseLayerRecords(singleNoDim).map((l) => l.name)).toEqual(['0']);

    const singleWithDim = exportSingleItemToDxf(vRes, { includeDim: true, includeMark: false });
    assertValidAutoCad2021BodorDxf(singleWithDim, { expectCoEdgeBlock: false });
    expect(parseLayerRecords(singleWithDim).map((l) => l.name)).toEqual(['0', 'DIM']);

    const batchNoDim = exportBatchToDxf([{ itemNo: '1', result: vRes }], {
      includeDim: false,
      includeMark: false,
    });
    assertValidAutoCad2021BodorDxf(batchNoDim, { expectSingleLayer0: true, expectCoEdgeBlock: false });
    expect(parseLayerRecords(batchNoDim).map((l) => l.name)).toEqual(['0']);
  });

  it('[9] Bọc BLOCK chuẩn AC1021 (EUS_COEDGE_SHEET) khi Cắt Trùng Đường (coEdge=true): đủ BLOCK_RECORD + BLOCK/ENDBLK + INSERT (0,0,0), giữ thứ tự cuốn chiếu bên trong, MARK nằm ngoài Model_Space, coEdge=false không bọc & DxfPreviewModal đầy đủ', async () => {
    const settings = createDefaultGlobalSettings();
    const pOvalAndRivet = createDefaultBichVParams();
    pOvalAndRivet.rivet = { mode: 'rivet', diameter: 6, maxStep: 100 }; // có cả CIRCLE (đinh tán) lẫn Oval (2 LINE + 2 ARC)
    const vResNoMark = computeBichV(pOvalAndRivet, { itemNo: '1', settings });
    const vResWithMark = computeBichV(pOvalAndRivet, { itemNo: '1', settings, forceMark: true });

    // 9a. Tôn cuộn 6000 × 1200, coEdge = true, KHÔNG Khắc Số Mục -> bảng LAYER đúng 1 lớp '0', toàn bộ entity cắt trong BLOCK EUS_COEDGE_SHEET
    const nestCoil = computeNestingLayout(
      [
        {
          id: 'blk-coil-1',
          lsx: '10900',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 3, // đủ nhiều thanh để sinh cả nhánh tôn thừa Kiểu B và đường cắt đứt cuối tấm 6m
          computed: vResNoMark,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetLength: 6000,
        sheetWidth: 1200,
        coEdge: true,
        remnantCutEnabled: true,
        laserMarkEnabled: false,
      },
    );
    const shCoil = nestCoil.sheets[0];
    const planCoEdge = buildSheetCutPlan(shCoil, true);
    const { dxfText: dxfCoEdge, removedCoEdgeOverlaps } = exportNestingSheetToDxf(shCoil, true);
    expect(removedCoEdgeOverlaps).toBeGreaterThan(0);

    // Khóa chuẩn AC1021 + 1 lớp '0' duy nhất + đủ BLOCK_RECORD / BLOCK / ENDBLK / INSERT (0,0,0)
    assertValidAutoCad2021BodorDxf(dxfCoEdge, {
      expectSingleLayer0: true,
      expectCoEdgeBlock: true,
    });

    const blkRecs = parseBlockRecords(dxfCoEdge);
    expect(blkRecs.records.map((r) => r.name)).toEqual([
      '*Model_Space',
      '*Paper_Space',
      'EUS_COEDGE_SHEET',
    ]);
    expect(blkRecs.headerCount).toBe(3);

    const blk = parseBlockDefinition(dxfCoEdge, 'EUS_COEDGE_SHEET')!;
    // Đủ cả CIRCLE (đinh tán), Oval (LINE + ARC nối tiếp), biên cắt (LWPOLYLINE/LINE), và đường cắt đứt cuối tấm X_end ở cuối block
    expect(blk.entities.some((e) => e.type === 'CIRCLE')).toBe(true);
    expect(blk.entities.some((e) => e.type === 'ARC')).toBe(true);
    expect(blk.entities.some((e) => e.type === 'LINE')).toBe(true);
    expect(blk.entities.some((e) => e.type === 'LWPOLYLINE')).toBe(true);
    expect(blk.entities.some((e) => e.layer === 'MARK')).toBe(false);

    // Khóa thứ tự cuốn chiếu bên trong block:
    // - Toàn bộ lỗ cột 1 nằm trước nét cắt biên đầu tiên của cột 1
    // - Entity cuối cùng của block là đường cắt đứt đứng trục Y tại X_end chạm Y = 1200
    const xEnd = shCoil.remnantPlan!.mainCutX!;
    const firstHoleIdx = blk.entities.findIndex((e) => e.type === 'CIRCLE' || e.type === 'ARC');
    const lastEntRange = getEntityXRange(blk.entities[blk.entities.length - 1]);
    expect(firstHoleIdx).toBeGreaterThanOrEqual(0);
    expect(firstHoleIdx).toBeLessThan(blk.entities.length - 1);
    expect(lastEntRange.maxX).toBeCloseTo(xEnd, 1);
    expect(lastEntRange.maxY).toBeCloseTo(1200, 1);

    // Model_Space (ENTITIES) chỉ chứa ĐÚNG 1 INSERT tại (0,0,0) lớp '0' màu 2
    const modelEntsNoMark = parseDxfEntities(dxfCoEdge);
    expect(modelEntsNoMark).toHaveLength(1);
    expect(modelEntsNoMark[0].type).toBe('INSERT');

    // 9b. Khi BẬT Khắc Số Mục + coEdge = true:
    // Toàn bộ nét MARK nằm NGOÀI block (ghi trực tiếp ở Model_Space trên layer MARK), bên trong block EUS_COEDGE_SHEET có 0 nét MARK
    const nestCoilMark = computeNestingLayout(
      [
        {
          id: 'blk-coil-mark',
          lsx: '10901',
          itemNo: '1',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 2,
          computed: vResWithMark,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetLength: 6000,
        sheetWidth: 1200,
        coEdge: true,
        remnantCutEnabled: true,
        laserMarkEnabled: true,
      },
    );
    const { dxfText: dxfCoEdgeMark } = exportNestingSheetToDxf(nestCoilMark.sheets[0], true);
    assertValidAutoCad2021BodorDxf(dxfCoEdgeMark, { expectCoEdgeBlock: true });
    expect(parseLayerRecords(dxfCoEdgeMark).map((l) => l.name)).toEqual(['0', 'MARK']);

    const blkMarked = parseBlockDefinition(dxfCoEdgeMark, 'EUS_COEDGE_SHEET')!;
    expect(blkMarked.entities.some((e) => e.layer === 'MARK')).toBe(false);
    expect(blkMarked.entities.every((e) => e.layer === '0' && e.color === '2')).toBe(true);

    const modelEntsMarked = parseDxfEntities(dxfCoEdgeMark);
    const modelInserts = modelEntsMarked.filter((e) => e.type === 'INSERT');
    const modelMarks = modelEntsMarked.filter((e) => e.layer === 'MARK');
    expect(modelInserts).toHaveLength(1);
    expect(modelMarks.length).toBeGreaterThan(0);
    expect(modelMarks.every((e) => e.type === 'LWPOLYLINE')).toBe(true);
    expect(modelEntsMarked).toHaveLength(1 + modelMarks.length);

    // 9c. Khi coEdge = false: giữ nguyên xuất trực tiếp vào Model_Space (0 BLOCK EUS_COEDGE_SHEET, 0 INSERT)
    const { dxfText: dxfNoCoEdge } = exportNestingSheetToDxf(shCoil, false);
    assertValidAutoCad2021BodorDxf(dxfNoCoEdge, {
      expectSingleLayer0: true,
      expectCoEdgeBlock: false,
    });
    expect(parseBlockRecords(dxfNoCoEdge).records.map((r) => r.name)).toEqual([
      '*Model_Space',
      '*Paper_Space',
    ]);
    expect(parseDxfEntities(dxfNoCoEdge).length).toBeGreaterThan(10);

    // 9d. Xác nhận dữ liệu hiển thị cho DxfPreviewModal (buildNestingSheetDxfPreviewData) vẫn đầy đủ 100% khi coEdge=true
    const preview = buildNestingSheetDxfPreviewData('10900', shCoil, true);
    expect(preview.coEdge).toBe(true);
    expect(preview.removedCoEdgeOverlaps).toBe(removedCoEdgeOverlaps);
    expect(preview.cutContours.length).toBe(planCoEdge.cutContours.length);
    expect(preview.cutHoles.length).toBe(planCoEdge.cutHoles.length);
    expect(preview.cutContours.length).toBeGreaterThan(0);
    expect(preview.cutHoles.length).toBeGreaterThan(0);
    expect((preview.remnantCutLines?.length ?? 0)).toBeGreaterThan(0);
  });
});
