import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildItemFromWizardState,
  createBlankWizardState,
  createParamsFromProductPreset,
  formatStepSummaryValue,
  getRequiredStepsForWizard,
  isStepCompleted,
  isWizardReady,
} from '../src/core/drawingWizard';
import {
  arrangeSingleItemParts,
  buildLayoutDxfPreviewData,
  buildNestingDxfPreviewSheets,
  exportSingleItemToDxf,
} from '../src/core/dxfExporter';
import { createDefaultGlobalSettings, createNestingConfigFromSettings } from '../src/core/globalSettings';
import { computeNestingLayout } from '../src/core/nestingEngine';
import { exportNestingPdfBlob, exportPdfToBlob } from '../src/core/pdfExporter';
import type {
  AnyFlangeParams,
  BichVParams,
  ComputedFlangeResult,
  Phase1FlangeId,
  ProductAddPresetId,
  TaiTreoTuyChonParams,
} from '../src/core/types';
import { getFlangeModule } from '../src/flanges/registry';

function assertFiniteNumber(val: number, ctx: string): void {
  expect(Number.isFinite(val), `${ctx} must be finite, got ${val}`).toBe(true);
}

function assertComputedHasNoNaN(res: ComputedFlangeResult, label: string): void {
  expect(res.cncParts.length, `${label}: cncParts non-empty`).toBeGreaterThan(0);
  for (const part of res.cncParts) {
    assertFiniteNumber(part.width, `${label}/${part.id}.width`);
    assertFiniteNumber(part.height, `${label}/${part.id}.height`);
    expect(part.width).toBeGreaterThan(0);
    expect(part.height).toBeGreaterThan(0);
    expect(part.contours.length, `${label}/${part.id}.contours non-empty`).toBeGreaterThan(0);
    for (const c of part.contours) {
      for (const v of c.vertices) {
        assertFiniteNumber(v.x, `${label}/${part.id}.contour.x`);
        assertFiniteNumber(v.y, `${label}/${part.id}.contour.y`);
        if (v.bulge !== undefined) assertFiniteNumber(v.bulge, `${label}/${part.id}.contour.bulge`);
      }
    }
    for (const h of part.holes) {
      for (const v of h.vertices) {
        assertFiniteNumber(v.x, `${label}/${part.id}.hole.x`);
        assertFiniteNumber(v.y, `${label}/${part.id}.hole.y`);
      }
    }
    for (const d of part.dimensions) {
      assertFiniteNumber(d.p1.x, `${label}/${part.id}.dim.p1.x`);
      assertFiniteNumber(d.p1.y, `${label}/${part.id}.dim.p1.y`);
      assertFiniteNumber(d.p2.x, `${label}/${part.id}.dim.p2.x`);
      assertFiniteNumber(d.p2.y, `${label}/${part.id}.dim.p2.y`);
    }
  }
}

