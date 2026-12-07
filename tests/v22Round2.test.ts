import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EUS_LOGO_ASPECT_RATIO, EUS_LOGO_BW_DATA_URL } from '../src/assets/eusLogoData';
import { exportNestingSheetToDxf } from '../src/core/dxfExporter';
import {
  computePolygonPointsBBox,
  pointInPolygon,
  polygonsIntersectOrCloserThan,
  samplePolylinePoints,
} from '../src/core/geometry2d';
import {
  createNestingConfigFromSettings,
  DEFAULT_GLOBAL_SETTINGS,
  normalizeGlobalSettings,
} from '../src/core/globalSettings';
import {
  computeNestingLayout,
  DEFAULT_NESTING_CONFIG,
  resolveNestingRotationMode,
} from '../src/core/nestingEngine';
import { exportNestingPdfBlob, exportPdfToArrayBuffer, exportPdfToBlob } from '../src/core/pdfExporter';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { computeTaiTreoV, createDefaultTaiTreoVParams } from '../src/flanges/tai-treo-v/calculator';
import {
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

describe('Nâng cấp v2.2 Lượt 2 — Logo EUS B&W, PDF Đột/Trải tấm & Xoay 90° / Thông minh', () => {
  it('Case 1: Logo EUS gốc & bản nhúng offline Đen-Trắng hợp lệ', () => {
    const pngPath = resolve(process.cwd(), 'src/assets/eus-logo.png');
    expect(existsSync(pngPath)).toBe(true);
    expect(EUS_LOGO_ASPECT_RATIO).toBeGreaterThan(0.3);
    expect(EUS_LOGO_ASPECT_RATIO).toBeLessThan(2.0);
    expect(EUS_LOGO_BW_DATA_URL.startsWith('data:image/png;base64,')).toBe(true);
    expect(EUS_LOGO_BW_DATA_URL.length).toBeGreaterThan(1000);
  });

  it('Case 2: PDF Đột gắn Logo B&W, dùng nhãn Gia Công:, hỗ trợ Ghi chú có điều kiện & PDF Trải tấm hợp lệ', async () => {
    const p1 = createDefaultBichVParams();
    const r1 = computeBichV(p1);
    const lines = r1.infoLines('26-01', {
      itemNo: '01',
      quantity: 4,
      note: 'Giao gấp trước 15h · Khoan kỹ lỗ góc',
    });
    expect(lines.some((l) => l.label === 'Gia Công:')).toBe(true);
    expect(lines.some((l) => l.label === 'Liên kết:')).toBe(false);
    expect(lines.some((l) => l.label === 'Gia công:')).toBe(false);

    const p2 = createDefaultTaiTreoVParams();
    const r2 = computeTaiTreoV(p2);

    const buf1 = exportPdfToArrayBuffer(
      '26-01',
      [
        {
          meta: { lsx: '26-01', itemNo: '01', quantity: 4, note: 'Giao gấp trước 15h' },
          result: r1,
        },
        {
          meta: { lsx: '26-01', itemNo: '02', quantity: 10, note: '' },
          result: r2,
        },
      ],
      { roundSymmetricInteger: true, itemsPerPage: 1 },
    );
    const bytes1 = new Uint8Array(buf1);
    expect(String.fromCharCode(...bytes1.slice(0, 5))).toBe('%PDF-');
    expect(bytes1.byteLength).toBeGreaterThan(5000);

    const blob2 = exportPdfToBlob(
      '26-01',
      [
        {
          meta: { lsx: '26-01', itemNo: '01', quantity: 4, note: 'Ghi chú trang 2 mục' },
          result: r1,
        },
        {
          meta: { lsx: '26-01', itemNo: '02', quantity: 10 },
          result: r2,
        },
      ],
      { roundSymmetricInteger: false, itemsPerPage: 2 },
    );
    expect(blob2.size).toBeGreaterThan(5000);

    const nesting = computeNestingLayout(
      [
        {
          id: 'i1',
          lsx: '26-01',
          itemNo: '01',
          flangeType: 'bich-v-vuong',
          thickness: p1.thickness,
          quantity: 1,
          totalLengthL: r1.summary.metrics.outerBarLength as number,
          computed: r1,
        },
      ],
      { ...DEFAULT_NESTING_CONFIG, rotationMode: '0-90', smartRotate: false },
    );
    const nestBlob = exportNestingPdfBlob('26-01', nesting);
    const nestBytes = new Uint8Array(await nestBlob.arrayBuffer());
    expect(String.fromCharCode(...nestBytes.slice(0, 5))).toBe('%PDF-');
    expect(nestBytes.byteLength).toBeGreaterThan(5000);
  });

  it("Case 3: Chế độ cố định rotationMode = '90' xoay thật 90° (đổi W↔H), giữ lỗ trong biên & xuất DXF ACI 2", () => {
    const pV = createDefaultBichVParams();
    pV.L = 400;
    pV.W = 300;
    pV.wingA = 30;
    pV.wingB = 30;
    pV.thickness = 2;
    const resV = computeBichV(pV);

    const nesting0 = computeNestingLayout(
      [
        {
          id: 'v1',
          lsx: '26-02',
          itemNo: '01',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          totalLengthL: resV.summary.metrics.outerBarLength as number,
          computed: resV,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 2400,
        margin: 10,
        gap: 5,
        coEdge: false,
        rotationMode: '0',
        smartRotate: false,
      },
    );

    const nesting90 = computeNestingLayout(
      [
        {
          id: 'v1',
          lsx: '26-02',
          itemNo: '01',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 1,
          totalLengthL: resV.summary.metrics.outerBarLength as number,
          computed: resV,
        },
      ],
      {
        ...DEFAULT_NESTING_CONFIG,
        sheetWidth: 1200,
        sheetLength: 2400,
        margin: 10,
        gap: 5,
        coEdge: false,
        rotationMode: '90',
        smartRotate: false,
      },
    );

    expect(nesting90.sheets).toHaveLength(1);
    const s0 = nesting0.sheets[0];
    const s90 = nesting90.sheets[0];
    expect(s90.placements).toHaveLength(s0.placements.length);

    for (let i = 0; i < s90.placements.length; i++) {
      const p0 = s0.placements[i];
      const p90 = s90.placements[i];
      expect(p90.rotationDeg).toBe(90);
      expect(p90.placedWidth).toBeCloseTo(p0.placedHeight, 2);
      expect(p90.placedHeight).toBeCloseTo(p0.placedWidth, 2);

      // Biên phôi & lỗ nằm trọn trong [margin, sheetLength - margin] x [margin, sheetWidth - margin]
      const contourPts = p90.contours.flatMap((c) => samplePolylinePoints(c, 8));
      const cBBox = computePolygonPointsBBox(contourPts);
      expect(cBBox.minX).toBeGreaterThanOrEqual(10 - 1e-4);
      expect(cBBox.maxX).toBeLessThanOrEqual(2400 - 10 + 1e-4);
      expect(cBBox.minY).toBeGreaterThanOrEqual(10 - 1e-4);
      expect(cBBox.maxY).toBeLessThanOrEqual(1200 - 10 + 1e-4);

      const outerPts = samplePolylinePoints(p90.contours[0], 8);
      for (const hole of p90.holes) {
        const hPts = samplePolylinePoints(hole, 8);
        const hBBox = computePolygonPointsBBox(hPts);
        expect(hBBox.minX).toBeGreaterThanOrEqual(10 - 1e-4);
        expect(hBBox.maxX).toBeLessThanOrEqual(2400 - 10 + 1e-4);
        expect(hBBox.minY).toBeGreaterThanOrEqual(10 - 1e-4);
        expect(hBBox.maxY).toBeLessThanOrEqual(1200 - 10 + 1e-4);
        const cx = (hBBox.minX + hBBox.maxX) / 2;
        const cy = (hBBox.minY + hBBox.maxY) / 2;
        expect(pointInPolygon(cx, cy, outerPts)).toBe(true);
      }
    }

    const { dxfText } = exportNestingSheetToDxf(s90, false);
    expect(dxfText).toContain('AC1021');
    expect(dxfText).toContain('CUT');
  });

  it("Case 4: Chế độ 'smart' trên hỗn hợp Bích V + Vành tròn 3 mảnh + Tai treo không chồng chéo, đúng lề & nhãn PDF nằm trong phần thịt", () => {
    const pV = createDefaultBichVParams();
    pV.L = 600;
    pV.W = 400;
    pV.thickness = 2;
    const resV = computeBichV(pV);

    const pArc = createDefaultVanhVTronParams();
    pArc.dIn = 450;
    pArc.rimWidth = 40;
    pArc.thickness = 2;
    pArc.segments = 3;
    const resArc = computeVanhVTron(pArc);

    const pTai = createDefaultTaiTreoVParams();
    pTai.thickness = 2;
    const resTai = computeTaiTreoV(pTai);

    const cfg = {
      ...DEFAULT_NESTING_CONFIG,
      sheetWidth: 1200,
      sheetLength: 2400,
      margin: 10,
      gap: 5,
      coEdge: false,
      rotationMode: 'smart' as const,
      smartRotate: true,
    };

    const nesting = computeNestingLayout(
      [
        {
          id: 'm1',
          lsx: '26-03',
          itemNo: '01',
          flangeType: 'bich-v-vuong',
          thickness: 2,
          quantity: 2,
          totalLengthL: resV.summary.metrics.outerBarLength as number,
          computed: resV,
        },
        {
          id: 'm2',
          lsx: '26-03',
          itemNo: '02',
          flangeType: 'vanh-v-tron',
          thickness: 2,
          quantity: 2,
          computed: resArc,
        },
        {
          id: 'm3',
          lsx: '26-03',
          itemNo: '03',
          flangeType: 'tai-treo-v',
          thickness: 2,
          quantity: 12,
          computed: resTai,
        },
      ],
      cfg,
    );

    expect(nesting.sheets.length).toBeGreaterThanOrEqual(1);
    const totalExpected = 2 * resV.cncParts.length + 2 * resArc.cncParts.length + 12 * resTai.cncParts.length;
    const totalPlaced = nesting.sheets.reduce((sum, s) => sum + s.placements.length, 0);
    expect(totalPlaced).toBe(totalExpected);

    for (const sheet of nesting.sheets) {
      const sampledOuters = sheet.placements.map((pl) => samplePolylinePoints(pl.contours[0], 10));

      for (let i = 0; i < sheet.placements.length; i++) {
        const pl = sheet.placements[i];
        const pts = sampledOuters[i];
        const bbox = computePolygonPointsBBox(pts);
        expect(bbox.minX).toBeGreaterThanOrEqual(cfg.margin - 1e-3);
        expect(bbox.maxX).toBeLessThanOrEqual(cfg.sheetLength - cfg.margin + 1e-3);
        expect(bbox.minY).toBeGreaterThanOrEqual(cfg.margin - 1e-3);
        expect(bbox.maxY).toBeLessThanOrEqual(cfg.sheetWidth - cfg.margin + 1e-3);

        // Kiểm tra tâm nhãn PDF nằm trong biên ngoài và ngoài mọi lỗ
        expect(pointInPolygon(pl.pdfLabelPos.x, pl.pdfLabelPos.y, pts)).toBe(true);
        expect(pl.pdfLabelClearRadius).toBeGreaterThan(0);
        for (const h of pl.holes) {
          const hPts = samplePolylinePoints(h, 8);
          expect(pointInPolygon(pl.pdfLabelPos.x, pl.pdfLabelPos.y, hPts)).toBe(false);
        }

        // Không có cặp phôi nào giao nhau hoặc chạm sát hơn 0.5 mm
        for (let j = i + 1; j < sheet.placements.length; j++) {
          const hit = polygonsIntersectOrCloserThan(sampledOuters[i], sampledOuters[j], 0.5);
          expect(hit).toBe(false);
        }
      }
    }
  });

  it('Case 5: normalizeGlobalSettings và createNestingConfigFromSettings đồng bộ nestingRotationMode', () => {
    const s90 = normalizeGlobalSettings({
      ...DEFAULT_GLOBAL_SETTINGS,
      output: {
        ...DEFAULT_GLOBAL_SETTINGS.output,
        nestingRotationMode: '90',
      },
    });
    expect(s90.output.nestingRotationMode).toBe('90');
    expect(s90.output.nestingSmartRotate).toBe(false);
    const cfg90 = createNestingConfigFromSettings(s90);
    expect(resolveNestingRotationMode(cfg90)).toBe('90');

    const sSmart = normalizeGlobalSettings({
      ...DEFAULT_GLOBAL_SETTINGS,
      output: {
        ...DEFAULT_GLOBAL_SETTINGS.output,
        nestingSmartRotate: true,
      },
    });
    const cfgSmart = createNestingConfigFromSettings(sSmart);
    expect(resolveNestingRotationMode(cfgSmart)).toBe('smart');
    expect(cfgSmart.smartRotate).toBe(true);
  });
});
