import { describe, expect, it } from 'vitest';
import {
  applyBulkEditPatch,
  cloneItemAsBranch,
  computeNextBranchItemNo,
  extractBranchRoot,
  findBranchInsertIndex,
} from '../src/core/batchOperations';
import {
  buildBatchExportFilename,
  buildNestingArchiveFilename,
  buildNestingSheetDxfFilename,
  buildSingleExportFilename,
  getProductPrefixCode,
  resolveExportProductPrefix,
} from '../src/core/fileNaming';
import { buildNestingDxfPreviewSheets, exportNestingToZip } from '../src/core/dxfExporter';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { exportNestingPdfBlob } from '../src/core/pdfExporter';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  TaiTreoVParams,
  VanhVTronParams,
} from '../src/core/types';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';
import { createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { computeTaiTreoV, createDefaultTaiTreoVParams } from '../src/flanges/tai-treo-v/calculator';
import { createDefaultVanhVTronParams } from '../src/flanges/vanh-v-tron/calculator';

function makeSampleMixedBatch(): BatchFlangeItem[] {
  return [
    {
      id: 'it-v',
      flangeType: 'bich-v-vuong',
      meta: { lsx: '10016', itemNo: '5', quantity: 4, note: 'Ống cấp', vMaterial: 'default' },
      params: { ...createDefaultBichVParams(), L: 1000, W: 500, wingA: 40, wingB: 40, thickness: 2 },
    },
    {
      id: 'it-u',
      flangeType: 'bich-u-vuong',
      meta: { lsx: '10016', itemNo: '6', quantity: 2, note: 'Bích U chính' },
      params: {
        ...createDefaultBichUParams(),
        ductType: 'normal',
        L: 1200,
        W: 600,
        wingA: 30,
        wingB: 30,
        lipG: 10,
        closedCorners: false,
        thickness: 1.5,
      },
    },
    {
      id: 'it-circ',
      flangeType: 'vanh-v-tron',
      meta: { lsx: '10016', itemNo: '7', quantity: 3, note: '', vMaterial: 'default' },
      params: { ...createDefaultVanhVTronParams(), dIn: 500, rimWidth: 40, thickness: 2, segments: 2 },
    },
    {
      id: 'it-tt',
      flangeType: 'tai-treo-v',
      meta: { lsx: '10016', itemNo: '8', quantity: 20, note: 'Tai treo' },
      params: { ...createDefaultTaiTreoVParams(), L1: 45, L2: 45, W: 40, thickness: 2 },
    },
  ];
}

describe('Đợt cải tiến — Tiền tố file 4 mã, + Nhánh tự đánh số & Sửa hàng loạt an toàn đa họ', () => {
  it('1. Tiền tố 4 mã đơn giản (V, U, TT, V_tron) & ghép đa họ theo thứ tự cố định V -> U -> TT -> V_tron', () => {
    expect(getProductPrefixCode('bich-v-vuong')).toBe('V');
    expect(getProductPrefixCode('bich-v8')).toBe('V');
    expect(getProductPrefixCode('bich-v-tuy-chon')).toBe('V');
    expect(getProductPrefixCode('bich-u-vuong')).toBe('U');
    expect(getProductPrefixCode('tai-treo-v')).toBe('TT');
    expect(getProductPrefixCode('tai-treo-u')).toBe('TT');
    expect(getProductPrefixCode('tai-treo-tuy-chon')).toBe('TT');
    expect(getProductPrefixCode('vanh-v-tron')).toBe('V_tron');

    expect(resolveExportProductPrefix(['bich-u-vuong', 'bich-v-vuong'])).toBe('V-U');
    expect(resolveExportProductPrefix(['tai-treo-tuy-chon', 'bich-u-vuong'])).toBe('U-TT');
    expect(
      resolveExportProductPrefix(['vanh-v-tron', 'tai-treo-v', 'bich-u-vuong', 'bich-v8']),
    ).toBe('V-U-TT-V_tron');

    const dec5 = new Date(2026, 11, 5);
    expect(buildSingleExportFilename('10016', '5.1', 'pdf', dec5, 'bich-u-vuong')).toBe(
      'U10016-5.1-0512.pdf',
    );
    expect(buildSingleExportFilename('10016', '8', 'dxf', dec5, 'tai-treo-u')).toBe(
      'TT10016-8-0512.dxf',
    );
    expect(buildSingleExportFilename('10016', '7', 'pdf', dec5, 'vanh-v-tron')).toBe(
      'V_tron-10016-7-0512.pdf',
    );
    expect(
      buildBatchExportFilename('10016', 'pdf', dec5, ['tai-treo-v', 'bich-u-vuong']),
    ).toBe('U-TT-10016-0512.pdf');
    expect(
      buildNestingSheetDxfFilename('10016', 2, 1, dec5, ['tai-treo-v', 'bich-u-vuong']),
    ).toBe('U-TT-10016_2mm_Tam1_0512.dxf');
    expect(
      buildNestingArchiveFilename('10016', 'pdf', dec5, ['bich-u-vuong', 'bich-v-vuong']),
    ).toBe('V-U-10016-Nesting-0512.pdf');
  });

  it('2. Đồng bộ tiền tố trên dxfExporter (Preview + ZIP) và pdfExporter (PDF Trải tấm) cho hỗn hợp U + TT', async () => {
    const uRes = computeBichU(createDefaultBichUParams(), { lsx: '10016', itemNo: '1' });
    const ttRes = computeTaiTreoV(createDefaultTaiTreoVParams(), { lsx: '10016', itemNo: '2' });
    const nest = computeNestingLayout(
      [
        {
          id: 'n-u',
          lsx: '10016',
          itemNo: '1',
          flangeType: 'bich-u-vuong',
          thickness: 2,
          quantity: 1,
          computed: uRes,
        },
        {
          id: 'n-tt',
          lsx: '10016',
          itemNo: '2',
          flangeType: 'tai-treo-v',
          thickness: 2,
          quantity: 2,
          computed: ttRes,
        },
      ],
      DEFAULT_NESTING_CONFIG,
    );
    const dec5 = new Date(2026, 11, 5);
    const previewSheets = buildNestingDxfPreviewSheets('10016', nest, dec5);
    const { fileNames } = await exportNestingToZip('10016', nest, dec5);
    expect(previewSheets.map((s) => s.filename)).toEqual(fileNames);
    expect(fileNames[0]).toBe('U-TT-10016_2mm_Tam1_0512.dxf');

    const pdfBlob = exportNestingPdfBlob('10016', nest);
    expect(pdfBlob.size).toBeGreaterThan(1000);
  });

  it('3. Thuật toán + Nhánh: 5 -> 5.1 -> 5.2 -> 5.3 không đổi số gốc, chèn ngay dưới cụm nhánh và cách ly LSX', () => {
    expect(extractBranchRoot('5')).toBe('5');
    expect(extractBranchRoot('5.1')).toBe('5');
    expect(extractBranchRoot('A5.2')).toBe('A5');

    expect(computeNextBranchItemNo('5', ['4', '5', '6'])).toBe('5.1');
    expect(computeNextBranchItemNo('5', ['5', '5.1', '5.2'])).toBe('5.3');
    expect(computeNextBranchItemNo('5.1', ['5', '5.1', '5.2'])).toBe('5.3');
    expect(findBranchInsertIndex(['4', '5', '5.1', '6'], 1)).toBe(3);

    let seq = 1;
    let items = makeSampleMixedBatch();

    // Bấm + Nhánh lần 1 trên dòng số 5 -> chèn 5.1 ngay sau 5
    const r1 = cloneItemAsBranch(items, 'it-v', () => `br-${seq++}`);
    expect(r1).not.toBeNull();
    items = r1!.nextItems;
    expect(items.map((it) => it.meta.itemNo)).toEqual(['5', '5.1', '6', '7', '8']);
    expect(items[0].meta.itemNo).toBe('5'); // không đổi số gốc
    expect(r1!.createdItem.meta.quantity).toBe(4); // giữ nguyên SL
    expect((r1!.createdItem.params as BichVParams).wingA).toBe(40); // giữ nguyên quy cách

    // Bấm + Nhánh lần 2 trên dòng số 5 -> chèn 5.2 ngay sau 5.1
    const r2 = cloneItemAsBranch(items, 'it-v', () => `br-${seq++}`);
    items = r2!.nextItems;
    expect(items.map((it) => it.meta.itemNo)).toEqual(['5', '5.1', '5.2', '6', '7', '8']);

    // Bấm + Nhánh lần 3 từ nhánh 5.1 -> tạo 5.3 sau 5.2
    const r3 = cloneItemAsBranch(items, r1!.createdItem.id, () => `br-${seq++}`);
    items = r3!.nextItems;
    expect(items.map((it) => it.meta.itemNo)).toEqual(['5', '5.1', '5.2', '5.3', '6', '7', '8']);

    // Thay đổi kích thước nhánh 5.1 không ảnh hưởng dòng gốc 5 (deep clone)
    (items[1].params as BichVParams).L = 800;
    expect((items[0].params as BichVParams).L).toBe(1000);

    // Cách ly theo mã LSX: nếu có 1 mục khác LSX cũng mang số 5 thì vẫn tạo nhánh 5.1 riêng cho LSX đó
    const otherLsxItem: BatchFlangeItem = {
      ...items[0],
      id: 'it-other-lsx',
      meta: { ...items[0].meta, lsx: '10099', itemNo: '5' },
      params: structuredClone(items[0].params),
    };
    const rOther = cloneItemAsBranch([...items, otherLsxItem], 'it-other-lsx', () => `br-${seq++}`);
    expect(rOther!.createdItem.meta.itemNo).toBe('5.1');
    expect(rOther!.createdItem.meta.lsx).toBe('10099');
  });

  it('4. Sửa hàng loạt: giữ nguyên 100% Số mục/L×W/D_in/SL, bỏ qua an toàn mục khác họ và hỗ trợ sửa cánh A×B + G + Góc Bích U', () => {
    const batch = makeSampleMixedBatch();

    // Test 4a: Chỉ áp trường Bích vuông (Chiều quay + Chia lỗ Từ tâm ra biên + Tim lỗ + Gia Công) lên toàn bộ 4 mục hỗn hợp
    const resRectOnly = applyBulkEditPatch(
      batch,
      batch.map((it) => it.id),
      {
        orientation: 'inward',
        ductType: 'EI-60',
        rectHoleDistribution: { mode: 'center-out', customStep: 150, edgeMin: 40, edgeMax: 120 },
        holeEdgeOffset: 12,
        rivet: { mode: 'rivet', diameter: 5 },
      },
    );

    // 2 mục Bích vuông (V + U) được cập nhật; 2 mục (Vành tròn + Tai Treo) bỏ qua an toàn
    expect(resRectOnly.updatedCount).toBe(2);
    expect(resRectOnly.skippedIncompatibleCount).toBe(2);

    const vAfter = resRectOnly.nextItems[0];
    const uAfter = resRectOnly.nextItems[1];
    const cAfter = resRectOnly.nextItems[2];
    const tAfter = resRectOnly.nextItems[3];

    // Giữ nguyên 100% Số mục, L×W, D_in, SL, Độ dày, Ghi chú
    expect(vAfter.meta.itemNo).toBe('5');
    expect(vAfter.meta.quantity).toBe(4);
    expect((vAfter.params as BichVParams).L).toBe(1000);
    expect((vAfter.params as BichVParams).W).toBe(500);
    expect((vAfter.params as BichVParams).thickness).toBe(2);

    // Áp đúng trường đã chọn
    expect((vAfter.params as BichVParams).orientation).toBe('inward');
    expect((vAfter.params as BichVParams).ductType).toBe('EI-60');
    expect((vAfter.params as BichVParams).holes.mode).toBe('center-out');
    expect((vAfter.params as BichVParams).holes.customStep).toBe(150);
    expect((vAfter.params as BichVParams).holeEdgeOffset).toBe(12);
    expect((vAfter.params as BichVParams).rivet.mode).toBe('rivet');
    expect((vAfter.params as BichVParams).rivet.diameter).toBe(5);

    // Bích U nhận orientation/holes/rivet nhưng KHÔNG nhận ductType EI-60
    expect((uAfter.params as BichUParams).orientation).toBe('inward');
    expect((uAfter.params as BichUParams).ductType).toBe('normal');

    // Vành tròn & Tai Treo không bị thay đổi gì
    expect(cAfter).toBe(batch[2]);
    expect(tAfter).toBe(batch[3]);

    // Test 4b: Sửa hàng loạt Bích U (đổi cả A×B, Gờ bẻ G và Kín 4 góc ngoài) trên toàn danh sách
    const resU = applyBulkEditPatch(
      batch,
      batch.map((it) => it.id),
      {
        uSpec: { wingA: 40, wingB: 45, lipG: 12, closedCorners: true },
      },
    );
    expect(resU.updatedCount).toBe(1);
    expect(resU.skippedIncompatibleCount).toBe(3);
    const uUpdated = resU.nextItems[1].params as BichUParams;
    expect(uUpdated.wingA).toBe(40);
    expect(uUpdated.wingB).toBe(45);
    expect(uUpdated.lipG).toBe(12);
    expect(uUpdated.closedCorners).toBe(true);
    // L×W, Độ dày, Số mục, SL của Bích U vẫn nguyên vẹn
    expect(uUpdated.L).toBe(1200);
    expect(uUpdated.W).toBe(600);
    expect(uUpdated.thickness).toBe(1.5);
    expect(resU.nextItems[1].meta.itemNo).toBe('6');
    expect(resU.nextItems[1].meta.quantity).toBe(2);

    // Test 4c: Sửa phạm vi chỉ 2 mục đang tích (Vành tròn + Tai Treo) với Độ Dày + Vật Liệu V + Chia mảnh Lego + Ghi chú nối thêm
    const resPartial = applyBulkEditPatch(batch, ['it-circ', 'it-tt'], {
      thickness: 3,
      vMaterial: 'hot-dip',
      circularSegments: 4,
      note: { mode: 'append', text: 'Gấp' },
    });
    expect(resPartial.updatedCount).toBe(2);
    // Mục V và U ngoài phạm vi giữ nguyên
    expect(resPartial.nextItems[0]).toBe(batch[0]);
    expect(resPartial.nextItems[1]).toBe(batch[1]);
    // Vành tròn nhận đủ thickness, vMaterial, segments, note
    expect((resPartial.nextItems[2].params as VanhVTronParams).thickness).toBe(3);
    expect((resPartial.nextItems[2].params as VanhVTronParams).segments).toBe(4);
    expect(resPartial.nextItems[2].meta.vMaterial).toBe('hot-dip');
    expect(resPartial.nextItems[2].meta.note).toBe('Gấp');
    // Tai treo nhận thickness + note nối thêm, bỏ qua vMaterial và circularSegments an toàn
    expect((resPartial.nextItems[3].params as TaiTreoVParams).thickness).toBe(3);
    expect(resPartial.nextItems[3].meta.vMaterial).toBeUndefined();
    expect(resPartial.nextItems[3].meta.note).toBe('Tai treo · Gấp');
  });
});
