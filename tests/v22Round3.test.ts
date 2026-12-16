import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildItemFromWizardState,
  createBlankWizardState,
  createWizardStateFromItem,
  formatStepSummaryValue,
  generateRandomWizardState,
  getNextIncompleteRequiredStep,
  getRequiredStepsForWizard,
  isStepCompleted,
  isVMaterialFlangeType,
  isWizardReady,
  shouldShowVMaterial,
  type WizardState,
} from '../src/core/drawingWizard';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import { exportPdfToArrayBuffer } from '../src/core/pdfExporter';
import type { BichUParams, BichVParams, TaiTreoVParams, VanhVTronParams } from '../src/core/types';
import { V_MATERIAL_PDF_LABEL } from '../src/core/vMaterial';
import { computeBichU } from '../src/flanges/bich-u-vuong/calculator';
import { computeBichV } from '../src/flanges/bich-v-vuong/calculator';
import { getFlangeModule } from '../src/flanges/registry';
import { computeVanhVTron } from '../src/flanges/vanh-v-tron/calculator';

function makeRectDimensionsComplete(base: WizardState): WizardState {
  return {
    ...base,
    productChoice: 'v4',
    wingA: 40,
    wingB: 40,
    thickness: 2,
    vMaterial: 'default',
    orientation: 'outward',
    ductType: 'normal',
    L: 1000,
    W: 500,
  };
}

