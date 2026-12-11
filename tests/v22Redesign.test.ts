import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseExcelWorkbookArrayBuffer } from '../src/batch/excelFileImporter';
import {
  applyParamsPatchToWizard,
  buildItemFromWizardState,
  createBlankWizardState,
  createWizardStateFromItem,
  generateRandomWizardState,
  isWizardReady,
  resolveFlangeTypeFromWizard,
} from '../src/core/drawingWizard';
import { exportSingleItemToDxf } from '../src/core/dxfExporter';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { exportPdfToBlob } from '../src/core/pdfExporter';
import type { BichVParams, TaiTreoTuyChonParams } from '../src/core/types';
import {
  ACCESSORY_CATEGORY_MODULES,
  FLANGE_CATEGORY_MODULES,
  getFlangeModule,
  PHASE1_FLANGE_MODULES,
} from '../src/flanges/registry';
import {
  computeTaiTreoTuyChon,
  createDefaultTaiTreoTuyChonParams,
} from '../src/flanges/tai-treo-tuy-chon/calculator';

function parseDxfEntities(dxf: string) {
  const lines = dxf.split(/\r?\n/);
  const idx = lines.findIndex((l, i) => l.trim() === 'ENTITIES' && i > 0);
  const entities: Array<{ type: string; layer: string; color?: string }> = [];
  if (idx < 0) return entities;
  let current: { type: string; layer: string; color?: string } | null = null;
  for (let i = idx + 1; i < lines.length - 1; i += 2) {
    const code = lines[i].trim();
    const val = lines[i + 1].trim();
    if (code === '0') {
      if (current) entities.push(current);
      if (val === 'ENDSEC') break;
      current = { type: val, layer: '' };
    } else if (current) {
      if (code === '8' && current.layer === '') current.layer = val;
      if (code === '62') current.color = val;
    }
  }
  return entities;
}

