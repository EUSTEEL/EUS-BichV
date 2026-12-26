import { describe, expect, it } from 'vitest';
import {
  buildDefaultParamsWithSettings,
  createDefaultGlobalSettings,
  createNestingConfigFromSettings,
  DEFAULT_GLOBAL_SETTINGS,
  exportGlobalSettingsJson,
  getDynamicOvalPresets,
  getDynamicRoundPresets,
  normalizeGlobalSettings,
  parseGlobalSettingsJson,
} from '../src/core/globalSettings';
import { computeNestingLayout } from '../src/core/nestingEngine';
import { paginatePdfEntries } from '../src/core/pdfExporter';
import type { BichVParams, TaiTreoVParams } from '../src/core/types';
import { computeBichV, createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { createDefaultTaiTreoVParams } from '../src/flanges/tai-treo-v/calculator';
import {
  computeVanhVTron,
  createDefaultVanhVTronParams,
} from '../src/flanges/vanh-v-tron/calculator';

describe('Cài đặt chung toàn App (GlobalSettings v2.1)', () => {
  it('Khởi tạo mặc định xưởng chính xác & normalize an toàn với dữ liệu lỗi', () => {
    expect(DEFAULT_GLOBAL_SETTINGS.defaults.productType).toBe('bich-v-vuong');
    expect(DEFAULT_GLOBAL_SETTINGS.defaults.wingPreset).toBe('V4');
    expect(DEFAULT_GLOBAL_SETTINGS.defaults.thickness).toBe(2);
    expect(DEFAULT_GLOBAL_SETTINGS.defaults.orientation).toBe('outward');
    expect(DEFAULT_GLOBAL_SETTINGS.holes.ovalSizes.D8).toEqual({ width: 10, length: 14 });
    expect(DEFAULT_GLOBAL_SETTINGS.holes.standardMaxStep).toBe(150);
    expect('customStep' in DEFAULT_GLOBAL_SETTINGS.holes).toBe(false);
    expect(DEFAULT_GLOBAL_SETTINGS.geometry.outwardWrapOffset).toBe(5);
    expect(DEFAULT_GLOBAL_SETTINGS.geometry.ei120HoleEdgeV4).toBe(8);
    expect(DEFAULT_GLOBAL_SETTINGS.geometry.ei120HoleEdgeV5).toBe(10);
    expect(DEFAULT_GLOBAL_SETTINGS.geometry.autoShortOuterLongThreshold).toBe(2000);
    expect(DEFAULT_GLOBAL_SETTINGS.geometry.autoShortOuterShortThreshold).toBe(500);
    expect(DEFAULT_GLOBAL_SETTINGS.geometry.legoTabDivisor).toBe(3);
    expect(DEFAULT_GLOBAL_SETTINGS.output.sheetPresets.length).toBeGreaterThanOrEqual(3);
    expect(DEFAULT_GLOBAL_SETTINGS.output.nestingPackDirection).toBe('left-to-right');
    expect(DEFAULT_GLOBAL_SETTINGS.output.dxfColors).toEqual({ cut: 2, mark: 1, sheet: 8 });

    const normalized = normalizeGlobalSettings({
      defaults: {
        wingPreset: 'V5',
        thickness: 999, // vượt max 20 -> clamp về 20
        holeShape: 'round',
        boltSize: 'D10',
      },
      holes: {
        ovalSizes: { D8: { width: 12, length: 8 } }, // length < width -> nâng bằng width
        standardMaxStep: 5, // dưới min 30 -> clamp về 30
      },
      output: {
        nestingPackDirection: 'bottom-to-top',
        dxfColors: { cut: 3 },
      },
    });
    expect(normalized.defaults.wingPreset).toBe('V5');
    expect(normalized.defaults.thickness).toBe(20);
    expect(normalized.defaults.holeShape).toBe('round');
    expect(normalized.defaults.boltSize).toBe('D10');
    expect(normalized.holes.ovalSizes.D8).toEqual({ width: 12, length: 12 });
    expect(normalized.holes.standardMaxStep).toBe(30);
    expect(normalized.output.nestingPackDirection).toBe('bottom-to-top');
    expect(normalized.output.dxfColors).toEqual({ cut: 3, mark: 1, sheet: 8 });
    expect(normalizeGlobalSettings(null)).toEqual(DEFAULT_GLOBAL_SETTINGS);
  });

  it('Xuất / Nhập JSON cấu hình khứ hồi chuẩn xác & báo lỗi khi JSON hỏng', () => {
    const custom = createDefaultGlobalSettings();
    custom.defaults.thickness = 3;
    custom.holes.ovalSizes.D10 = { width: 11.5, length: 16 };
    custom.geometry.taiV.W = 45;
    custom.output.markDefaultEnabled = true;

    const json = exportGlobalSettingsJson(custom);
    const parsed = parseGlobalSettingsJson(json);
    expect(parsed.error).toBeNull();
    expect(parsed.settings).not.toBeNull();
    expect(parsed.settings!.defaults.thickness).toBe(3);
    expect(parsed.settings!.holes.ovalSizes.D10).toEqual({ width: 11.5, length: 16 });
    expect(parsed.settings!.geometry.taiV.W).toBe(45);
    expect(parsed.settings!.output.markDefaultEnabled).toBe(true);

    const bad = parseGlobalSettingsJson('{invalid json');
    expect(bad.settings).toBeNull();
    expect(bad.error).toContain('Không thể đọc JSON');
  });

  it('Áp dụng bảng lỗ động & thông số Cài đặt chung khi tạo sản phẩm mới + Nesting config', () => {
    const settings = createDefaultGlobalSettings();
    settings.defaults.wingPreset = 'V5';
    settings.defaults.thickness = 3;
    settings.defaults.ductType = 'EI-120';
    settings.defaults.holeShape = 'round';
    settings.defaults.boltSize = 'D10';
    settings.holes.roundSizes.D10 = 13;
    settings.holes.ovalSizes.D10 = { width: 12, length: 16 };
    settings.geometry.taiV = { L1: 55, L2: 50, W: 45, filletR: 6, chamferC: 6 };
    settings.output.nestingMargin = 5;
    settings.output.nestingCoEdge = true;

    const dynOval = getDynamicOvalPresets(settings);
    const dynRound = getDynamicRoundPresets(settings);
    expect(dynOval.find((o) => o.id === 'D10')?.ovalLength).toBe(16);
    expect(dynRound.find((r) => r.id === 'D10')?.diameter).toBe(13);

    const vBuilt = buildDefaultParamsWithSettings(
      'bich-v-vuong',
      createDefaultBichVParams(),
      settings,
    ) as BichVParams;
    expect(vBuilt.wingA).toBe(50);
    expect(vBuilt.wingB).toBe(50);
    expect(vBuilt.thickness).toBe(3);
    expect(vBuilt.ductType).toBe('EI-120');
    expect(vBuilt.holes.bodyHole.shape).toBe('round');
    expect(vBuilt.holes.bodyHole.diameter).toBe(13);

    const taiBuilt = buildDefaultParamsWithSettings(
      'tai-treo-v',
      createDefaultTaiTreoVParams(),
      settings,
    ) as TaiTreoVParams;
    expect(taiBuilt.L1).toBe(55);
    expect(taiBuilt.L2).toBe(50);
    expect(taiBuilt.W).toBe(45);

    const nestCfg = createNestingConfigFromSettings(settings);
    // Luôn khóa margin = 0 mm (máy Bodor tự Edge Seek 2–3 mm)
    expect(nestCfg.margin).toBe(0);
    expect(nestCfg.coEdge).toBe(true);
  });

  it('ComputeEngine tuân theo bù lắp ghép, EI-120 edge offset, bước lỗ tối đa và mộng Lego từ ctx.settings', () => {
    const settings = createDefaultGlobalSettings();
    settings.geometry.outwardWrapOffset = 8; // thay cho +5 mặc định -> L_CAD = 1000 + 8 + 80 = 1088
    settings.holes.standardMaxStep = 120; // thay cho 150 -> tăng số lỗ trên cạnh L
    settings.geometry.legoTabDivisor = 4; // thay cho 3 -> mộng Lego nhỏ hơn

    const baseV = createDefaultBichVParams();
    const resDefault = computeBichV(baseV, { itemNo: '1' });
    const resCustom = computeBichV(baseV, { itemNo: '1', settings });
    expect(resCustom.summary.metrics.L_CAD).toBe(1088);
    expect(resCustom.punchDrawing.kind).toBe('rect');
    if (resDefault.punchDrawing.kind === 'rect' && resCustom.punchDrawing.kind === 'rect') {
      expect(resCustom.punchDrawing.topSteps.length).toBeGreaterThan(
        resDefault.punchDrawing.topSteps.length,
      );
    }

    const ringBase = createDefaultVanhVTronParams();
    ringBase.segments = 2;
    const rDefault = computeVanhVTron(ringBase, { itemNo: '2' });
    const rCustom = computeVanhVTron(ringBase, { itemNo: '2', settings });
    expect(rCustom.summary.metrics.tabDepth).toBeLessThan(
      rDefault.summary.metrics.tabDepth as number,
    );
  });

  it('PDF pagination hỗ trợ tùy chọn Ngắt trang khi đổi LSX & Nesting gom duy nhất theo độ dày t', () => {
    const vRes = computeBichV(createDefaultBichVParams(), { itemNo: '1' });
    const entries = [
      { lsx: '10016', meta: { lsx: '10016', itemNo: '1', quantity: 1 }, result: vRes },
      { lsx: '10018', meta: { lsx: '10018', itemNo: '2', quantity: 1 }, result: vRes },
    ];
    expect(paginatePdfEntries(entries, 2, '', true)).toHaveLength(2);
    expect(paginatePdfEntries(entries, 2, '', false)).toHaveLength(1);

    const p3mm = createDefaultBichVParams();
    p3mm.thickness = 3;
    const res3mm = computeBichV(p3mm, { itemNo: '3' });
    const nesting = computeNestingLayout([
      {
        id: 'a',
        lsx: '10016',
        itemNo: '1',
        flangeType: 'bich-v-vuong',
        thickness: 2,
        quantity: 1,
        computed: vRes,
      },
      {
        id: 'b',
        lsx: '10018',
        itemNo: '2',
        flangeType: 'bich-v-vuong',
        thickness: 2,
        quantity: 1,
        computed: vRes,
      },
      {
        id: 'c',
        lsx: '10016',
        itemNo: '3',
        flangeType: 'bich-v-vuong',
        thickness: 3,
        quantity: 1,
        computed: res3mm,
      },
    ]);
    expect(nesting.groupSummaries.map((g) => g.thickness)).toEqual([2, 3]);
    expect(nesting.sheets.length).toBeGreaterThanOrEqual(2);
  });
});