describe('Nâng cấp v2.2 Lượt 3 — Luồng bắt buộc Đột Lỗ/Gia Công, Vật Liệu V, Lỗ cách mép & Khấu Chấn', () => {
  it('1. Nhóm Bích vuông: chọn xong Kích thước -> Gia Công dựng hình xem trước, chọn đủ Đột Lỗ mới mở khóa Lưu', () => {
    const settings = createDefaultGlobalSettings();
    const blank = createBlankWizardState(settings, '26-03');
    expect(blank.vMaterial).toBeNull();
    expect(blank.holesChoice).toBeNull();
    expect(blank.holeDistChoice).toBeNull();
    expect(blank.holeSpecChosen).toBe(false);
    expect(blank.fabricationChoice).toBeNull();
    expect(blank.holes.customStep).toBeNull();
    expect(blank.holes.edgeMin).toBeNull();
    expect(blank.holes.edgeMax).toBeNull();

    // Sau khi chọn Sản phẩm V4 + Độ Dày 2mm nhưng CHƯA chọn Vật Liệu V -> bước kế tiếp bắt buộc là vMaterial
    const atThk: WizardState = { ...blank, productChoice: 'v4', wingA: 40, wingB: 40, thickness: 2 };
    expect(isStepCompleted(atThk, 'vMaterial')).toBe(false);
    expect(getNextIncompleteRequiredStep(atThk)).toBe('vMaterial');
    expect(formatStepSummaryValue(atThk, 'vMaterial')).toBeNull();

    const atDims = makeRectDimensionsComplete(blank);
    expect(isWizardReady(atDims)).toBe(false);
    expect(buildItemFromWizardState(atDims, settings)).toBeNull();
    expect(buildItemFromWizardState(atDims, settings, 'prev-0', { allowPreview: true })).toBeNull();
    // Thứ tự bước mới: Gia Công đứng ngay sau Kích thước và trước Đột Lỗ
    expect(getNextIncompleteRequiredStep(atDims)).toBe('fabrication');
    expect(formatStepSummaryValue(atDims, 'holes')).toBeNull();
    expect(formatStepSummaryValue(atDims, 'fabrication')).toBeNull();
    expect(formatStepSummaryValue(atDims, 'vMaterial')).toBe('Mặc định');

    // Chọn xong Gia Công = Hàn -> dựng được bản xem trước (chưa có lỗ bulong), bước kế tiếp là Đột Lỗ
    const atWeld: WizardState = {
      ...atDims,
      fabricationChoice: 'weld',
      rivet: { ...atDims.rivet, mode: 'weld' },
    };
    expect(getNextIncompleteRequiredStep(atWeld)).toBe('holes');
    expect(isWizardReady(atWeld)).toBe(false);
    const previewWeld = buildItemFromWizardState(atWeld, settings, 'prev-weld', { allowPreview: true });
    expect(previewWeld).not.toBeNull();
    expect((previewWeld!.params as BichVParams).holes.enabled).toBe(false);

    // Nhánh A: Không Đột -> hoàn tất Đột Lỗ & mở khóa Lưu
    const noPunchWeld: WizardState = {
      ...atWeld,
      holesChoice: 'none',
      holes: { ...atWeld.holes, enabled: false },
    };
    expect(isStepCompleted(noPunchWeld, 'holes')).toBe(true);
    expect(formatStepSummaryValue(noPunchWeld, 'holes')).toBe('Không Đột');
    expect(isWizardReady(noPunchWeld)).toBe(true);
    const builtNoPunch = buildItemFromWizardState(noPunchWeld, settings, 'no-punch');
    expect(builtNoPunch).not.toBeNull();
    expect((builtNoPunch!.params as BichVParams).holes.enabled).toBe(false);

    // Nhánh B: Gia Công = Tán đinh -> Đột Lỗ -> mở bước Loại lỗ đột; Theo yêu cầu phải nhập đủ Bước lỗ/Mép Min/Mép Max & chọn kiểu lỗ
    const atRivet: WizardState = {
      ...atDims,
      fabricationChoice: 'rivet',
      rivet: { ...atDims.rivet, mode: 'rivet' },
    };
    const punchMissingDist: WizardState = {
      ...atRivet,
      holesChoice: 'punch',
    };
    expect(isStepCompleted(punchMissingDist, 'holes')).toBe(true);
    expect(isStepCompleted(punchMissingDist, 'holeType')).toBe(false);
    expect(isWizardReady(punchMissingDist)).toBe(false);

    const punchCustomEmpty: WizardState = {
      ...punchMissingDist,
      holeTypeChoice: 'eus',
      holeDistChoice: 'custom',
      holeShapeChoice: 'oval',
      holeSpecChosen: true,
      holes: { ...punchMissingDist.holes, mode: 'custom' },
    };
    expect(isStepCompleted(punchCustomEmpty, 'holeType')).toBe(false);

    const readyRivet: WizardState = {
      ...punchCustomEmpty,
      holes: {
        ...punchCustomEmpty.holes,
        mode: 'custom',
        customStep: 150,
        edgeMin: 30,
        edgeMax: 120,
      },
    };
    expect(isStepCompleted(readyRivet, 'holeType')).toBe(true);
    expect(getNextIncompleteRequiredStep(readyRivet)).toBeNull();
    expect(isWizardReady(readyRivet)).toBe(true);
    const builtRivet = buildItemFromWizardState(readyRivet, settings, 'custom-rivet');
    expect(builtRivet).not.toBeNull();
    expect((builtRivet!.params as BichVParams).holes.mode).toBe('custom');
    expect((builtRivet!.params as BichVParams).rivet.mode).toBe('rivet');
  });

  it('2. Vành V tròn (Chia mảnh trước Đột Lỗ) & Tai Treo (giữ nguyên) đều bắt buộc chọn Đột Lỗ / Không Đột trước khi lưu', () => {
    const settings = createDefaultGlobalSettings();
    const blank = createBlankWizardState(settings, '26-04');

    // Vành V tròn: Chia mảnh Lego đứng trước Đột Lỗ; chọn xong Chia mảnh thì xem trước được nhưng chưa lưu được
    const vanhAtSeg: WizardState = {
      ...blank,
      productChoice: 'vanh-v-tron',
      thickness: 2,
      vMaterial: 'default',
      dIn: 500,
      rimWidth: 40,
      segments: 2,
    };
    const vanhSteps = getRequiredStepsForWizard(vanhAtSeg);
    expect(vanhSteps.indexOf('segments')).toBeLessThan(vanhSteps.indexOf('holes'));
    expect(isWizardReady(vanhAtSeg)).toBe(false);
    expect(getNextIncompleteRequiredStep(vanhAtSeg)).toBe('holes');

    const vanhPreview = buildItemFromWizardState(vanhAtSeg, settings, 'vanh-prev', {
      allowPreview: true,
    });
    expect(vanhPreview).not.toBeNull();
    expect((vanhPreview!.params as VanhVTronParams).holesEnabled).toBe(false);

    const vanhReady = buildItemFromWizardState(
      { ...vanhAtSeg, holesChoice: 'none', circularHolesEnabled: false },
      settings,
    );
    expect(vanhReady).not.toBeNull();
    expect((vanhReady!.params as VanhVTronParams).holesEnabled).toBe(false);

    // Tai Treo: giữ nguyên luồng bắt buộc
    const taiAtDims: WizardState = {
      ...blank,
      productChoice: 'tai-treo',
      accessoryType: 'tai-treo-v',
      thickness: 2,
      taiL1: 45,
      taiL2: 45,
      taiW: 40,
    };
    expect(getRequiredStepsForWizard(taiAtDims)).toContain('holes');
    expect(isWizardReady(taiAtDims)).toBe(false);
    expect(getNextIncompleteRequiredStep(taiAtDims)).toBe('holes');

    const taiNoPunch = buildItemFromWizardState(
      { ...taiAtDims, holesChoice: 'none', taiHolesEnabled: false },
      settings,
    );
    expect(taiNoPunch).not.toBeNull();
    expect((taiNoPunch!.params as TaiTreoVParams).holesEnabled).toBe(false);
  });

  it('3. Vật Liệu V: chỉ hiện cho nhóm Bích V & Vành V tròn; Mặc định không in lên PDF; Mạ Điện Phân & Mạ Nhúng Nóng in đúng và bảo toàn qua chỉnh sửa', () => {
    const settings = createDefaultGlobalSettings();
    const blank = createBlankWizardState(settings, '26-05');

    // Hiển thị đúng theo sản phẩm
    expect(shouldShowVMaterial({ ...blank, productChoice: 'v3' })).toBe(true);
    expect(shouldShowVMaterial({ ...blank, productChoice: 'v4' })).toBe(true);
    expect(shouldShowVMaterial({ ...blank, productChoice: 'v5' })).toBe(true);
    expect(shouldShowVMaterial({ ...blank, productChoice: 'bich-v8' })).toBe(true);
    expect(shouldShowVMaterial({ ...blank, productChoice: 'bich-v-tuy-chon' })).toBe(true);
    expect(shouldShowVMaterial({ ...blank, productChoice: 'vanh-v-tron' })).toBe(true);
    expect(shouldShowVMaterial({ ...blank, productChoice: 'bich-u-vuong' })).toBe(false);
    expect(shouldShowVMaterial({ ...blank, productChoice: 'tai-treo' })).toBe(false);

    expect(isVMaterialFlangeType('bich-u-vuong')).toBe(false);
    expect(isVMaterialFlangeType('tai-treo-v')).toBe(false);
    expect(isVMaterialFlangeType('bich-v-vuong')).toBe(true);
    expect(isVMaterialFlangeType('vanh-v-tron')).toBe(true);

    const readyV: WizardState = {
      ...makeRectDimensionsComplete(blank),
      holesChoice: 'punch',
      holeTypeChoice: 'eus',
      holeDistChoice: 'standard',
      holeShapeChoice: 'oval',
      holeSpecChosen: true,
      fabricationChoice: 'weld',
    };

    // Mặc định: không gán meta.vMaterial & không in dòng Vật liệu V:
    const builtDefault = buildItemFromWizardState({ ...readyV, vMaterial: 'default' }, settings, 'v-def')!;
    expect(builtDefault.meta.vMaterial).toBeUndefined();
    const resDefault = computeBichV(builtDefault.params as BichVParams);
    expect(resDefault.infoLines('26-05', builtDefault.meta).some((l) => l.label === V_MATERIAL_PDF_LABEL)).toBe(false);

    // Mạ Điện Phân & Mạ Nhúng Nóng trên Bích V + round-trip mở sửa
    for (const [mat, expectedText] of [
      ['electro', 'Mạ Điện Phân'],
      ['hot-dip', 'Mạ Nhúng Nóng'],
    ] as const) {
      const built = buildItemFromWizardState({ ...readyV, vMaterial: mat }, settings, `v-${mat}`)!;
      expect(built.meta.vMaterial).toBe(mat);
      const res = computeBichV(built.params as BichVParams);
      const lines = res.infoLines('26-05', built.meta);
      expect(lines.some((l) => l.label === V_MATERIAL_PDF_LABEL && l.value === expectedText)).toBe(true);

      const pdfBytes = new Uint8Array(
        exportPdfToArrayBuffer('26-05', [{ meta: built.meta, result: res }], {
          roundSymmetricInteger: true,
          itemsPerPage: 1,
        }),
      );
      expect(String.fromCharCode(...pdfBytes.slice(0, 5))).toBe('%PDF-');

      const reloaded = createWizardStateFromItem(built, '26-05', settings);
      expect(reloaded.vMaterial).toBe(mat);
      expect(isWizardReady(reloaded)).toBe(true);
    }

    // Vành V tròn với Mạ Nhúng Nóng
    const builtVanh = buildItemFromWizardState(
      {
        ...blank,
        productChoice: 'vanh-v-tron',
        thickness: 2,
        vMaterial: 'hot-dip',
        dIn: 500,
        rimWidth: 40,
        holesChoice: 'punch',
        holeTypeChoice: 'eus',
        holeShapeChoice: 'oval',
        holeSpecChosen: true,
        segments: 2,
      },
      settings,
      'vanh-hd',
    )!;
    const resVanh = computeVanhVTron(builtVanh.params as VanhVTronParams);
    const vanhLines = resVanh.infoLines('26-05', builtVanh.meta);
    expect(vanhLines.some((l) => l.label === V_MATERIAL_PDF_LABEL && l.value === 'Mạ Nhúng Nóng')).toBe(true);

    // Bích U không bao giờ in dòng Vật liệu V:
    const builtU = buildItemFromWizardState(
      {
        ...blank,
        productChoice: 'bich-u-vuong',
        wingA: 40,
        wingB: 40,
        uLipG: 10,
        thickness: 2,
        vMaterial: 'hot-dip',
        orientation: 'outward',
        L: 800,
        W: 400,
        holesChoice: 'punch',
        holeTypeChoice: 'eus',
        holeDistChoice: 'standard',
        holeShapeChoice: 'oval',
        holeSpecChosen: true,
        fabricationChoice: 'weld',
      },
      settings,
      'u-1',
    )!;
    expect(builtU.meta.vMaterial).toBeUndefined();
    const resU = computeBichU(builtU.params as BichUParams);
    expect(resU.infoLines('26-05', { ...builtU.meta, vMaterial: 'hot-dip' }).some((l) => l.label === V_MATERIAL_PDF_LABEL)).toBe(false);
  });

  it('4. generateRandomWizardState sinh đủ thông số & 0 lỗi validation qua 30 lần chạy', () => {
    const settings = createDefaultGlobalSettings();
    for (let i = 0; i < 30; i++) {
      const rnd = generateRandomWizardState(settings, '26-06');
      expect(isWizardReady(rnd)).toBe(true);
      const item = buildItemFromWizardState(rnd, settings);
      expect(item).not.toBeNull();
      const computed = getFlangeModule(item!.flangeType).compute(item!.params, {
        lsx: '26-06',
        itemNo: String(i + 1),
        autoIndex: i + 1,
        settings,
      });
      expect(computed.messages.some((m) => m.severity === 'error')).toBe(false);
    }
  });

  it('5. Đồng bộ thuật ngữ giao diện: Khấu Chấn, Lỗ cách mép, Vẽ lại, Vật Liệu V và bỏ nút 1 lỗ giữa trong Đột Lỗ', () => {
    const srcRoot = path.resolve(process.cwd(), 'src');
    const drawerSrc = fs.readFileSync(path.join(srcRoot, 'core/components/RightParamDrawer.tsx'), 'utf8');
    const settingsSrc = fs.readFileSync(path.join(srcRoot, 'core/components/GlobalSettingsModal.tsx'), 'utf8');
    const batchTableSrc = fs.readFileSync(path.join(srcRoot, 'batch/BatchTableViewport.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(srcRoot, 'App.tsx'), 'utf8');

    const oldNotchRegex = /d\u1ea5u ch\u1ea5n/i;
    expect(drawerSrc).toContain('Vẽ lại');
    expect(drawerSrc).toContain('Vật Liệu V');
    expect(drawerSrc).toContain('Lỗ cách mép');
    expect(drawerSrc).toContain('Khấu Chấn (1×2 mm)');
    expect(drawerSrc).not.toContain('Nhập số ' + 'tim lỗ');
    expect(drawerSrc).not.toMatch(oldNotchRegex);
    expect(drawerSrc).not.toContain("lbl: '1 lỗ giữa'");
    expect(drawerSrc).toContain('Lỗ chính giữa (1 lỗ tâm mỗi cạnh)');

    expect(settingsSrc).toContain('Khấu Chấn');
    expect(settingsSrc).not.toMatch(oldNotchRegex);

    expect(batchTableSrc).toContain('Vật Liệu V');
    expect(appSrc).not.toContain('Chế độ Vẽ là Phải Chọn — Sẵn sàng tạo sản phẩm mới');
  });
});
