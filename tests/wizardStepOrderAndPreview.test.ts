import { describe, expect, it } from 'vitest';
import {
  buildItemFromWizardState,
  createBlankWizardState,
  getNextIncompleteRequiredStep,
  getRequiredStepsForWizard,
  isReadyToPreview,
  isReadyToSave,
  isWizardReadyToPreview,
  isWizardReadyToSave,
  type ProductChoiceId,
  type WizardState,
} from '../src/core/drawingWizard';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import { computeRectangularFlange } from '../src/core/rectFlangeBase';
import type { BichVParams, VanhVTronParams } from '../src/core/types';
import { computeVanhVTron } from '../src/flanges/vanh-v-tron/calculator';

describe('Thứ tự bước mới (Gia Công trước Đột Lỗ) & 2 mốc isReadyToPreview / isReadyToSave', () => {
  const settings = createDefaultGlobalSettings();

  it('1. Toàn bộ Bích chữ nhật đưa "fabrication" lên ngay sau "dimensions" và trước "holes" -> "holeType"', () => {
    const rectProducts: ProductChoiceId[] = [
      'v3',
      'v4',
      'v5',
      'bich-v8',
      'bich-v-tuy-chon',
      'bich-u-vuong',
    ];
    for (const pc of rectProducts) {
      const st: WizardState = {
        ...createBlankWizardState(settings),
        productChoice: pc,
        holesChoice: 'punch',
      };
      const steps = getRequiredStepsForWizard(st);
      const iDims = steps.indexOf('dimensions');
      const iFab = steps.indexOf('fabrication');
      const iHoles = steps.indexOf('holes');
      const iHoleType = steps.indexOf('holeType');
      expect(iDims).toBeGreaterThan(-1);
      expect(iFab).toBe(iDims + 1);
      expect(iHoles).toBe(iFab + 1);
      expect(iHoleType).toBe(iHoles + 1);
    }
  });

  it('2. Vành V tròn đưa "segments" lên ngay sau "dimensions" và trước "holes" -> "holeType"; Tai Treo giữ nguyên', () => {
    const vanhSteps = getRequiredStepsForWizard({
      ...createBlankWizardState(settings),
      productChoice: 'vanh-v-tron',
      holesChoice: 'punch',
    });
    expect(vanhSteps).toEqual([
      'product',
      'thickness',
      'vMaterial',
      'dimensions',
      'segments',
      'holes',
      'holeType',
    ]);

    const taiVSteps = getRequiredStepsForWizard({
      ...createBlankWizardState(settings),
      productChoice: 'tai-treo',
      accessoryType: 'tai-treo-v',
      holesChoice: 'punch',
    });
    expect(taiVSteps).toEqual([
      'product',
      'accessoryType',
      'thickness',
      'dimensions',
      'holes',
      'holeType',
    ]);

    const taiCustomSteps = getRequiredStepsForWizard({
      ...createBlankWizardState(settings),
      productChoice: 'tai-treo',
      accessoryType: 'tai-treo-tuy-chon',
      holesChoice: 'punch',
    });
    expect(taiCustomSteps).toEqual([
      'product',
      'accessoryType',
      'taiBaseShape',
      'thickness',
      'dimensions',
      'holes',
      'holeType',
      'tailRivets',
    ]);
  });

  it('3. Bích chữ nhật: chọn xong Gia Công (Tán đinh Ø4) dựng hình xem trước ngay (khung + Khấu Chấn + đinh tán Ø4, chưa lỗ bulong) nhưng khóa Lưu', () => {
    const blank = createBlankWizardState(settings);
    const atDims: WizardState = {
      ...blank,
      productChoice: 'v4',
      wingA: 40,
      wingB: 40,
      thickness: 2,
      vMaterial: 'default',
      orientation: 'outward',
      ductType: 'normal',
      L: 800,
      W: 500,
    };

    // Chưa chọn Gia Công -> chưa preview, chưa save
    expect(isReadyToPreview(atDims)).toBe(false);
    expect(isReadyToSave(atDims)).toBe(false);
    expect(getNextIncompleteRequiredStep(atDims)).toBe('fabrication');
    expect(buildItemFromWizardState(atDims, settings, 'p1', { allowPreview: true })).toBeNull();

    // Chọn xong Gia Công = Tán đinh Ø4 -> isReadyToPreview = true, isReadyToSave = false
    const atRivet: WizardState = {
      ...atDims,
      fabricationChoice: 'rivet',
      rivet: { ...atDims.rivet, mode: 'rivet', diameter: 4 },
      bendNotch: { ...atDims.bendNotch, enabled: true },
    };
    expect(isWizardReadyToPreview(atRivet)).toBe(true);
    expect(isWizardReadyToSave(atRivet)).toBe(false);
    expect(getNextIncompleteRequiredStep(atRivet)).toBe('holes');

    // buildItemFromWizardState mặc định (lưu) vẫn trả null
    expect(buildItemFromWizardState(atRivet, settings, 'p1')).toBeNull();

    // buildItemFromWizardState với allowPreview dựng được khung + đinh tán Ø4, tạm chưa có lỗ bulong
    const previewItem = buildItemFromWizardState(atRivet, settings, 'p1', { allowPreview: true });
    expect(previewItem).not.toBeNull();
    const previewParams = previewItem!.params as BichVParams;
    expect(previewParams.holes.enabled).toBe(false);
    expect(previewParams.rivet.mode).toBe('rivet');
    expect(previewParams.bendNotch?.enabled).toBe(true);

    const previewComputed = computeRectangularFlange('bich-v-vuong', previewParams, {
      lsx: '90001',
      itemNo: '1',
      settings,
    });
    expect(previewComputed.cncParts.length).toBeGreaterThan(0);
    // Đã có đinh tán trên cánh ôm nhưng chưa có lỗ bulong
    const rivetHoles = previewComputed.cncParts.flatMap((p) =>
      p.holes.filter((h) => h.kind === 'hole-rivet'),
    );
    const boltHoles = previewComputed.cncParts.flatMap((p) =>
      p.holes.filter((h) => h.kind === 'hole-corner' || h.kind === 'hole-body'),
    );
    expect(rivetHoles.length).toBeGreaterThan(0);
    expect(boltHoles.length).toBe(0);

    // Chọn tiếp Đột Lỗ -> Loại lỗ đột (Từ tâm ra biên) -> cập nhật live & mở khóa Lưu
    const atFull: WizardState = {
      ...atRivet,
      holesChoice: 'punch',
      holeTypeChoice: 'eus',
      holeSpecChosen: true,
      holeShapeChoice: 'oval',
      holeDistChoice: 'center-out',
      holes: {
        ...atRivet.holes,
        enabled: true,
        mode: 'center-out',
        customStep: 150,
        edgeMin: 40,
        edgeMax: 120,
      },
    };
    expect(isWizardReadyToPreview(atFull)).toBe(true);
    expect(isWizardReadyToSave(atFull)).toBe(true);
    const saveItem = buildItemFromWizardState(atFull, settings, 'p1');
    expect(saveItem).not.toBeNull();
    expect((saveItem!.params as BichVParams).holes.enabled).toBe(true);
    expect((saveItem!.params as BichVParams).holes.mode).toBe('center-out');
  });

  it('4. Vành V tròn: chọn xong Chia mảnh Lego dựng hình xem trước ngay (chưa lỗ bulong), chọn xong Đột Lỗ mới mở khóa Lưu', () => {
    const blank = createBlankWizardState(settings);
    const atDims: WizardState = {
      ...blank,
      productChoice: 'vanh-v-tron',
      thickness: 2,
      vMaterial: 'default',
      dIn: 600,
      rimWidth: 40,
    };
    expect(isReadyToPreview(atDims)).toBe(false);
    expect(isReadyToSave(atDims)).toBe(false);
    expect(getNextIncompleteRequiredStep(atDims)).toBe('segments');

    // Chọn xong 3 mảnh Lego -> dựng xem trước ngay (khớp nối Lego, chưa lỗ bulong), khóa Lưu
    const atSegments: WizardState = { ...atDims, segments: 3 };
    expect(isReadyToPreview(atSegments)).toBe(true);
    expect(isReadyToSave(atSegments)).toBe(false);
    expect(getNextIncompleteRequiredStep(atSegments)).toBe('holes');
    expect(buildItemFromWizardState(atSegments, settings, 'v1')).toBeNull();

    const previewItem = buildItemFromWizardState(atSegments, settings, 'v1', {
      allowPreview: true,
    });
    expect(previewItem).not.toBeNull();
    const previewParams = previewItem!.params as VanhVTronParams;
    expect(previewParams.segments).toBe(3);
    expect(previewParams.holesEnabled).toBe(false);

    const previewComputed = computeVanhVTron(previewParams, {
      lsx: '90002',
      itemNo: '1',
      settings,
    });
    expect(previewComputed.cncParts.length).toBeGreaterThan(0);
    expect(previewComputed.cncParts.every((p) => p.holes.length === 0)).toBe(true);

    // Chọn Đột Lỗ + Loại lỗ đột -> mở khóa Lưu & có lỗ bulong live
    const atFull: WizardState = {
      ...atSegments,
      holesChoice: 'punch',
      holeTypeChoice: 'eus',
      holeSpecChosen: true,
      holeShapeChoice: 'oval',
      circularHolesEnabled: true,
    };
    expect(isReadyToSave(atFull)).toBe(true);
    const saveItem = buildItemFromWizardState(atFull, settings, 'v1');
    expect(saveItem).not.toBeNull();
    expect((saveItem!.params as VanhVTronParams).holesEnabled).toBe(true);
  });
});
