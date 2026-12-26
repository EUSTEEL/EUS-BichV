import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  exportNestingSheetToDxf,
  exportNestingToZip,
  exportSingleItemToDxf,
} from '../src/core/dxfExporter';
import {
  buildNestingArchiveFilename,
  buildNestingSheetDxfFilename,
} from '../src/core/fileNaming';
import {
  computeArcStackPitchY,
  computeNestingLayout,
  DEFAULT_NESTING_CONFIG,
} from '../src/core/nestingEngine';
import { exportNestingPdfBlob } from '../src/core/pdfExporter';
import { computeSafeMarkXOnWingA, getAutoMarkHeight } from '../src/core/txtFontVector';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import {
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

function parseDxfEntities(
  dxfText: string,
): Array<{ type: string; layer: string; pairs: Array<[string, string]> }> {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length - 1) {
    if (lines[i].trim() === '2' && lines[i + 1].trim() === 'ENTITIES') {
      i += 2;
      break;
    }
    i += 2;
  }

  const entities: Array<{ type: string; layer: string; pairs: Array<[string, string]> }> = [];
  let current: { type: string; layer: string; pairs: Array<[string, string]> } | null = null;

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
      if (code === '8' && current.layer === '') {
        current.layer = val;
      }
    }
  }
  return entities;
}

function parseBlockEntities(
  dxfText: string,
  blockName: string,
): Array<{ type: string; layer: string; pairs: Array<[string, string]> }> {
  const lines = dxfText.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length - 1) {
    if (lines[i].trim() === '2' && lines[i + 1].trim() === 'BLOCKS') {
      i += 2;
      break;
    }
    i += 2;
  }
  while (i < lines.length - 1) {
    if (lines[i].trim() === '0' && lines[i + 1].trim() === 'ENDSEC') break;
    if (lines[i].trim() === '0' && lines[i + 1].trim() === 'BLOCK') {
      i += 2;
      let name = '';
      while (i < lines.length - 1 && lines[i].trim() !== '0') {
        if (lines[i].trim() === '2') name = lines[i + 1].trim();
        i += 2;
      }
      const ents: Array<{ type: string; layer: string; pairs: Array<[string, string]> }> = [];
      let cur: { type: string; layer: string; pairs: Array<[string, string]> } | null = null;
      while (i < lines.length - 1) {
        const code = lines[i].trim();
        const val = lines[i + 1].trim();
        i += 2;
        if (code === '0') {
          if (cur) ents.push(cur);
          if (val === 'ENDBLK') break;
          cur = { type: val, layer: '', pairs: [] };
        } else if (cur) {
          cur.pairs.push([code, val]);
          if (code === '8' && cur.layer === '') cur.layer = val;
        }
      }
      if (name === blockName) return ents;
      continue;
    }
    i += 2;
  }
  return [];
}