describe('v2.2 Round 4 — Smoke test 10 sản phẩm, Lỗ tùy chọn gộp Loại lỗ đột & Rules-of-Hooks', () => {
  const settings = createDefaultGlobalSettings();

  it('1. Smoke test đủ 10 sản phẩm (+ Tai Treo tùy chọn Dáng U) qua 2D, DXF Preview, DXF Export, Nesting & PDF không lỗi và 0 NaN', () => {
    const presets: ProductAddPresetId[] = [
      'v3',
      'v4',
      'v5',
      'bich-v8',
      'bich-v-tuy-chon',
      'bich-u-vuong',
      'vanh-v-tron',
      'tai-treo-v',
      'tai-treo-u',
      'tai-treo-tuy-chon',
    ];

    const cases: Array<{ label: string; flangeType: Phase1FlangeId; params: AnyFlangeParams; vMaterial?: 'electro' | 'hot-dip' }> =
      presets.map((preset) => {
        const built = createParamsFromProductPreset(preset, settings);
        return { label: preset, flangeType: built.flangeType, params: built.params };
      });

    // Thêm biến thể Tai Treo tùy chọn Dáng U
    const taiCustomU = createParamsFromProductPreset('tai-treo-tuy-chon', settings);
    (taiCustomU.params as TaiTreoTuyChonParams).baseShape = 'u';
    cases.push({ label: 'tai-treo-tuy-chon-u', flangeType: taiCustomU.flangeType, params: taiCustomU.params });

    // Thêm tổ hợp biên Bích V: Không Đột, Bỏ 4 lỗ góc, Lỗ góc khác lỗ thân, Lỗ chính giữa, Tán đinh Ø4, Chia không đều L+W
    const vNoHole = createParamsFromProductPreset('v4', settings);
    (vNoHole.params as BichVParams).holes.enabled = false;
    cases.push({ label: 'v4-no-holes', flangeType: vNoHole.flangeType, params: vNoHole.params, vMaterial: 'electro' });

    const vSpecial = createParamsFromProductPreset('v5', settings);
    const vp = vSpecial.params as BichVParams;
    vp.holes.independentCornerHoles = true;
    vp.holes.cornerHole = { shape: 'oval', diameter: 10, ovalWidth: 10, ovalLength: 14, ovalOrientation: 'along' };
    vp.holes.bodyHole = { shape: 'round', diameter: 5, ovalWidth: 10, ovalLength: 14, ovalOrientation: 'along' };
    vp.rivet = { mode: 'rivet', diameter: 4, maxStep: 100 };
    cases.push({ label: 'v5-indep-rivet4', flangeType: vSpecial.flangeType, params: vp, vMaterial: 'hot-dip' });

    const vCenter = createParamsFromProductPreset('v3', settings);
    (vCenter.params as BichVParams).holes.mode = 'center-one';
    (vCenter.params as BichVParams).holes.skipCornerHoles = true;
    cases.push({ label: 'v3-center-skip-corner', flangeType: vCenter.flangeType, params: vCenter.params });

    const vSplitLW = createParamsFromProductPreset('bich-v-tuy-chon', settings);
    const sp = vSplitLW.params as BichVParams;
    sp.L = 2600;
    sp.W = 1600;
    sp.moduleSplit = { count: 2, customLengths: [1200], countW: 2, customLengthsW: [700] };
    cases.push({ label: 'v-tuy-chon-split-LW', flangeType: vSplitLW.flangeType, params: sp });

    const nestCfg = createNestingConfigFromSettings(settings);
    const pdfEntries: Array<{ lsx: string; meta: { lsx: string; itemNo: string; quantity: number; vMaterial?: 'electro' | 'hot-dip' }; result: ComputedFlangeResult }> = [];

    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const mod = getFlangeModule(c.flangeType);
      const res = mod.compute(c.params, {
        lsx: '10099',
        itemNo: String(i + 1),
        autoIndex: i + 1,
        settings,
      });

      assertComputedHasNoNaN(res, c.label);

      // Arrange + DXF Preview + DXF Export
      const arranged = arrangeSingleItemParts(res);
      const preview = buildLayoutDxfPreviewData(arranged, c.label, c.label, `${c.label}.dxf`, {
        includeDim: true,
        includeMark: true,
        colors: settings.output.dxfColors,
      });
      assertFiniteNumber(preview.minX, `${c.label}.dxfPreview.minX`);
      assertFiniteNumber(preview.maxX, `${c.label}.dxfPreview.maxX`);
      assertFiniteNumber(preview.minY, `${c.label}.dxfPreview.minY`);
      assertFiniteNumber(preview.maxY, `${c.label}.dxfPreview.maxY`);

      const dxfText = exportSingleItemToDxf(res, {
        includeDim: true,
        includeMark: true,
        colors: settings.output.dxfColors,
      });
      expect(dxfText.includes('NaN'), `${c.label}: DXF must not contain NaN`).toBe(false);
      expect(dxfText).toContain('AC1021');

      // Nesting preview (smart rotation)
      const nest = computeNestingLayout(
        [
          {
            id: c.label,
            lsx: '10099',
            itemNo: String(i + 1),
            flangeType: c.flangeType,
            thickness: c.params.thickness,
            quantity: 1,
            computed: res,
          },
        ],
        { ...nestCfg, rotationMode: 'smart', smartRotate: true },
      );
      const nestPreviewSheets = buildNestingDxfPreviewSheets('10099', nest);
      for (const sh of nestPreviewSheets) {
        assertFiniteNumber(sh.minX, `${c.label}.nest.minX`);
        assertFiniteNumber(sh.maxX, `${c.label}.nest.maxX`);
        assertFiniteNumber(sh.minY, `${c.label}.nest.minY`);
        assertFiniteNumber(sh.maxY, `${c.label}.nest.maxY`);
      }

      pdfEntries.push({
        lsx: '10099',
        meta: { lsx: '10099', itemNo: String(i + 1), quantity: 1, vMaterial: c.vMaterial },
        result: res,
      });
    }

    // PDF Đột (2 mục/trang) + PDF Trải tấm
    const punchPdf = exportPdfToBlob('10099', pdfEntries.slice(0, 6), {
      itemsPerPage: 2,
      roundSymmetricInteger: true,
      breakPageOnLsxChange: true,
    });
    expect(punchPdf.size).toBeGreaterThan(1000);

    const nestAll = computeNestingLayout(
      pdfEntries.slice(0, 4).map((e, idx) => ({
        id: `n-${idx}`,
        lsx: e.lsx,
        itemNo: e.meta.itemNo,
        flangeType: cases[idx].flangeType,
        thickness: cases[idx].params.thickness,
        quantity: 1,
        computed: e.result,
      })),
      nestCfg,
    );
    const nestPdf = exportNestingPdfBlob('10099', nestAll);
    expect(nestPdf.size).toBeGreaterThan(1000);
  });

  it('2. Gộp Lỗ tùy chọn vào bước Loại lỗ đột: tóm tắt 1 dòng chuẩn, Không Đột ẩn hoàn toàn và trạng thái rỗng an toàn', () => {
    const blank = createBlankWizardState(settings);
    expect(isWizardReady(blank)).toBe(false);
    expect(buildItemFromWizardState(blank, settings)).toBeNull();
    expect(computeNestingLayout([], createNestingConfigFromSettings(settings)).sheets).toHaveLength(0);

    const st = createBlankWizardState(settings);
    st.productChoice = 'v4';
    st.wingA = 40;
    st.wingB = 40;
    st.thickness = 2;
    st.vMaterial = 'default';
    st.orientation = 'outward';
    st.ductType = 'normal';
    st.L = 1000;
    st.W = 500;

    // Chọn Không Đột -> không có bước holeType (và không có bước specialHoles tách rời)
    st.holesChoice = 'none';
    const stepsNone = getRequiredStepsForWizard(st);
    expect(stepsNone).not.toContain('holeType');
    expect(stepsNone as string[]).not.toContain('specialHoles');
    expect(formatStepSummaryValue(st, 'holes')).toBe('Không Đột');

    // Chọn Đột Lỗ -> có holeType, không có specialHoles
    st.holesChoice = 'punch';
    const stepsPunch = getRequiredStepsForWizard(st);
    expect(stepsPunch).toContain('holeType');
    expect(stepsPunch as string[]).not.toContain('specialHoles');
    expect(formatStepSummaryValue(st, 'holes')).toBe('Đột Lỗ');

    st.holeTypeChoice = 'eus';
    st.holeSpecChosen = true;
    st.holeDistChoice = 'standard';
    st.holes.bodyHole = { shape: 'oval', diameter: 10, ovalWidth: 10, ovalLength: 14, ovalOrientation: 'along' };
    st.holes.cornerHole = { ...st.holes.bodyHole };
    expect(isStepCompleted(st, 'holeType')).toBe(true);
    expect(formatStepSummaryValue(st, 'holeType')).toBe('Tiêu chuẩn EUS (Oval 10×14) · Tiêu chuẩn');

    // Tích Bỏ 4 lỗ góc -> tóm tắt gọn trên 1 dòng
    st.holes.skipCornerHoles = true;
    expect(formatStepSummaryValue(st, 'holeType')).toBe('Tiêu chuẩn EUS (10×14) · Bỏ 4 lỗ góc');

    // Tích Lỗ góc khác lỗ còn lại (Góc 10×14, Thân Ø5)
    st.holes.skipCornerHoles = false;
    st.holes.independentCornerHoles = true;
    st.holes.bodyHole = { shape: 'round', diameter: 5, ovalWidth: 10, ovalLength: 14, ovalOrientation: 'along' };
    expect(formatStepSummaryValue(st, 'holeType')).toBe('Góc 10×14 · Thân Ø5 · TC');

    // Tích Lỗ chính giữa
    st.holes.independentCornerHoles = false;
    st.holes.bodyHole = { shape: 'oval', diameter: 10, ovalWidth: 10, ovalLength: 14, ovalOrientation: 'along' };
    st.holes.mode = 'center-one';
    expect(formatStepSummaryValue(st, 'holeType')).toBe('Tiêu chuẩn EUS (10×14) · 1 lỗ giữa');
  });

  it('3. Bộ kiểm tra tĩnh Rules-of-Hooks (scripts/check-hooks.mjs) đạt 0 vi phạm trên toàn bộ src/', () => {
    const scriptPath = path.resolve(process.cwd(), 'scripts/check-hooks.mjs');
    const out = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8' });
    expect(out).toContain('0 hook rule violations');
  });
});
