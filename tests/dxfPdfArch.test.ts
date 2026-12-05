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
  // Tìm tới SECTION -> ENTITIES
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

describe('DXF AC1021, PDF A4 Unicode, Tên file, Excel Paste & Kiến trúc 3 lớp', () => {
  it('Xuất DXF AC1021 hợp lệ: $INSUNITS=4, chỉ LWPOLYLINE trên CUT (lỗ bulge=1), DIMENSION gốc trên DIM', () => {
    const vParams = createDefaultBichVParams();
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

    // Kiểm tra header AC1021 và $INSUNITS = 4 (mm)
    expect(dxfWithDim).toMatch(/\$ACADVER[\r\n]+\s*1[\r\n]+AC1021/);
    expect(dxfWithDim).toMatch(/\$INSUNITS[\r\n]+\s*70[\r\n]+4/);

    const entities = parseDxfEntities(dxfWithDim);
    const cutEntities = entities.filter((e) => e.layer === 'CUT');
    const dimEntities = entities.filter((e) => e.layer === 'DIM');
    const otherLayerEntities = entities.filter((e) => e.layer !== 'CUT' && e.layer !== 'DIM');

    // Chỉ có đúng 2 layer CUT và DIM
    expect(otherLayerEntities).toHaveLength(0);
    expect(cutEntities.length).toBeGreaterThan(10);
    expect(dimEntities.length).toBeGreaterThan(0);

    // Mọi entity trên CUT PHẢI là LWPOLYLINE khép kín (không CIRCLE, không LINE, không TEXT, không POINT)
    for (const e of cutEntities) {
      expect(e.type).toBe('LWPOLYLINE');
      expect(e.pairs.some(([c, v]) => c === '70' && v === '1')).toBe(true); // Closed flag = 1
    }

    // Mọi lỗ (tròn 2 đỉnh & oval 4 đỉnh) đều có cung bulge = 1 (group code 42 -> 1)
    const holeEntities = cutEntities.filter((e) =>
      e.pairs.some(([c, v]) => c === '42' && Math.abs(Number(v) - 1) < 1e-6),
    );
    expect(holeEntities.length).toBe(
      computed.cncParts.reduce((sum, p) => sum + p.holes.length, 0),
    );

    // Mọi entity trên DIM PHẢI là DIMENSION gốc AutoCAD (không LINE/TEXT rời)
    for (const e of dimEntities) {
      expect(e.type).toBe('DIMENSION');
    }

    // Công tắc tắt DIM: không còn entity nào trên layer DIM
    const dxfNoDim = exportSingleItemToDxf(computed, { includeDim: false });
    const noDimEntities = parseDxfEntities(dxfNoDim);
    expect(noDimEntities.filter((e) => e.layer === 'DIM')).toHaveLength(0);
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
    const entities = parseDxfEntities(dxfBatch);
    const cutEntities = entities.filter((e) => e.layer === 'CUT');
    expect(cutEntities.every((e) => e.type === 'LWPOLYLINE')).toBe(true);
    expect(cutEntities.length).toBeGreaterThan(40);
  });

  it('Đặt tên file đúng quy chuẩn xưởng V<LSX>-<Muc>-<DDMM> và V<LSX>-<DDMM>', () => {
    const dec5 = new Date(2026, 11, 5); // 05/12
    expect(buildSingleExportFilename('10016', '33', 'pdf', dec5)).toBe('V10016-33-0512.pdf');
    expect(buildSingleExportFilename('10016', '33', 'dxf', dec5)).toBe('V10016-33-0512.dxf');
    expect(buildBatchExportFilename('10016', 'pdf', dec5)).toBe('V10016-0512.pdf');
    expect(buildBatchExportFilename('10016', 'dxf', dec5)).toBe('V10016-0512.dxf');
  });

  it('Xuất PDF A4 ngang (1 mục/trang & 2 mục/trang) tạo PDF hợp lệ nhúng font tiếng Việt RobotoVN', () => {
    const vRes = computeBichV(createDefaultBichVParams());
    const uRes = computeBichU(createDefaultBichUParams());
    const rRes = computeVanhVTron(createDefaultVanhVTronParams());

    const entries = [
      { meta: { itemNo: '33', quantity: 1 }, result: vRes },
      { meta: { itemNo: '34', quantity: 2 }, result: uRes },
      { meta: { itemNo: '35', quantity: 2 }, result: rRes },
    ];

    const buf1 = exportPdfToArrayBuffer('10016', entries, {
      roundSymmetricInteger: true,
      itemsPerPage: 1,
    });
    const header1 = new TextDecoder('latin1').decode(new Uint8Array(buf1).slice(0, 16));
    expect(header1.startsWith('%PDF-')).toBe(true);
    expect(buf1.byteLength).toBeGreaterThan(20_000); // Đã nhúng font TTF

    const buf2 = exportPdfToArrayBuffer('10016', entries, {
      roundSymmetricInteger: false,
      itemsPerPage: 2,
    });
    const header2 = new TextDecoder('latin1').decode(new Uint8Array(buf2).slice(0, 16));
    expect(header2.startsWith('%PDF-')).toBe(true);
  });

  it('Dán hàng loạt từ Excel/Google Sheets nhận diện đủ Bích V, Bích U, Vành Tròn', () => {
    const parsed = parseExcelPaste(SAMPLE_EXCEL_TSV);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.items).toHaveLength(4);
    expect(parsed.items[0].flangeType).toBe('bich-v-vuong');
    expect(parsed.items[1].flangeType).toBe('bich-v-vuong');
    expect(parsed.items[2].flangeType).toBe('bich-u-vuong');
    expect(parsed.items[3].flangeType).toBe('vanh-v-tron');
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

    // 1. core không được import flanges hoặc batch
    for (const file of walk(path.join(srcRoot, 'core'))) {
      for (const imp of getImports(file)) {
        expect(imp, `core file ${file} must not import ${imp}`).not.toMatch(/\/(flanges|batch)(\/|$)/);
      }
    }

    // 2. flanges không được import batch
    for (const file of walk(path.join(srcRoot, 'flanges'))) {
      for (const imp of getImports(file)) {
        expect(imp, `flanges file ${file} must not import ${imp}`).not.toMatch(/\/batch(\/|$)/);
      }
    }

    // 3. batch không được import flanges
    for (const file of walk(path.join(srcRoot, 'batch'))) {
      for (const imp of getImports(file)) {
        expect(imp, `batch file ${file} must not import ${imp}`).not.toMatch(/\/flanges(\/|$)/);
      }
    }
  });
});