describe('Nâng cấp v1.2 — Chia module chiều L, Khấu Chấn, Khắc MARK txt.shx & Trải tấm Nesting Kiểu B', () => {
  it('Chia module chiều L (chỉ chia chiều L, giữ nguyên chiều W) & tự loại bỏ lỗ cách đường cắt < 5 mm', () => {
    const params = createDefaultBichVParams();
    params.L = 1900; // L_CAD = 1985, L_in = 1905 -> bước 100 tạo 19 lỗ thân (lỗ chính giữa đúng tại tâm 992.5!)
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.thickness = 2;
    params.ductType = 'normal';
    params.orientation = 'outward';
    params.holes.mode = 'custom';
    params.holes.customStep = 100;
    params.holes.edgeMin = 50;
    params.holes.edgeMax = 120;
    params.holes.bodyHole = {
      shape: 'round',
      diameter: 12,
      ovalWidth: 10,
      ovalLength: 14,
      ovalOrientation: 'along',
    };
    params.holes.cornerHole = { ...params.holes.bodyHole };

    const whole = computeBichV(params, { itemNo: '33' });
    expect(whole.cncParts).toHaveLength(4); // 2 phủ bì + 2 lọt lòng

    // Chia 2 đoạn đều: cắt tại x = 992.5 (chính giữa L_CAD = 1985) -> đúng tim lỗ giữa -> tự bỏ 2 lỗ (1 mỗi thanh L)!
    // Chế độ v2.1: ép outerBarMode = 'long' để giữ đúng kịch bản test v1.2 (2 thanh L phủ bì chia đôi + 2 thanh W lọt lòng nguyên)
    const split2 = computeBichV(
      { ...params, outerBarMode: 'long', moduleSplit: { count: 2, customLengths: [] } },
      { itemNo: '33' },
    );

    // 2 thanh phủ bì × 2 đoạn + 2 thanh lọt lòng nguyên = 6 chi tiết phôi
    expect(split2.cncParts).toHaveLength(6);
    expect(split2.summary.metrics.moduleCount).toBe(2);
    expect(split2.summary.metrics.droppedBoltHolesCount).toBe(2);
    expect(split2.summary.totalBoltHoles).toBe(whole.summary.totalBoltHoles - 2);

    // Cắt lệch 9 mm so với tim lỗ Ø12 (đoạn ống danh nghĩa 959 + 941 -> vị trí cắt 992.5 + 9; mép lỗ cách vết cắt = 9 - 6 = 3 mm < 5 mm) -> vẫn tự bỏ!
    const splitNearEdge = computeBichV(
      { ...params, outerBarMode: 'long', moduleSplit: { count: 2, customLengths: [950 + 9, 950 - 9] } },
      { itemNo: '33' },
    );
    expect(splitNearEdge.summary.metrics.droppedBoltHolesCount).toBe(2);

    // Thanh lọt lòng (2 phần tử cuối) vẫn nguyên thanh dài W_in = 505, KHÔNG bị chia
    const innerParts = split2.cncParts.filter((p) => p.id.startsWith('inner-'));
    expect(innerParts).toHaveLength(2);
    expect(innerParts[0].width).toBe(505);

    // Đường cắt bên trong của đoạn 1 có Khấu Chấn (mép phải là cạnh thẳng -> có mũi V tại y = B = 40)
    const seg1Verts = split2.cncParts[0].contours[0].vertices;
    const seg1Len = split2.cncParts[0].width;
    expect(seg1Verts).toContainEqual({ x: seg1Len - 2, y: 40 });

    // Bản vẽ đột PDF có đầy đủ moduleCutXs & moduleLengths
    expect(split2.punchDrawing.kind).toBe('rect');
    if (split2.punchDrawing.kind === 'rect') {
      expect(split2.punchDrawing.moduleCutXs).toHaveLength(1);
      expect(split2.punchDrawing.moduleCutXs?.[0]).toBeCloseTo(992.5, 2);
      expect(split2.punchDrawing.moduleLengths).toEqual([992.5, 992.5]);
    }

    // Khi chia module -> MARK tự động bật với mã "33-1" và "33-2"
    expect(split2.cncParts[0].markText).toBe('33-1');
    expect(split2.cncParts[1].markText).toBe('33-2');
    expect((split2.cncParts[0].marks?.length ?? 0)).toBeGreaterThan(0);
  });

  it('Khắc số 1 nét font txt.shx vào layer MARK: né lỗ tán < 5 mm, xuất LWPOLYLINE hở & 0 DXF TEXT', () => {
    expect(getAutoMarkHeight(30)).toBe(6);
    expect(getAutoMarkHeight(40)).toBe(8);
    expect(getAutoMarkHeight(50)).toBe(10);

    // Thử né lỗ đinh tán đặt ngay vị trí preferredOffset = 25 mm
    const safeX = computeSafeMarkXOnWingA({
      wingALeftX: 85,
      wingARightX: 900,
      markWidth: 16,
      rivetXs: [115], // 85 + 25 = 110 -> chữ [110..126] đè lên lỗ tán tại 115
      rivetDiameter: 6,
      preferredOffset: 25,
      minHoleGap: 5,
    });
    expect(safeX).not.toBeNull();
    // Phải dịch qua khỏi vùng cấm [115 - 3 - 5 = 107 .. 115 + 3 + 5 = 123] -> safeX >= 123
    expect(safeX!).toBeGreaterThanOrEqual(123);

    const params = createDefaultBichVParams();
    params.mark = { enabled: true, height: 8 };
    const computed = computeBichV(params, { itemNo: '33' });
    expect(computed.cncParts[0].markText).toBe('33');
    expect((computed.cncParts[0].marks?.length ?? 0)).toBeGreaterThan(0);

    const dxf = exportSingleItemToDxf(computed, { includeDim: true, includeMark: true });
    const entities = parseDxfEntities(dxf);
    const markEntities = entities.filter((e) => e.layer === 'MARK');
    const textEntities = entities.filter((e) => e.type === 'TEXT' || e.type === 'MTEXT');

    expect(markEntities.length).toBeGreaterThan(0);
    // Tuyệt đối KHÔNG dùng DXF TEXT; mọi nét MARK là LWPOLYLINE hở (flag 70 != 1)
    expect(textEntities).toHaveLength(0);
    for (const m of markEntities) {
      expect(m.type).toBe('LWPOLYLINE');
      expect(m.pairs.some(([c, v]) => c === '70' && v === '1')).toBe(false);
    }
  });

  it('Trải tấm (Nesting): gom nhóm tách biệt độ dày t, cảnh báo vượt khổ tôn, Arc Nesting và Co-Edge khử trùng cạnh chung + xuất .ZIP Kiểu B', async () => {
    // 1. Kiểm tra tách nhóm theo độ dày tôn (t=2mm vs t=3mm) + Vành tròn chia 3 mảnh (Arc Nesting)
    const pV2 = createDefaultBichVParams();
    pV2.L = 1000;
    pV2.W = 500;
    pV2.thickness = 2;

    const pU3 = createDefaultBichUParams();
    pU3.L = 900;
    pU3.W = 450;
    pU3.thickness = 3;

    const pRing2 = createDefaultVanhVTronParams();
    pRing2.dIn = 500;
    pRing2.rimWidth = 40;
    pRing2.thickness = 2;
    pRing2.segments = 3;

    const cV2 = computeBichV(pV2, { itemNo: '33', forceMark: true });
    const cU3 = computeBichU(pU3, { itemNo: '34', forceMark: true });
    const cRing2 = computeVanhVTron(pRing2, { itemNo: '35', forceMark: true });

    // Kiểm tra Arc Nesting pitch nhỏ hơn rất nhiều so với bbox chiều cao mảnh cung tròn
    const arcContour = cRing2.cncParts[0].contours[0];
    const arcPitchY = computeArcStackPitchY(arcContour, 3);
    expect(arcPitchY).toBeLessThan(cRing2.cncParts[0].height * 0.65);

    const nesting = computeNestingLayout(
      [
        {
          id: 'i1',
          itemNo: '33',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 2,
          totalLengthL: cV2.summary.metrics.outerBarLength as number,
          computed: cV2,
        },
        {
          id: 'i2',
          itemNo: '34',
          flangeType: 'bich-u-vuong',
          thickness: 3,
          quantity: 1,
          totalLengthL: cU3.summary.metrics.outerBarLength as number,
          computed: cU3,
        },
        {
          id: 'i3',
          itemNo: '35',
          flangeType: 'vanh-v-tron',
          thickness: 2,
          quantity: 2,
          computed: cRing2,
        },
      ],
      { ...DEFAULT_NESTING_CONFIG, coEdge: true, laserMarkEnabled: true },
    );

    expect(nesting.oversizeAlerts).toHaveLength(0);
    // Phải có ít nhất 2 nhóm độ dày riêng biệt (2 mm và 3 mm) -> tối thiểu 2 tấm tôn
    expect(nesting.groupSummaries).toHaveLength(2);
    expect(nesting.sheets.length).toBeGreaterThanOrEqual(2);
    const thicknessesOnSheets = new Set(nesting.sheets.map((s) => s.thickness));
    expect(thicknessesOnSheets.has(2)).toBe(true);
    expect(thicknessesOnSheets.has(3)).toBe(true);

    // Kiểm tra Co-Edge khử trùng cạnh chung trên tấm t=2mm
    const sheet2mm = nesting.sheets.find((s) => s.thickness === 2)!;
    const { dxfText: sheetDxf, removedCoEdgeOverlaps } = exportNestingSheetToDxf(sheet2mm, true);
    expect(removedCoEdgeOverlaps).toBeGreaterThan(0);

    const sheetEntities = parseDxfEntities(sheetDxf);
    const blockCutEnts = parseBlockEntities(sheetDxf, 'EUS_COEDGE_SHEET').filter((e) => e.layer === '0');
    const sheetFrame = sheetEntities.filter((e) => e.layer === 'SHEET');
    const modelLayer0Ents = sheetEntities.filter((e) => e.layer === '0');
    const markEnts = sheetEntities.filter((e) => e.layer === 'MARK');
    const textEnts = sheetEntities.filter((e) => e.type === 'TEXT' || e.type === 'MTEXT');

    // Chuẩn Bodor mới: KHÔNG ghi khung tấm tôn (SHEET), KHÔNG tạo lớp CUT; khi coEdge=true bọc toàn bộ đường cắt trong BLOCK EUS_COEDGE_SHEET + 1 INSERT, còn MARK giữ nguyên ngoài Model_Space
    expect(sheetFrame).toHaveLength(0);
    expect(sheetDxf).not.toMatch(/\n2\nSHEET\n/);
    expect(sheetDxf).not.toMatch(/\n2\nCUT\n/);
    expect(modelLayer0Ents).toHaveLength(1);
    expect(modelLayer0Ents[0].type).toBe('INSERT');
    expect(blockCutEnts.length).toBeGreaterThan(20);
    expect(markEnts.length).toBeGreaterThan(0);
    expect(textEnts).toHaveLength(0);

    // Xuất gói .ZIP Kiểu B: mỗi tấm là 1 file DXF riêng biệt chuẩn tên <Prefix><LSX>_<t>mm_Tam<n>_<DDMM>.dxf
    const dec5 = new Date(2026, 11, 5);
    expect(buildNestingArchiveFilename('10016', 'zip', dec5)).toBe('V10016-Nesting-0512.zip');
    expect(
      buildNestingArchiveFilename('10016', 'zip', dec5, ['bich-v-vuong', 'bich-u-vuong', 'vanh-v-tron']),
    ).toBe('V-U-V_tron-10016-Nesting-0512.zip');
    expect(buildNestingSheetDxfFilename('10016', 2, 1, dec5)).toBe('V10016_2mm_Tam1_0512.dxf');
    expect(buildNestingSheetDxfFilename('10016', 3, 2, dec5, ['bich-u-vuong'])).toBe(
      'U10016_3mm_Tam2_0512.dxf',
    );
    expect(
      buildNestingSheetDxfFilename('10016', 2, 1, dec5, ['bich-v-vuong', 'vanh-v-tron']),
    ).toBe('V-V_tron-10016_2mm_Tam1_0512.dxf');

    const { zipUint8Array, fileNames } = await exportNestingToZip('10016', nesting, dec5);
    expect(fileNames).toHaveLength(nesting.sheets.length);
    // Tấm t=3mm chỉ có Bích U -> tiền tố phải là U10016_3mm_...
    expect(fileNames.some((fn) => fn.startsWith('U10016_3mm_'))).toBe(true);
    // Tấm t=2mm có Bích V + Vành tròn (hoặc riêng từng loại) -> không sai tiền tố U hay TT
    for (const fn of fileNames) {
      if (fn.includes('_2mm_')) {
        expect(fn).toMatch(/^(V10016|V_tron-10016|V-V_tron-10016)_2mm_/);
      }
    }

    const loadedZip = await JSZip.loadAsync(zipUint8Array);
    for (const fn of fileNames) {
      const entry = loadedZip.file(fn);
      expect(entry).not.toBeNull();
      const text = await entry!.async('string');
      expect(text).toMatch(/\$ACADVER[\r\n]+\s*1[\r\n]+AC1021/);
      expect(text).not.toMatch(/\r?\n(2|8)\r?\nSHEET\r?\n/);
      expect(text).not.toMatch(/\r?\n(2|8)\r?\nCUT\r?\n/);
      expect(text).toMatch(/\$CLAYER[\r\n]+\s*8[\r\n]+0/);
    }

    // Xuất PDF sơ đồ trải tấm hợp lệ
    const pdfBlob = exportNestingPdfBlob('10016', nesting);
    const pdfHead = new TextDecoder('latin1').decode(
      new Uint8Array(await pdfBlob.arrayBuffer()).slice(0, 8),
    );
    expect(pdfHead).toContain('%PDF-');
  });

  it('Cảnh báo đỏ phôi vượt khổ tôn + tự chia chiều L theo khuyến nghị thì xếp gọn 100% không còn cảnh báo', () => {
    const bigParams = createDefaultBichVParams();
    bigParams.L = 3500; // L_CAD = 3585 > khổ tôn dài 3200 (usable 3194)
    bigParams.W = 800;

    const bigComputed = computeBichV(bigParams, { itemNo: '99' });
    const resOver = computeNestingLayout(
      [
        {
          id: 'big-1',
          itemNo: '99',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          totalLengthL: bigComputed.summary.metrics.outerBarLength as number,
          computed: bigComputed,
        },
      ],
      DEFAULT_NESTING_CONFIG,
    );

    expect(resOver.oversizeAlerts).toHaveLength(1);
    expect(resOver.oversizeAlerts[0].recommendedSplits).toBe(2);

    // Áp dụng nút 1-click Tự chia chiều L = 2 đoạn -> hết cảnh báo vượt khổ & xếp đủ 6 chi tiết
    const splitComputed = computeBichV(
      { ...bigParams, moduleSplit: { count: 2, customLengths: [] } },
      { itemNo: '99' },
    );
    const resFixed = computeNestingLayout(
      [
        {
          id: 'big-1',
          itemNo: '99',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          totalLengthL: splitComputed.summary.metrics.outerBarLength as number,
          computed: splitComputed,
        },
      ],
      DEFAULT_NESTING_CONFIG,
    );
    expect(resFixed.oversizeAlerts).toHaveLength(0);
    expect(resFixed.totalPartsPlaced).toBe(6);
    expect(resFixed.sheets.length).toBeGreaterThanOrEqual(1);
  });
});