describe('Nâng cấp v2.2-preview — Tai Treo tùy chọn, Wizard Vẽ là Phải Chọn, Nhập Excel & Danh mục 8 sản phẩm', () => {
  it('1. Danh mục sản phẩm gồm đúng 8 phân hệ (5 Hệ Bích + 3 Tai Treo), bỏ hoàn toàn V Tyren', () => {
    expect(FLANGE_CATEGORY_MODULES).toHaveLength(5);
    expect(ACCESSORY_CATEGORY_MODULES).toHaveLength(3);
    expect(PHASE1_FLANGE_MODULES).toHaveLength(8);
    expect(PHASE1_FLANGE_MODULES.some((m) => m.id === 'tai-treo-tuy-chon')).toBe(true);
    expect(PHASE1_FLANGE_MODULES.some((m) => (m.id as string).includes('tyren'))).toBe(false);
  });

  it('2. Tai Treo tùy chọn Dáng V (14 đỉnh) & Dáng U (20 đỉnh) + hàng lỗ đinh tán >= 2 lỗ + kiểm tra va chạm', () => {
    const pV = createDefaultTaiTreoTuyChonParams('v');
    pV.tailRivets = {
      diameter: 6,
      count: 3,
      symmetricWidth: false,
      edgeLeft: 9,
      edgeRight: 11,
      lengthAnchor: 'from-bend',
      lengthOffset: 15,
    };
    const rV = computeTaiTreoTuyChon(pV);
    expect(rV.cncParts[0].contours[0].vertices).toHaveLength(14);
    expect(rV.cncParts[0].bendGuides).toHaveLength(1);
    expect(rV.cncParts[0].noLaserMark).toBe(true);
    expect(rV.cncParts[0].marks).toHaveLength(0);
    expect(rV.summary.totalRivetHoles).toBe(3);

    const rivetHoles = rV.cncParts[0].holes.filter((h) => h.kind === 'hole-rivet');
    expect(rivetHoles).toHaveLength(3);
    expect(rV.punchDrawing.kind).toBe('accessory');
    if (rV.punchDrawing.kind === 'accessory') {
      expect(rV.punchDrawing.tailRivetY).toBeCloseTo(30, 3); // L2=45 - 15 = 30
      expect(rV.punchDrawing.tailRivetHoles).toHaveLength(3);
      expect(rV.punchDrawing.tailRivetHoles![0].cx).toBeCloseTo(9, 3);
      expect(rV.punchDrawing.tailRivetHoles![2].cx).toBeCloseTo(29, 3); // W=40 - edgeRight=11
    }

    const pU = createDefaultTaiTreoTuyChonParams('u');
    const rU = computeTaiTreoTuyChon(pU);
    expect(rU.cncParts[0].contours[0].vertices).toHaveLength(20);
    expect(rU.cncParts[0].bendGuides).toHaveLength(2);
    expect(rU.summary.totalRivetHoles).toBe(2);

    // Kiểm tra các cảnh báo lỗi đỏ va chạm lỗ đinh tán
    const rMinErr = computeTaiTreoTuyChon({
      ...pV,
      tailRivets: { ...pV.tailRivets, count: 1 },
    });
    expect(rMinErr.messages.some((m) => m.code === 'RIVET_COUNT_MIN')).toBe(true);

    const rSideErr = computeTaiTreoTuyChon({
      ...pV,
      tailRivets: { ...pV.tailRivets, symmetricWidth: true, edgeLeft: 2.5 },
    });
    expect(rSideErr.messages.some((m) => m.code === 'RIVET_HIT_SIDE_EDGE')).toBe(true);

    const rOverlapErr = computeTaiTreoTuyChon({
      ...pV,
      W: 30,
      tailRivets: {
        ...pV.tailRivets,
        diameter: 7,
        count: 4,
        symmetricWidth: true,
        edgeLeft: 6,
      },
    });
    expect(rOverlapErr.messages.some((m) => m.code === 'RIVET_OVERLAP_OR_REVERSED')).toBe(true);

    const rEndErr = computeTaiTreoTuyChon({
      ...pV,
      tailRivets: { ...pV.tailRivets, lengthAnchor: 'from-end', lengthOffset: 2 },
    });
    expect(rEndErr.messages.some((m) => m.code === 'RIVET_HIT_END_OR_BEND')).toBe(true);

    const rChamferErr = computeTaiTreoTuyChon({
      ...pV,
      tailRivets: {
        ...pV.tailRivets,
        symmetricWidth: true,
        edgeLeft: 4,
        lengthAnchor: 'from-end',
        lengthOffset: 4,
      },
    });
    expect(rChamferErr.messages.some((m) => m.code === 'RIVET_HIT_CHAMFER')).toBe(true);
  });

  it('3. Tai Treo tùy chọn xuất DXF AC1021 Vàng ACI 2, không khắc MARK khi Trải tấm BẬT Khắc Số Mục, và xuất PDF hợp lệ', async () => {
    const pV = createDefaultTaiTreoTuyChonParams('v');
    const res = computeTaiTreoTuyChon(pV, { lsx: '10099', itemNo: '12', autoIndex: 1 });

    const dxfText = exportSingleItemToDxf(res, { includeDim: true, includeMark: true });
    expect(dxfText).toContain('AC1021');
    const ents = parseDxfEntities(dxfText);
    const cutEnts = ents.filter((e) => e.layer === 'CUT');
    const markEnts = ents.filter((e) => e.layer === 'MARK');
    expect(cutEnts.length).toBeGreaterThan(0);
    expect(cutEnts.every((e) => e.color === '2')).toBe(true);
    expect(markEnts).toHaveLength(0);

    const nestCfg = { ...DEFAULT_NESTING_CONFIG, laserMarkEnabled: true };
    const nesting = computeNestingLayout(
      [
        {
          id: 'ttc-1',
          lsx: '10099',
          itemNo: '12',
          flangeType: 'tai-treo-tuy-chon',
          thickness: pV.thickness,
          quantity: 4,
          computed: res,
        },
      ],
      nestCfg,
    );
    expect(nesting.sheets).toHaveLength(1);
    expect(nesting.totalPartsPlaced).toBe(4);
    expect(
      nesting.sheets[0].placements.every((pl) => pl.marks.length === 0 && !pl.markText),
    ).toBe(true);

    const pdfBlob = exportPdfToBlob(
      '10099',
      [{ lsx: '10099', meta: { lsx: '10099', itemNo: '12', quantity: 4 }, result: res }],
      { roundSymmetricInteger: true, itemsPerPage: 1 },
    );
    expect(pdfBlob.size).toBeGreaterThan(500);
    const pdfHead = await pdfBlob.slice(0, 8).text();
    expect(pdfHead.startsWith('%PDF-')).toBe(true);
  });

  it('4. Wizard tuần tự Vẽ là Phải Chọn: khởi tạo trắng, đồng bộ Ghi chú, Randomizer & sửa lại mục', () => {
    const settings = createDefaultGlobalSettings();
    const blank = createBlankWizardState(settings);

    expect(isWizardReady(blank)).toBe(false);
    expect(blank.productChoice).toBeNull();
    expect(blank.thickness).toBeNull();
    expect(buildItemFromWizardState(blank, settings)).toBeNull();

    const partialAtDimensions = {
      ...blank,
      lsx: '10120',
      itemNo: '5',
      quantity: 3,
      note: 'Ống tăng áp tầng hầm',
      productChoice: 'v4' as const,
      thickness: 2,
      vMaterial: 'default' as const,
      orientation: 'outward' as const,
      ductType: 'normal' as const,
      L: 800,
      W: 500,
    };
    expect(resolveFlangeTypeFromWizard(partialAtDimensions)).toBe('bich-v-vuong');
    // Chưa chọn Đột Lỗ & Gia Công -> chưa cho phép dựng hình / lưu
    expect(isWizardReady(partialAtDimensions)).toBe(false);

    const stepState = {
      ...partialAtDimensions,
      holesChoice: 'punch' as const,
      holeTypeChoice: 'eus' as const,
      holeDistChoice: 'standard' as const,
      holeShapeChoice: 'oval' as const,
      holeSpecChosen: true,
      fabricationChoice: 'weld' as const,
    };
    expect(isWizardReady(stepState)).toBe(true);

    const built = buildItemFromWizardState(stepState, settings, 'row-5');
    expect(built).not.toBeNull();
    expect(built!.meta.note).toBe('Ống tăng áp tầng hầm');
    expect(built!.meta.quantity).toBe(3);

    const reloaded = createWizardStateFromItem(built!, '', settings);
    expect(reloaded.editingItemId).toBe('row-5');
    expect(reloaded.note).toBe('Ống tăng áp tầng hầm');
    expect(reloaded.L).toBe(800);
    const patched = applyParamsPatchToWizard(reloaded, {
      ...(built!.params as BichVParams),
      L: 950,
    });
    expect(patched.L).toBe(950);

    // Kiểm tra Ngẫu nhiên luôn tạo trạng thái sẵn sàng hợp lệ, không phát sinh lỗi đỏ
    for (let i = 0; i < 20; i++) {
      const rnd = generateRandomWizardState(settings, '10120');
      expect(isWizardReady(rnd)).toBe(true);
      const item = buildItemFromWizardState(rnd, settings);
      expect(item).not.toBeNull();
      const computed = getFlangeModule(item!.flangeType).compute(item!.params, {
        lsx: '10120',
        itemNo: '1',
        autoIndex: 1,
        settings,
      });
      expect(computed.messages.some((m) => m.severity === 'error')).toBe(false);
    }
  });

  it('5. Nhập file Excel (.xlsx) chuẩn 17 cột v2.2 nhận đủ V4, Bích V tùy chọn, Vành V tròn, Tai Treo tùy chọn & Không chia', () => {
    const aoa = [
      [
        'LSX',
        'Số mục',
        'Sản phẩm',
        'L / Ø / L1',
        'W / Bản / W',
        'Cạnh / Dáng',
        'Độ Dày',
        'Hệ bích',
        'Chiều quay',
        'SL',
        'Lỗ thân',
        'Lỗ tùy chọn',
        'Lỗ góc',
        'Cạnh phủ',
        'Gia Công',
        'Chia đoạn',
        'Ghi chú',
      ],
      [
        '10200',
        '1',
        'V4',
        1000,
        500,
        'V40x40',
        2,
        'Thường',
        'Ngoài',
        2,
        'Oval D8 (10x14)',
        'Tiêu chuẩn',
        'Chung thân',
        'Tự động',
        'Hàn',
        'Không chia',
        'Dòng V4 mẫu',
      ],
      [
        '10200',
        '2',
        'Bích V tùy chọn',
        2600,
        600,
        'V35x45',
        2,
        'Thường',
        'Ngoài',
        1,
        'Oval D8 (10x14)',
        'Tiêu chuẩn',
        '4 góc riêng',
        'Ngắn phủ',
        'Tán đinh',
        'L:2 W:1',
        'Chia đoạn 2x1',
      ],
      [
        '10200',
        '3',
        'Vành V tròn',
        500,
        40,
        '3 mảnh',
        2,
        '—',
        '—',
        2,
        'Oval D8 (10x14)',
        '—',
        '—',
        '—',
        '—',
        '3 mảnh',
        'Vành tròn Lego',
      ],
      [
        '10200',
        '4',
        'Tai Treo tùy chọn',
        45,
        40,
        'Dáng U L2=40 L3=45 3xØ6',
        2,
        '—',
        '—',
        10,
        'Oval D10 (11x15)',
        '—',
        '—',
        '—',
        '—',
        '—',
        'Tai đinh tán cánh ôm',
      ],
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, 'LSX');
    const arr = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const parsed = parseExcelWorkbookArrayBuffer(arr);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.items).toHaveLength(4);

    expect(parsed.items[0].flangeType).toBe('bich-v-vuong');
    expect(parsed.items[0].meta.note).toBe('Dòng V4 mẫu');
    if (parsed.items[0].flangeType === 'bich-v-vuong') {
      expect((parsed.items[0].params as BichVParams).moduleSplit?.count).toBe(1);
    }

    expect(parsed.items[1].flangeType).toBe('bich-v-tuy-chon');
    expect(parsed.items[2].flangeType).toBe('vanh-v-tron');
    expect(parsed.items[3].flangeType).toBe('tai-treo-tuy-chon');
    if (parsed.items[3].flangeType === 'tai-treo-tuy-chon') {
      const ttcParams = parsed.items[3].params as TaiTreoTuyChonParams;
      expect(ttcParams.baseShape).toBe('u');
      expect(ttcParams.L2).toBe(40);
      expect(ttcParams.L3).toBe(45);
      expect(ttcParams.tailRivets.count).toBe(3);
      expect(ttcParams.tailRivets.diameter).toBe(6);
    }
  });
});
