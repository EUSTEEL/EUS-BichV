import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseExcelPaste, SAMPLE_EXCEL_TSV } from '../src/batch/excelPasteParser';
import { exportBatchToDxf, exportSingleItemToDxf } from '../src/core/dxfExporter';
import {
  buildBatchExportFilename,
  buildSingleExportFilename,
} from '../src/core/fileNaming';
import { exportPdfToArrayBuffer } from '../src/core/pdfExporter';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import {
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

/** Tách các entity trong phần ENTITIES của file DXF theo đúng chuẩn cặp dòng (groupCode, value) */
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

describe('DXF AC1021, PDF A4 Unicode, Tên file trống LSX/Mục, Excel Paste & Kiến trúc 3 lớp', () => {
  it('Xuất DXF AC1021 hợp lệ: $INSUNITS=4, chỉ LWPOLYLINE trên CUT (lỗ bulge=1), DIMENSION gốc trên DIM', () => {
    const vParams = createDefaultBichVParams();
    vParams.holes.independentCornerHoles = true;
    vParams.holes.cornerHole = {
      shape: 'round',
      diameter: 12,
      ovalWidth: 10,
      ovalLength: 14,
      ovalOrientation: 'along',
    };
    vParams.holes.bodyHole = {
      shape: 'oval',
      diameter: 12,
      ovalWidth: 10,
      ovalLength: 14,
      ovalOrientation: 'along',
    };
    vParams.rivet = { mode: 'rivet', diameter: 6, maxStep: 100 };

    const computed = computeBichV(vParams);
    const dxfWithDim = exportSingleItemToDxf(computed, { includeDim: true });

    expect(dxfWithDim).toMatch(/\$ACADVER[\r\n]+\s*1[\r\n]+AC1021/);
    expect(dxfWithDim).toMatch(/\$INSUNITS[\r\n]+\s*70[\r\n]+4/);

    const entities = parseDxfEntities(dxfWithDim);
    const cutEntities = entities.filter((e) => e.layer === '0');
    const dimEntities = entities.filter((e) => e.layer === 'DIM');
    const otherLayerEntities = entities.filter((e) => e.layer !== '0' && e.layer !== 'DIM');

    expect(otherLayerEntities).toHaveLength(0);
    expect(cutEntities.length).toBeGreaterThan(10);
    expect(dimEntities.length).toBeGreaterThan(0);

    const contourEnts = cutEntities.filter((e) => e.type === 'LWPOLYLINE');
    const circleEnts = cutEntities.filter((e) => e.type === 'CIRCLE');
    const lineEnts = cutEntities.filter((e) => e.type === 'LINE');
    const arcEnts = cutEntities.filter((e) => e.type === 'ARC');
    expect(contourEnts.length + circleEnts.length + lineEnts.length + arcEnts.length).toBe(
      cutEntities.length,
    );
    for (const e of contourEnts) {
      expect(e.pairs.some(([c, v]) => c === '70' && v === '1')).toBe(true);
    }

    // Mỗi lỗ Oval gồm đúng 2 LINE + 2 ARC (không xuất LWPOLYLINE); lỗ đinh tán tròn xuất CIRCLE
    expect(lineEnts.length).toBe(arcEnts.length);
    const ovalCount = lineEnts.length / 2;
    expect(circleEnts.length).toBeGreaterThan(0);
    expect(ovalCount + circleEnts.length).toBe(
      computed.cncParts.reduce((sum, p) => sum + p.holes.length, 0),
    );

    for (const e of dimEntities) {
      expect(e.type).toBe('DIMENSION');
    }

    const dxfNoDim = exportSingleItemToDxf(computed, { includeDim: false });
    expect(parseDxfEntities(dxfNoDim).filter((e) => e.layer === 'DIM')).toHaveLength(0);

    // Khi tắt lỗ đột: DXF chỉ còn đúng 4 biên phôi trên lớp 0, 0 lỗ
    const noHoleDxf = exportSingleItemToDxf(
      computeBichV({ ...vParams, holes: { ...vParams.holes, enabled: false }, rivet: { ...vParams.rivet, mode: 'weld' } }),
      { includeDim: false },
    );
    expect(parseDxfEntities(noHoleDxf).filter((e) => e.layer === '0')).toHaveLength(4);
  });

  it('Xuất DXF gộp cả LSX gồm Bích V + Bích U + Vành V tròn đều hợp lệ AC1021', () => {
    const vRes = computeBichV(createDefaultBichVParams());
    const uRes = computeBichU(createDefaultBichUParams());
    const rRes = computeVanhVTron(createDefaultVanhVTronParams());

    const dxfBatch = exportBatchToDxf(
      [
        { itemNo: '33', result: vRes },
        { itemNo: '34', result: uRes },
        { itemNo: '35', result: rRes },
      ],
      { includeDim: true },
    );

    expect(dxfBatch).toMatch(/\$ACADVER[\r\n]+\s*1[\r\n]+AC1021/);
    const cutEntities = parseDxfEntities(dxfBatch).filter((e) => e.layer === '0');
    const allowedCutTypes = new Set(['LWPOLYLINE', 'CIRCLE', 'LINE', 'ARC']);
    expect(cutEntities.every((e) => allowedCutTypes.has(e.type))).toBe(true);
    expect(cutEntities.length).toBeGreaterThan(40);
  });

  it('Đặt tên file sạch theo 4 mã họ sản phẩm (V, U, TT, V_tron), ghép đa họ cố định và xử lý trống LSX/Mục', () => {
    const dec5 = new Date(2026, 11, 5);
    // Tương thích ngược (mặc định V)
    expect(buildSingleExportFilename('10016', '33', 'pdf', dec5)).toBe('V10016-33-0512.pdf');
    expect(buildSingleExportFilename('10016', '33', 'dxf', dec5)).toBe('V10016-33-0512.dxf');
    expect(buildBatchExportFilename('10016', 'pdf', dec5)).toBe('V10016-0512.pdf');

    // Khi để trống LSX hoặc Mục số: không bao giờ có "--" hoặc "-."
    expect(buildSingleExportFilename('', '33', 'pdf', dec5)).toBe('V33-0512.pdf');
    expect(buildSingleExportFilename('10016', '', 'pdf', dec5)).toBe('V10016-0512.pdf');
    expect(buildSingleExportFilename('', '', 'dxf', dec5)).toBe('V-0512.dxf');
    expect(buildBatchExportFilename('', 'pdf', dec5)).toBe('V-0512.pdf');

    // Đủ 4 mã đơn theo từng họ sản phẩm
    expect(buildSingleExportFilename('10016', '33', 'pdf', dec5, 'bich-v8')).toBe('V10016-33-0512.pdf');
    expect(buildSingleExportFilename('10016', '33', 'dxf', dec5, 'bich-v-tuy-chon')).toBe('V10016-33-0512.dxf');
    expect(buildSingleExportFilename('10016', '33', 'pdf', dec5, 'bich-u-vuong')).toBe('U10016-33-0512.pdf');
    expect(buildSingleExportFilename('10016', '33', 'dxf', dec5, 'tai-treo-v')).toBe('TT10016-33-0512.dxf');
    expect(buildSingleExportFilename('10016', '33', 'pdf', dec5, 'tai-treo-tuy-chon')).toBe('TT10016-33-0512.pdf');
    expect(buildSingleExportFilename('10016', '33', 'pdf', dec5, 'vanh-v-tron')).toBe('V_tron-10016-33-0512.pdf');
    expect(buildSingleExportFilename('', '33', 'pdf', dec5, 'vanh-v-tron')).toBe('V_tron-33-0512.pdf');
    expect(buildSingleExportFilename('', '', 'dxf', dec5, 'vanh-v-tron')).toBe('V_tron-0512.dxf');

    // Ghép đa họ theo thứ tự cố định V -> U -> TT -> V_tron
    expect(
      buildBatchExportFilename('10016', 'pdf', dec5, ['bich-u-vuong', 'bich-v-vuong']),
    ).toBe('V-U-10016-0512.pdf');
    expect(
      buildBatchExportFilename('10016', 'dxf', dec5, ['tai-treo-u', 'bich-u-vuong']),
    ).toBe('U-TT-10016-0512.dxf');
    expect(
      buildBatchExportFilename('', 'pdf', dec5, ['vanh-v-tron', 'tai-treo-v', 'bich-u-vuong', 'bich-v8']),
    ).toBe('V-U-TT-V_tron-0512.pdf');
  });

  it('Xuất PDF A4 ngang (1 mục/trang & 2 mục/trang) tạo PDF hợp lệ kể cả khi trống LSX', () => {
    const vRes = computeBichV(createDefaultBichVParams());
    const uRes = computeBichU(createDefaultBichUParams());
    const rRes = computeVanhVTron(createDefaultVanhVTronParams());

    const entries = [
      { meta: { itemNo: '33', quantity: 1 }, result: vRes },
      { meta: { itemNo: '', quantity: 2 }, result: uRes },
      { meta: { itemNo: '35', quantity: 2 }, result: rRes },
    ];

    const buf1 = exportPdfToArrayBuffer('10016', entries, {
      roundSymmetricInteger: true,
      itemsPerPage: 1,
    });
    expect(new TextDecoder('latin1').decode(new Uint8Array(buf1).slice(0, 8))).toContain('%PDF-');
    expect(buf1.byteLength).toBeGreaterThan(20_000);

    const buf2 = exportPdfToArrayBuffer('', entries, {
      roundSymmetricInteger: false,
      itemsPerPage: 2,
    });
    expect(new TextDecoder('latin1').decode(new Uint8Array(buf2).slice(0, 8))).toContain('%PDF-');
  });

  it('Dán hàng loạt từ Excel/Google Sheets nhận diện đủ 7 loại sản phẩm đa LSX (kể cả V8 80×30 và Tai treo V/U)', () => {
    const parsed = parseExcelPaste(SAMPLE_EXCEL_TSV);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.items).toHaveLength(7);
    expect(parsed.items[0].flangeType).toBe('bich-v-vuong');
    expect(parsed.items[0].meta.lsx).toBe('10016');
    expect(parsed.items[2].flangeType).toBe('bich-v8');
    const v8Params = parsed.items[2].params;
    expect('wingA' in v8Params && v8Params.wingA).toBe(30);
    expect('wingB' in v8Params && v8Params.wingB).toBe(80);
    expect(parsed.items[4].flangeType).toBe('vanh-v-tron');
    expect(parsed.items[4].meta.lsx).toBe('10018');
    expect(parsed.items[5].flangeType).toBe('tai-treo-v');
    expect(parsed.items[6].flangeType).toBe('tai-treo-u');

    // Tương thích ngược định dạng rút gọn cũ không có cột LSX
    const legacy = parseExcelPaste(
      'Mục\tLoại\tL\tW\tQuy cách\tDày\tHệ ống\tChiều\tSL\n37\tV\t1000\t500\tV80x30\t2\tThường\tNgoài\t1',
    );
    expect(legacy.errors).toHaveLength(0);
    expect(legacy.items).toHaveLength(1);
    expect(legacy.items[0].flangeType).toBe('bich-v8');
  });

  it('Kiến trúc 3 lớp một chiều: core không import flanges/batch; flanges & batch chỉ import core', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');

    const walk = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
      }
      return files;
    };

    const getImports = (filePath: string): string[] => {
      const content = fs.readFileSync(filePath, 'utf8');
      const matches = [...content.matchAll(/from\s+['"]([^'"]+)['"]/g)];
      return matches.map((m) => m[1]);
    };

    for (const file of walk(path.join(srcRoot, 'core'))) {
      for (const imp of getImports(file)) {
        expect(imp, `core file ${file} must not import ${imp}`).not.toMatch(/\/(flanges|batch)(\/|$)/);
      }
    }
    for (const file of walk(path.join(srcRoot, 'flanges'))) {
      for (const imp of getImports(file)) {
        expect(imp, `flanges file ${file} must not import ${imp}`).not.toMatch(/\/batch(\/|$)/);
      }
    }
    for (const file of walk(path.join(srcRoot, 'batch'))) {
      for (const imp of getImports(file)) {
        expect(imp, `batch file ${file} must not import ${imp}`).not.toMatch(/\/flanges(\/|$)/);
      }
    }
  });
});
