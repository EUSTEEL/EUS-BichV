import {
  getOvalHoleSpecFromSettings,
} from './globalSettings';
import {
  createDefaultRectBoltConfig,
  DEFAULT_ACCESSORY_OVAL_HOLE,
  DEFAULT_OVAL_HOLE,
  formatCleanNumber,
  formatHoleSpecShort,
  hasActiveCustomEdgeHoles,
} from './holeDistribution';
import {
  createDefaultEndChamfer,
} from './standaloneBarBase';
import {
  DEFAULT_MARK_CONFIG,
  DEFAULT_MODULE_SPLIT,
  isRectFlangeId,
  isStandaloneBarId,
} from './thicknessGeometry';
import type {
  AccessoryId,
  AnyFlangeParams,
  BarShape,
  BatchFlangeItem,
  BendNotchConfig,
  BichUParams,
  BichVParams,
  DuctType,
  FlangeItemMeta,
  FlangeOrientation,
  GlobalSettings,
  HoleSpec,
  ModuleSplitConfig,
  OuterBarMode,
  Phase1FlangeId,
  ProductAddPresetId,
  RectBoltHoleConfig,
  RivetConfig,
  StandaloneBarEndChamfer,
  StandaloneBarNotch,
  TaiTreoBaseShape,
  TaiTreoTailRivetConfig,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
  VMaterial,
} from './types';
import { formatVMaterialLabel } from './vMaterial';

export type ProductChoiceId =
  | 'v3'
  | 'v4'
  | 'v5'
  | 'bich-v8'
  | 'bich-v-tuy-chon'
  | 'bich-u-vuong'
  | 'vanh-v-tron'
  | 'thanh-v-u'
  | 'tai-treo';

export type HoleTypeChoice = 'eus' | 'oval' | 'round';

export type WizardStepId =
  | 'product'
  | 'barShape'
  | 'barSpec'
  | 'accessoryType'
  | 'taiBaseShape'
  | 'wings'
  | 'uSpec'
  | 'thickness'
  | 'vMaterial'
  | 'orientation'
  | 'ductType'
  | 'dimensions'
  | 'segments'
  | 'tailRivets'
  | 'holes'
  | 'holeType'
  | 'outerBar'
  | 'holePosition'
  | 'fabrication';

export interface WizardState {
  lsx: string;
  itemNo: string;
  quantity: number;
  note: string;
  editingItemId: string | null;

  productChoice: ProductChoiceId | null;
  accessoryType: AccessoryId | null;
  taiBaseShape: TaiTreoBaseShape | null;

  /** Dáng thanh rời ('v' | 'u') và tùy chọn vát đầu / khấu tự do */
  barShape: BarShape | null;
  barVPreset: 'V30' | 'V40' | 'V50' | 'V80' | 'custom' | null;
  barEndChamfers: {
    left: StandaloneBarEndChamfer;
    right: StandaloneBarEndChamfer;
  };
  barFreeNotches: StandaloneBarNotch[];

  wingA: number | null;
  wingB: number | null;
  uLipG: number | null;
  uClosedCorners: boolean;

  thickness: number | null;
  /** Vật Liệu V (nhóm Bích V, Vành V tròn & Thanh V rời; bắt buộc chọn sau Độ Dày; ẩn với Thanh U) */
  vMaterial: VMaterial | null;
  orientation: FlangeOrientation | null;
  ductType: DuctType | null;

  L: number | null;
  W: number | null;

  dIn: number | null;
  rimWidth: number | null;
  segments: 1 | 2 | 3 | 4 | null;

  taiL1: number | null;
  taiL2: number | null;
  taiL3: number | null;
  taiW: number | null;
  tailRivets: TaiTreoTailRivetConfig;

  /** Trạng thái chọn bắt buộc theo triết lý "Vẽ là phải chọn" cho Đột Lỗ, Loại lỗ đột & Gia Công */
  holesChoice: 'punch' | 'none' | null;
  holeTypeChoice: HoleTypeChoice | null;
  customOvalW: number | null;
  customOvalL: number | null;
  customRoundD: number | null;
  holeDistChoice: 'standard' | 'custom' | 'center-out' | null;
  holeShapeChoice: 'oval' | 'round' | null;
  holeSpecChosen: boolean;
  fabricationChoice: 'weld' | 'rivet' | null;

  /** Cấu hình chi tiết lỗ & gia công */
  holes: RectBoltHoleConfig;
  circularHolesEnabled: boolean;
  circularHoleCount: number | null;
  circularHoleSpec: HoleSpec;
  bcd: number | null;
  legoTabWidth: number | null;
  legoTabDepth: number | null;
  legoClearance: number;

  taiHolesEnabled: boolean;
  taiHoleSpec: HoleSpec;
  taiKcDinh: number | null;

  outerBarMode: OuterBarMode;
  holeEdgeOffset: number | null;
  customOffset: number | null;
  rivet: RivetConfig;
  bendNotch: BendNotchConfig;
  moduleSplit: ModuleSplitConfig;

  expandedStep: WizardStepId | null;
}

export function isVMaterialFlangeType(
  fType: Phase1FlangeId | null,
  params?: AnyFlangeParams,
): boolean {
  if (fType === 'thanh-v-u') {
    return (params as ThanhVUParams | undefined)?.barShape !== 'u';
  }
  return (
    fType === 'bich-v-vuong' ||
    fType === 'bich-v8' ||
    fType === 'bich-v-tuy-chon' ||
    fType === 'vanh-v-tron'
  );
}

export function shouldShowVMaterial(state: WizardState): boolean {
  return (
    state.productChoice === 'v3' ||
    state.productChoice === 'v4' ||
    state.productChoice === 'v5' ||
    state.productChoice === 'bich-v8' ||
    state.productChoice === 'bich-v-tuy-chon' ||
    state.productChoice === 'vanh-v-tron' ||
    (state.productChoice === 'thanh-v-u' && state.barShape === 'v')
  );
}

export function createDefaultTailRivets(tailLen = 45): TaiTreoTailRivetConfig {
  return {
    diameter: 6,
    count: 2,
    symmetricWidth: true,
    edgeLeft: 10,
    edgeRight: 10,
    lengthAnchor: 'from-end',
    lengthOffset: Number((tailLen / 2).toFixed(1)),
  };
}

export function createBlankWizardState(
  settings: GlobalSettings,
  keepLsx = '',
): WizardState {
  const defaultOvalD8 = getOvalHoleSpecFromSettings(settings, 'D8');
  const defaultOvalD10 = getOvalHoleSpecFromSettings(settings, 'D10');
  const boltCfg = createDefaultRectBoltConfig();
  boltCfg.bodyHole = { ...defaultOvalD8 };
  boltCfg.cornerHole = { ...defaultOvalD8 };

  return {
    lsx: keepLsx,
    itemNo: '',
    quantity: 1,
    note: '',
    editingItemId: null,

    productChoice: null,
    accessoryType: null,
    taiBaseShape: null,

    barShape: null,
    barVPreset: null,
    barEndChamfers: {
      left: createDefaultEndChamfer(),
      right: createDefaultEndChamfer(),
    },
    barFreeNotches: [],

    wingA: null,
    wingB: null,
    uLipG: null,
    uClosedCorners: false,

    thickness: null,
    vMaterial: null,
    orientation: null,
    ductType: null,

    L: null,
    W: null,

    dIn: null,
    rimWidth: null,
    segments: null,

    taiL1: null,
    taiL2: null,
    taiL3: null,
    taiW: null,
    tailRivets: createDefaultTailRivets(45),

    holesChoice: null,
    holeTypeChoice: null,
    customOvalW: null,
    customOvalL: null,
    customRoundD: null,
    holeDistChoice: null,
    holeShapeChoice: null,
    holeSpecChosen: false,
    fabricationChoice: null,

    holes: boltCfg,
    circularHolesEnabled: true,
    circularHoleCount: null,
    circularHoleSpec: { ...defaultOvalD8 },
    bcd: null,
    legoTabWidth: null,
    legoTabDepth: null,
    legoClearance: settings.geometry.legoClearance ?? 0.2,

    taiHolesEnabled: true,
    taiHoleSpec: { ...defaultOvalD10 },
    taiKcDinh: null,

    outerBarMode: 'auto',
    holeEdgeOffset: null,
    customOffset: null,
    rivet: {
      mode: 'weld',
      diameter: settings.holes.rivetDiameter ?? 4,
      maxStep: settings.holes.rivetMaxStep ?? 100,
    },
    bendNotch: {
      enabled: settings.geometry.bendNotchEnabled ?? true,
      width: settings.geometry.bendNotchWidth ?? 1.0,
      depth: settings.geometry.bendNotchDepth ?? 2.0,
    },
    moduleSplit: { ...DEFAULT_MODULE_SPLIT, countW: 1, customLengthsW: [] },

    expandedStep: 'product',
  };
}

export function resolveFlangeTypeFromWizard(state: WizardState): Phase1FlangeId | null {
  switch (state.productChoice) {
    case 'v3':
    case 'v4':
    case 'v5':
      return 'bich-v-vuong';
    case 'bich-v8':
      return 'bich-v8';
    case 'bich-v-tuy-chon':
      return 'bich-v-tuy-chon';
    case 'bich-u-vuong':
      return 'bich-u-vuong';
    case 'vanh-v-tron':
      return 'vanh-v-tron';
    case 'thanh-v-u':
      return 'thanh-v-u';
    case 'tai-treo':
      return state.accessoryType;
    default:
      return null;
  }
}

export function getRequiredStepsForWizard(state: WizardState): WizardStepId[] {
  const steps: WizardStepId[] = ['product'];
  const pc = state.productChoice;
  if (!pc) return steps;

  const holeSteps: WizardStepId[] =
    state.holesChoice === 'punch' ? ['holes', 'holeType'] : ['holes'];

  if (pc === 'v3' || pc === 'v4' || pc === 'v5') {
    steps.push('thickness', 'vMaterial', 'orientation', 'ductType', 'dimensions', 'fabrication', ...holeSteps);
    return steps;
  }
  if (pc === 'bich-v8') {
    steps.push('thickness', 'vMaterial', 'orientation', 'dimensions', 'fabrication', ...holeSteps);
    return steps;
  }
  if (pc === 'bich-v-tuy-chon') {
    steps.push('wings', 'thickness', 'vMaterial', 'orientation', 'ductType', 'dimensions', 'fabrication', ...holeSteps);
    return steps;
  }
  if (pc === 'bich-u-vuong') {
    steps.push('uSpec', 'thickness', 'orientation', 'dimensions', 'fabrication', ...holeSteps);
    return steps;
  }
  if (pc === 'vanh-v-tron') {
    steps.push('thickness', 'vMaterial', 'dimensions', 'segments', ...holeSteps);
    return steps;
  }
  if (pc === 'thanh-v-u') {
    steps.push('barShape');
    if (!state.barShape) return steps;
    steps.push('barSpec', 'thickness');
    if (state.barShape === 'v') {
      steps.push('vMaterial');
    }
    steps.push('dimensions', 'fabrication', ...holeSteps);
    return steps;
  }
  if (pc === 'tai-treo') {
    steps.push('accessoryType');
    if (!state.accessoryType) return steps;
    if (state.accessoryType === 'tai-treo-tuy-chon') {
      steps.push('taiBaseShape', 'thickness', 'dimensions', ...holeSteps, 'tailRivets');
    } else {
      steps.push('thickness', 'dimensions', ...holeSteps);
    }
    return steps;
  }
  return steps;
}

export function isStepCompleted(state: WizardState, step: WizardStepId): boolean {
  switch (step) {
    case 'product':
      return state.productChoice !== null;
    case 'barShape':
      return state.barShape !== null;
    case 'barSpec':
      if (!state.barShape) return false;
      if (
        state.wingA === null ||
        state.wingA < 15 ||
        state.wingB === null ||
        state.wingB < 15
      ) {
        return false;
      }
      if (state.barShape === 'u') {
        return state.uLipG !== null && state.uLipG >= 4;
      }
      return true;
    case 'accessoryType':
      return state.accessoryType !== null;
    case 'taiBaseShape':
      return state.taiBaseShape !== null;
    case 'wings':
      return state.wingA !== null && state.wingA >= 15 && state.wingB !== null && state.wingB >= 15;
    case 'uSpec':
      return (
        state.wingA !== null &&
        state.wingA >= 15 &&
        state.wingB !== null &&
        state.wingB >= 15 &&
        state.uLipG !== null &&
        state.uLipG >= 4
      );
    case 'thickness':
      return state.thickness !== null && state.thickness > 0;
    case 'vMaterial':
      return shouldShowVMaterial(state) ? state.vMaterial !== null : true;
    case 'orientation':
      return state.orientation !== null;
    case 'ductType':
      return state.ductType !== null;
    case 'dimensions': {
      const fType = resolveFlangeTypeFromWizard(state);
      if (!fType) return false;
      if (fType === 'thanh-v-u') {
        return state.L !== null && Number.isFinite(state.L) && state.L >= 40;
      }
      if (fType === 'vanh-v-tron') {
        return state.dIn !== null && state.dIn >= 50 && state.rimWidth !== null && state.rimWidth >= 15;
      }
      if (fType === 'tai-treo-v') {
        return (
          state.taiL1 !== null &&
          state.taiL1 >= 10 &&
          state.taiL2 !== null &&
          state.taiL2 >= 10 &&
          state.taiW !== null &&
          state.taiW >= 12
        );
      }
      if (fType === 'tai-treo-u') {
        return (
          state.taiL1 !== null &&
          state.taiL1 >= 10 &&
          state.taiL2 !== null &&
          state.taiL2 >= 2 &&
          state.taiL3 !== null &&
          state.taiL3 >= 10 &&
          state.taiW !== null &&
          state.taiW >= 12
        );
      }
      if (fType === 'tai-treo-tuy-chon') {
        if (state.taiBaseShape === 'u') {
          return (
            state.taiL1 !== null &&
            state.taiL1 >= 10 &&
            state.taiL2 !== null &&
            state.taiL2 >= 2 &&
            state.taiL3 !== null &&
            state.taiL3 >= 10 &&
            state.taiW !== null &&
            state.taiW >= 12
          );
        }
        return (
          state.taiL1 !== null &&
          state.taiL1 >= 10 &&
          state.taiL2 !== null &&
          state.taiL2 >= 10 &&
          state.taiW !== null &&
          state.taiW >= 12
        );
      }
      return state.L !== null && state.L >= 80 && state.W !== null && state.W >= 80;
    }
    case 'holes':
      return state.holesChoice !== null;
    case 'holeType': {
      if (state.holesChoice !== 'punch') return true;
      if (!state.holeTypeChoice || !state.holeSpecChosen) return false;
      if (state.holeTypeChoice === 'oval') {
        if (
          state.customOvalW === null ||
          state.customOvalL === null ||
          !Number.isFinite(state.customOvalW) ||
          !Number.isFinite(state.customOvalL) ||
          state.customOvalW < 2 ||
          state.customOvalL < state.customOvalW
        ) {
          return false;
        }
      } else if (state.holeTypeChoice === 'round') {
        if (
          state.customRoundD === null ||
          !Number.isFinite(state.customRoundD) ||
          state.customRoundD < 2
        ) {
          return false;
        }
      }
      if (isWizardRectOrBar(state) && !state.holes.cornerHolesOnly) {
        if (state.holeDistChoice === null) return false;
        if (state.holeDistChoice === 'custom' || state.holeDistChoice === 'center-out') {
          if (
            state.holes.customStep === null ||
            !Number.isFinite(state.holes.customStep) ||
            state.holes.customStep <= 0 ||
            state.holes.edgeMin === null ||
            !Number.isFinite(state.holes.edgeMin) ||
            state.holes.edgeMin < 0 ||
            state.holes.edgeMax === null ||
            !Number.isFinite(state.holes.edgeMax) ||
            state.holes.edgeMax < state.holes.edgeMin
          ) {
            return false;
          }
        }
      }
      return true;
    }
    case 'fabrication':
      return isWizardRectOrBar(state) ? state.fabricationChoice !== null : true;
    case 'segments':
      return state.segments !== null;
    case 'tailRivets':
      return (
        state.tailRivets.count >= 2 &&
        state.tailRivets.diameter >= 2 &&
        state.tailRivets.edgeLeft > 0 &&
        state.tailRivets.edgeRight > 0 &&
        state.tailRivets.lengthOffset > 0
      );
    default:
      return true;
  }
}

export function getNextIncompleteRequiredStep(state: WizardState): WizardStepId | null {
  const req = getRequiredStepsForWizard(state);
  for (const s of req) {
    if (!isStepCompleted(state, s)) return s;
  }
  return null;
}

/**
 * Mốc 1 — Đủ điều kiện dựng hình xem trước (2D | Phôi 2D | 3D):
 * - Bích chữ nhật & Thanh V / Thanh U rời: chọn xong đến hết "Gia Công" (trước bước "Đột Lỗ").
 * - Vành V tròn: chọn xong đến hết "Chia mảnh Lego" (trước bước "Đột Lỗ").
 * - Tai Treo: giữ nguyên quy chuẩn cũ (đủ toàn bộ bước bắt buộc).
 */
export function isWizardReadyToPreview(state: WizardState): boolean {
  const fType = resolveFlangeTypeFromWizard(state);
  if (!fType) return false;
  const req = getRequiredStepsForWizard(state);
  if (isWizardRectOrBar(state) || fType === 'vanh-v-tron') {
    const holesIdx = req.indexOf('holes');
    const previewSteps = holesIdx >= 0 ? req.slice(0, holesIdx) : req;
    return previewSteps.every((s) => isStepCompleted(state, s));
  }
  return req.every((s) => isStepCompleted(state, s));
}

/**
 * Mốc 2 — Đủ điều kiện Lưu vẽ hàng loạt & Xuất PDF/DXF:
 * Bắt buộc hoàn thành 100% các bước (bao gồm Đột Lỗ và Loại lỗ đột nếu chọn Đột Lỗ).
 */
export function isWizardReadyToSave(state: WizardState): boolean {
  const fType = resolveFlangeTypeFromWizard(state);
  if (!fType) return false;
  const req = getRequiredStepsForWizard(state);
  return req.every((s) => isStepCompleted(state, s));
}

export const isReadyToPreview = isWizardReadyToPreview;
export const isReadyToSave = isWizardReadyToSave;

export function isWizardReady(state: WizardState): boolean {
  return isWizardReadyToSave(state);
}

export function buildItemFromWizardState(
  state: WizardState,
  _settings: GlobalSettings,
  itemId?: string,
  options?: { allowPreview?: boolean },
): BatchFlangeItem | null {
  const allowPreview = options?.allowPreview === true;
  if (allowPreview ? !isWizardReadyToPreview(state) : !isWizardReadyToSave(state)) {
    return null;
  }
  const fType = resolveFlangeTypeFromWizard(state);
  if (!fType) return null;

  const meta: FlangeItemMeta = {
    lsx: state.lsx.trim(),
    itemNo: state.itemNo.trim(),
    quantity: Math.max(1, Math.round(state.quantity || 1)),
    note: state.note.trim() ? state.note.trim() : undefined,
    ...(shouldShowVMaterial(state) && state.vMaterial && state.vMaterial !== 'default'
      ? { vMaterial: state.vMaterial }
      : {}),
  };
  const effectiveId = itemId ?? state.editingItemId ?? 'active-wizard-item';
  const thk = state.thickness!;

  if (fType === 'thanh-v-u') {
    const barHolesActive =
      state.holesChoice === 'punch' &&
      (isStepCompleted(state, 'holeType') || hasActiveCustomEdgeHoles(state.holes));
    const barParams: ThanhVUParams = {
      barShape: state.barShape ?? 'v',
      L: state.L!,
      wingA: state.wingA!,
      wingB: state.wingB!,
      lipG: state.barShape === 'u' ? (state.uLipG ?? 10) : 10,
      thickness: thk,
      holeEdgeOffset: state.holeEdgeOffset,
      holes: state.holes.cornerHolesOnly
        ? {
            ...structuredClone(state.holes),
            enabled: barHolesActive,
            cornerHolesOnly: true,
            skipCornerHoles: false,
            independentCornerHoles: false,
            cornerHole: { ...state.holes.bodyHole },
            mode: 'standard',
            customEdgeHoles: undefined,
          }
        : {
            ...structuredClone(state.holes),
            enabled: barHolesActive,
            mode:
              state.holes.mode === 'center-one'
                ? 'center-one'
                : (state.holeDistChoice ?? 'standard'),
          },
      rivet: {
        ...state.rivet,
        mode: state.fabricationChoice ?? 'weld',
      },
      bendNotch: { ...state.bendNotch },
      endChamfers: structuredClone(state.barEndChamfers),
      freeNotches: structuredClone(state.barFreeNotches),
    };
    return { id: effectiveId, flangeType: fType, meta, params: barParams };
  }

  if (fType === 'vanh-v-tron') {
    const circularHolesActive =
      state.holesChoice === 'punch' && isStepCompleted(state, 'holeType');
    const params: VanhVTronParams = {
      dIn: state.dIn!,
      rimWidth: state.rimWidth!,
      bcd: state.bcd,
      thickness: thk,
      holesEnabled: circularHolesActive,
      holeCount: state.circularHoleCount,
      holeSpec: structuredClone(state.circularHoleSpec),
      segments: state.segments!,
      legoTabWidth: state.legoTabWidth,
      legoTabDepth: state.legoTabDepth,
      legoClearance: state.legoClearance,
      mark: { ...DEFAULT_MARK_CONFIG },
    };
    return { id: effectiveId, flangeType: fType, meta, params };
  }

  if (fType === 'tai-treo-v') {
    const params: TaiTreoVParams = {
      L1: state.taiL1!,
      L2: state.taiL2!,
      W: state.taiW!,
      thickness: thk,
      kcDinh: state.taiKcDinh,
      holesEnabled: state.holesChoice === 'punch',
      holeSpec: structuredClone(state.taiHoleSpec),
    };
    return { id: effectiveId, flangeType: fType, meta, params };
  }

  if (fType === 'tai-treo-u') {
    const params: TaiTreoUParams = {
      L1: state.taiL1!,
      L2: state.taiL2!,
      L3: state.taiL3!,
      W: state.taiW!,
      thickness: thk,
      kcDinh: state.taiKcDinh,
      holesEnabled: state.holesChoice === 'punch',
      holeSpec: structuredClone(state.taiHoleSpec),
    };
    return { id: effectiveId, flangeType: fType, meta, params };
  }

  if (fType === 'tai-treo-tuy-chon') {
    const baseShape = state.taiBaseShape ?? 'v';
    const params: TaiTreoTuyChonParams = {
      baseShape,
      L1: state.taiL1!,
      L2: state.taiL2!,
      L3: state.taiL3 ?? 45,
      W: state.taiW!,
      thickness: thk,
      kcDinh: state.taiKcDinh,
      holesEnabled: state.holesChoice === 'punch',
      holeSpec: structuredClone(state.taiHoleSpec),
      tailRivets: { ...state.tailRivets },
    };
    return { id: effectiveId, flangeType: fType, meta, params };
  }

  const rectHolesActive =
    state.holesChoice === 'punch' &&
    (isStepCompleted(state, 'holeType') || hasActiveCustomEdgeHoles(state.holes));

  const baseRect: BichVParams = {
    L: state.L!,
    W: state.W!,
    wingA: fType === 'bich-v8' ? 30 : state.wingA!,
    wingB: fType === 'bich-v8' ? 80 : state.wingB!,
    thickness: thk,
    ductType: fType === 'bich-v8' || fType === 'bich-u-vuong' ? 'normal' : (state.ductType ?? 'normal'),
    orientation: state.orientation!,
    customOffset: state.customOffset,
    holeEdgeOffset: state.holeEdgeOffset,
    outerBarMode: state.outerBarMode,
    swapOuterBars: state.outerBarMode === 'short',
    holes: state.holes.cornerHolesOnly
      ? {
          ...structuredClone(state.holes),
          enabled: rectHolesActive,
          cornerHolesOnly: true,
          skipCornerHoles: false,
          independentCornerHoles: false,
          cornerHole: { ...state.holes.bodyHole },
          mode: 'standard',
          customEdgeHoles: undefined,
        }
      : {
          ...structuredClone(state.holes),
          enabled: rectHolesActive,
          mode:
            state.holes.mode === 'center-one'
              ? 'center-one'
              : (state.holeDistChoice ?? 'standard'),
        },
    rivet: {
      ...state.rivet,
      mode: state.fabricationChoice ?? 'weld',
    },
    bendNotch: { ...state.bendNotch },
    mark: { ...DEFAULT_MARK_CONFIG },
    moduleSplit: {
      count: state.moduleSplit.count,
      customLengths: [...state.moduleSplit.customLengths],
      countW: fType === 'bich-v-tuy-chon' ? (state.moduleSplit.countW ?? 1) : 1,
      customLengthsW: fType === 'bich-v-tuy-chon' ? [...(state.moduleSplit.customLengthsW ?? [])] : [],
    },
  };

  if (fType === 'bich-u-vuong') {
    const uParams: BichUParams = {
      ...baseRect,
      lipG: state.uLipG!,
      closedCorners: state.uClosedCorners,
    };
    return { id: effectiveId, flangeType: fType, meta, params: uParams };
  }

  return { id: effectiveId, flangeType: fType, meta, params: baseRect };
}

function inferHoleTypeFromSpec(spec: HoleSpec): {
  holeTypeChoice: HoleTypeChoice;
  customOvalW: number | null;
  customOvalL: number | null;
  customRoundD: number | null;
} {
  if (spec.shape === 'round') {
    return {
      holeTypeChoice: 'round',
      customOvalW: null,
      customOvalL: null,
      customRoundD: spec.diameter,
    };
  }
  if (Math.abs(spec.ovalWidth - 10) < 1e-6 && Math.abs(spec.ovalLength - 14) < 1e-6) {
    return {
      holeTypeChoice: 'eus',
      customOvalW: null,
      customOvalL: null,
      customRoundD: null,
    };
  }
  return {
    holeTypeChoice: 'oval',
    customOvalW: spec.ovalWidth,
    customOvalL: spec.ovalLength,
    customRoundD: null,
  };
}

export function applyParamsPatchToWizard(
  state: WizardState,
  nextParams: AnyFlangeParams,
): WizardState {
  const fType = resolveFlangeTypeFromWizard(state);
  if (!fType) return state;

  if (fType === 'thanh-v-u') {
    const p = nextParams as ThanhVUParams;
    const inferredPreset: WizardState['barVPreset'] =
      p.barShape === 'v'
        ? p.wingA === 30 && p.wingB === 30
          ? 'V30'
          : p.wingA === 40 && p.wingB === 40
            ? 'V40'
            : p.wingA === 50 && p.wingB === 50
              ? 'V50'
              : p.wingA === 30 && p.wingB === 80
                ? 'V80'
                : 'custom'
        : null;
    return {
      ...state,
      productChoice: 'thanh-v-u',
      barShape: p.barShape,
      barVPreset: inferredPreset,
      L: p.L,
      wingA: p.wingA,
      wingB: p.wingB,
      uLipG: p.barShape === 'u' ? p.lipG : state.uLipG,
      thickness: p.thickness,
      holeEdgeOffset: p.holeEdgeOffset,
      holesChoice: p.holes.enabled ? 'punch' : 'none',
      ...inferHoleTypeFromSpec(p.holes.bodyHole),
      holeDistChoice:
        p.holes.mode === 'custom'
          ? 'custom'
          : p.holes.mode === 'center-out'
            ? 'center-out'
            : 'standard',
      holeShapeChoice: p.holes.bodyHole.shape,
      holeSpecChosen: true,
      holes: structuredClone(p.holes),
      fabricationChoice: p.rivet.mode,
      rivet: { ...p.rivet },
      bendNotch: p.bendNotch ? { ...p.bendNotch } : state.bendNotch,
      barEndChamfers: p.endChamfers
        ? structuredClone(p.endChamfers)
        : {
            left: createDefaultEndChamfer(),
            right: createDefaultEndChamfer(),
          },
      barFreeNotches: Array.isArray(p.freeNotches) ? structuredClone(p.freeNotches) : [],
    };
  }

  if (fType === 'vanh-v-tron') {
    const p = nextParams as VanhVTronParams;
    return {
      ...state,
      dIn: p.dIn,
      rimWidth: p.rimWidth,
      bcd: p.bcd,
      thickness: p.thickness,
      holesChoice: p.holesEnabled ? 'punch' : 'none',
      ...inferHoleTypeFromSpec(p.holeSpec),
      holeShapeChoice: p.holeSpec.shape,
      holeSpecChosen: true,
      circularHolesEnabled: p.holesEnabled,
      circularHoleCount: p.holeCount,
      circularHoleSpec: structuredClone(p.holeSpec),
      segments: p.segments,
      legoTabWidth: p.legoTabWidth,
      legoTabDepth: p.legoTabDepth,
      legoClearance: p.legoClearance,
    };
  }

  if (fType === 'tai-treo-v') {
    const p = nextParams as TaiTreoVParams;
    return {
      ...state,
      taiL1: p.L1,
      taiL2: p.L2,
      taiW: p.W,
      thickness: p.thickness,
      holesChoice: p.holesEnabled ? 'punch' : 'none',
      ...inferHoleTypeFromSpec(p.holeSpec),
      holeShapeChoice: p.holeSpec.shape,
      holeSpecChosen: true,
      taiKcDinh: p.kcDinh,
      taiHolesEnabled: p.holesEnabled,
      taiHoleSpec: structuredClone(p.holeSpec),
    };
  }

  if (fType === 'tai-treo-u') {
    const p = nextParams as TaiTreoUParams;
    return {
      ...state,
      taiL1: p.L1,
      taiL2: p.L2,
      taiL3: p.L3,
      taiW: p.W,
      thickness: p.thickness,
      holesChoice: p.holesEnabled ? 'punch' : 'none',
      ...inferHoleTypeFromSpec(p.holeSpec),
      holeShapeChoice: p.holeSpec.shape,
      holeSpecChosen: true,
      taiKcDinh: p.kcDinh,
      taiHolesEnabled: p.holesEnabled,
      taiHoleSpec: structuredClone(p.holeSpec),
    };
  }

  if (fType === 'tai-treo-tuy-chon') {
    const p = nextParams as TaiTreoTuyChonParams;
    return {
      ...state,
      taiBaseShape: p.baseShape,
      taiL1: p.L1,
      taiL2: p.L2,
      taiL3: p.L3,
      taiW: p.W,
      thickness: p.thickness,
      holesChoice: p.holesEnabled ? 'punch' : 'none',
      ...inferHoleTypeFromSpec(p.holeSpec),
      holeShapeChoice: p.holeSpec.shape,
      holeSpecChosen: true,
      taiKcDinh: p.kcDinh,
      taiHolesEnabled: p.holesEnabled,
      taiHoleSpec: structuredClone(p.holeSpec),
      tailRivets: { ...p.tailRivets },
    };
  }

  const p = nextParams as BichVParams | BichUParams;
  return {
    ...state,
    productChoice:
      fType === 'bich-v-vuong'
        ? p.wingA === 30 && p.wingB === 30
          ? 'v3'
          : p.wingA === 50 && p.wingB === 50
            ? 'v5'
            : 'v4'
        : state.productChoice,
    L: p.L,
    W: p.W,
    wingA: p.wingA,
    wingB: p.wingB,
    uLipG: 'lipG' in p ? p.lipG : state.uLipG,
    uClosedCorners: 'closedCorners' in p ? p.closedCorners : state.uClosedCorners,
    thickness: p.thickness,
    orientation: p.orientation,
    ductType: p.ductType,
    customOffset: p.customOffset,
    holeEdgeOffset: p.holeEdgeOffset,
    outerBarMode: p.outerBarMode ?? (p.swapOuterBars ? 'short' : 'auto'),
    holesChoice: p.holes.enabled ? 'punch' : 'none',
    ...inferHoleTypeFromSpec(p.holes.bodyHole),
    holeDistChoice:
      p.holes.mode === 'custom'
        ? 'custom'
        : p.holes.mode === 'center-out'
          ? 'center-out'
          : 'standard',
    holeShapeChoice: p.holes.bodyHole.shape,
    holeSpecChosen: true,
    holes: structuredClone(p.holes),
    fabricationChoice: p.rivet.mode,
    rivet: { ...p.rivet },
    bendNotch: p.bendNotch ? { ...p.bendNotch } : state.bendNotch,
    moduleSplit: p.moduleSplit
      ? {
          count: p.moduleSplit.count,
          customLengths: [...p.moduleSplit.customLengths],
          countW: p.moduleSplit.countW ?? 1,
          customLengthsW: [...(p.moduleSplit.customLengthsW ?? [])],
        }
      : state.moduleSplit,
  };
}

export function createWizardStateFromItem(
  item: BatchFlangeItem,
  defaultLsx: string,
  settings: GlobalSettings,
): WizardState {
  const base = createBlankWizardState(settings, (item.meta.lsx ?? defaultLsx).trim());
  base.editingItemId = item.id;
  base.itemNo = item.meta.itemNo;
  base.quantity = Math.max(1, item.meta.quantity || 1);
  base.note = item.meta.note ?? '';
  base.vMaterial = isVMaterialFlangeType(item.flangeType, item.params)
    ? (item.meta.vMaterial ?? 'default')
    : null;
  base.expandedStep = null;

  if (item.flangeType === 'bich-v-vuong') {
    const p = item.params as BichVParams;
    base.productChoice =
      p.wingA === 30 && p.wingB === 30
        ? 'v3'
        : p.wingA === 50 && p.wingB === 50
          ? 'v5'
          : 'v4';
  } else if (item.flangeType === 'bich-v8') {
    base.productChoice = 'bich-v8';
  } else if (item.flangeType === 'bich-v-tuy-chon') {
    base.productChoice = 'bich-v-tuy-chon';
  } else if (item.flangeType === 'bich-u-vuong') {
    base.productChoice = 'bich-u-vuong';
  } else if (item.flangeType === 'vanh-v-tron') {
    base.productChoice = 'vanh-v-tron';
  } else if (item.flangeType === 'thanh-v-u') {
    base.productChoice = 'thanh-v-u';
    base.barShape = (item.params as ThanhVUParams).barShape;
  } else {
    base.productChoice = 'tai-treo';
    base.accessoryType = item.flangeType;
    if (item.flangeType === 'tai-treo-tuy-chon') {
      base.taiBaseShape = (item.params as TaiTreoTuyChonParams).baseShape;
    }
  }

  return applyParamsPatchToWizard(base, item.params);
}

export function getProductDisplayLabel(flangeType: Phase1FlangeId, params?: AnyFlangeParams): string {
  switch (flangeType) {
    case 'bich-v-vuong': {
      const p = params as BichVParams | undefined;
      if (p?.wingA === 30 && p?.wingB === 30) return 'V3';
      if (p?.wingA === 50 && p?.wingB === 50) return 'V5';
      return 'V4';
    }
    case 'bich-v8':
      return 'V8';
    case 'bich-v-tuy-chon':
      return 'Bích V tùy chọn';
    case 'bich-u-vuong':
      return 'Bích U';
    case 'vanh-v-tron':
      return 'Vành V tròn';
    case 'thanh-v-u':
      return (params as ThanhVUParams | undefined)?.barShape === 'u' ? 'Thanh U' : 'Thanh V';
    case 'tai-treo-v':
      return 'Tai V';
    case 'tai-treo-u':
      return 'Tai U';
    case 'tai-treo-tuy-chon':
      return 'Tai Treo tùy chọn';
  }
}

export function createParamsFromProductPreset(
  preset: ProductAddPresetId,
  settings: GlobalSettings,
): { flangeType: Phase1FlangeId; params: AnyFlangeParams; defaultQty: number } {
  const thk = settings.defaults.thickness || 2;
  const ovalD8 = { ...DEFAULT_OVAL_HOLE, ...getOvalHoleSpecFromSettings(settings, 'D8') };
  const ovalD10 = { ...DEFAULT_ACCESSORY_OVAL_HOLE, ...getOvalHoleSpecFromSettings(settings, 'D10') };

  if (preset === 'thanh-v' || preset === 'thanh-u') {
    return {
      flangeType: 'thanh-v-u',
      defaultQty: 1,
      params: {
        barShape: preset === 'thanh-u' ? 'u' : 'v',
        L: 1000,
        wingA: 40,
        wingB: 40,
        lipG: settings.geometry.uLipG ?? 10,
        thickness: thk,
        holeEdgeOffset: null,
        holes: {
          ...createDefaultRectBoltConfig(),
          bodyHole: { ...ovalD8 },
          cornerHole: { ...ovalD8 },
        },
        rivet: {
          mode: 'weld',
          diameter: settings.holes.rivetDiameter ?? 4,
          maxStep: settings.holes.rivetMaxStep ?? 100,
        },
        bendNotch: {
          enabled: settings.geometry.bendNotchEnabled ?? true,
          width: settings.geometry.bendNotchWidth ?? 1.0,
          depth: settings.geometry.bendNotchDepth ?? 2.0,
        },
        endChamfers: {
          left: createDefaultEndChamfer(),
          right: createDefaultEndChamfer(),
        },
        freeNotches: [],
      } satisfies ThanhVUParams,
    };
  }

  if (preset === 'vanh-v-tron') {
    return {
      flangeType: 'vanh-v-tron',
      defaultQty: 1,
      params: {
        dIn: 500,
        rimWidth: 40,
        bcd: null,
        thickness: thk,
        holesEnabled: true,
        holeCount: null,
        holeSpec: ovalD8,
        segments: 1,
        legoTabWidth: null,
        legoTabDepth: null,
        legoClearance: settings.geometry.legoClearance ?? 0.2,
        mark: { ...DEFAULT_MARK_CONFIG },
      } satisfies VanhVTronParams,
    };
  }

  if (preset === 'tai-treo-v') {
    return {
      flangeType: 'tai-treo-v',
      defaultQty: 10,
      params: {
        L1: settings.geometry.taiV.L1,
        L2: settings.geometry.taiV.L2,
        W: settings.geometry.taiV.W,
        thickness: thk,
        kcDinh: null,
        holesEnabled: true,
        holeSpec: ovalD10,
      } satisfies TaiTreoVParams,
    };
  }

  if (preset === 'tai-treo-u') {
    return {
      flangeType: 'tai-treo-u',
      defaultQty: 10,
      params: {
        L1: settings.geometry.taiU.L1,
        L2: settings.geometry.taiU.L2,
        L3: settings.geometry.taiU.L3,
        W: settings.geometry.taiU.W,
        thickness: thk,
        kcDinh: null,
        holesEnabled: true,
        holeSpec: ovalD10,
      } satisfies TaiTreoUParams,
    };
  }

  if (preset === 'tai-treo-tuy-chon') {
    return {
      flangeType: 'tai-treo-tuy-chon',
      defaultQty: 10,
      params: {
        baseShape: 'v',
        L1: settings.geometry.taiV.L1,
        L2: settings.geometry.taiV.L2,
        L3: settings.geometry.taiU.L3,
        W: settings.geometry.taiV.W,
        thickness: thk,
        kcDinh: null,
        holesEnabled: true,
        holeSpec: ovalD10,
        tailRivets: createDefaultTailRivets(settings.geometry.taiV.L2),
      } satisfies TaiTreoTuyChonParams,
    };
  }

  const wingA =
    preset === 'v3'
      ? 30
      : preset === 'v5'
        ? 50
        : preset === 'bich-v8'
          ? 30
          : preset === 'bich-v-tuy-chon'
            ? 40
            : 40;
  const wingB =
    preset === 'v3'
      ? 30
      : preset === 'v5'
        ? 50
        : preset === 'bich-v8'
          ? 80
          : preset === 'bich-v-tuy-chon'
            ? 45
            : 40;
  const fType: Phase1FlangeId =
    preset === 'v3' || preset === 'v4' || preset === 'v5'
      ? 'bich-v-vuong'
      : preset === 'bich-v8'
        ? 'bich-v8'
        : preset === 'bich-v-tuy-chon'
          ? 'bich-v-tuy-chon'
          : 'bich-u-vuong';

  const baseRect: BichVParams = {
    L: 1000,
    W: 500,
    wingA,
    wingB,
    thickness: preset === 'bich-v8' ? 3 : thk,
    ductType: 'normal',
    orientation: 'outward',
    customOffset: null,
    holeEdgeOffset: null,
    outerBarMode: 'auto',
    swapOuterBars: false,
    holes: {
      ...createDefaultRectBoltConfig(),
      bodyHole: { ...ovalD8 },
      cornerHole: { ...ovalD8 },
    },
    rivet: {
      mode: 'weld',
      diameter: settings.holes.rivetDiameter ?? 4,
      maxStep: settings.holes.rivetMaxStep ?? 100,
    },
    bendNotch: {
      enabled: settings.geometry.bendNotchEnabled ?? true,
      width: settings.geometry.bendNotchWidth ?? 1.0,
      depth: settings.geometry.bendNotchDepth ?? 2.0,
    },
    mark: { ...DEFAULT_MARK_CONFIG },
    moduleSplit: { ...DEFAULT_MODULE_SPLIT, countW: 1, customLengthsW: [] },
  };

  if (fType === 'bich-u-vuong') {
    return {
      flangeType: fType,
      defaultQty: 1,
      params: {
        ...baseRect,
        lipG: settings.geometry.uLipG ?? 10,
        closedCorners: false,
      } satisfies BichUParams,
    };
  }

  return {
    flangeType: fType,
    defaultQty: 1,
    params: baseRect,
  };
}

export function getProductPresetFromItem(item: BatchFlangeItem): ProductAddPresetId {
  if (item.flangeType === 'bich-v-vuong') {
    const p = item.params as BichVParams;
    if (p.wingA === 30 && p.wingB === 30) return 'v3';
    if (p.wingA === 50 && p.wingB === 50) return 'v5';
    return 'v4';
  }
  if (item.flangeType === 'thanh-v-u') {
    const p = item.params as ThanhVUParams;
    return p.barShape === 'u' ? 'thanh-u' : 'thanh-v';
  }
  return item.flangeType;
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Sinh ngẫu nhiên 1 sản phẩm hoàn chỉnh với thông số hợp lệ xưởng (0 lỗi validation)
 * để kiểm thử nhanh trên Bản Vẽ / Phôi 2D / 3D.
 */
export function generateRandomWizardState(
  settings: GlobalSettings,
  keepLsx = '',
): WizardState {
  const presets: ProductAddPresetId[] = [
    'v3',
    'v4',
    'v5',
    'bich-v8',
    'bich-v-tuy-chon',
    'bich-u-vuong',
    'thanh-v',
    'thanh-u',
    'vanh-v-tron',
    'tai-treo-v',
    'tai-treo-u',
    'tai-treo-tuy-chon',
  ];
  const chosen = pick(presets);
  const st = createBlankWizardState(settings, keepLsx);
  st.expandedStep = null;

  const thk = pick([1.5, 2, 3]);
  st.thickness = thk;

  if (chosen === 'thanh-v' || chosen === 'thanh-u') {
    st.productChoice = 'thanh-v-u';
    st.barShape = chosen === 'thanh-u' ? 'u' : 'v';
    if (chosen === 'thanh-v') {
      const vp = pick([
        { preset: 'V30' as const, a: 30, b: 30 },
        { preset: 'V40' as const, a: 40, b: 40 },
        { preset: 'V50' as const, a: 50, b: 50 },
        { preset: 'V80' as const, a: 30, b: 80 },
      ]);
      st.barVPreset = vp.preset;
      st.wingA = vp.a;
      st.wingB = vp.b;
      st.vMaterial = pick(['default', 'default', 'electro', 'hot-dip'] as const);
    } else {
      const up = pick([
        { a: 30, b: 30, g: 10 },
        { a: 40, b: 40, g: 10 },
        { a: 50, b: 50, g: 12 },
      ]);
      st.wingA = up.a;
      st.wingB = up.b;
      st.uLipG = up.g;
      st.vMaterial = null;
    }
    st.L = pick([500, 800, 1000, 1200, 1500]);
    st.quantity = pick([1, 2, 4]);
    const doPunch = Math.random() > 0.12;
    st.holesChoice = doPunch ? 'punch' : 'none';
    st.holeTypeChoice = doPunch ? 'eus' : null;
    st.holes.enabled = doPunch;
    st.holeDistChoice = 'standard';
    st.holes.mode = 'standard';
    st.holeShapeChoice = st.holes.bodyHole.shape;
    st.holeSpecChosen = doPunch;
    const fab = pick(['weld', 'weld', 'rivet'] as const);
    st.fabricationChoice = fab;
    st.rivet.mode = fab;
    return st;
  }

  if (chosen === 'vanh-v-tron') {
    st.productChoice = 'vanh-v-tron';
    st.vMaterial = pick(['default', 'default', 'electro', 'hot-dip'] as const);
    st.dIn = pick([300, 400, 500, 600, 800]);
    st.rimWidth = pick([35, 40, 45, 50]);
    st.segments = pick([1, 2, 3, 4] as const);
    st.quantity = pick([1, 2, 4]);
    const doPunch = Math.random() > 0.15;
    st.holesChoice = doPunch ? 'punch' : 'none';
    st.holeTypeChoice = doPunch ? 'eus' : null;
    st.circularHolesEnabled = doPunch;
    st.holeShapeChoice = st.circularHoleSpec.shape;
    st.holeSpecChosen = doPunch;
    return st;
  }

  if (chosen === 'tai-treo-v' || chosen === 'tai-treo-u' || chosen === 'tai-treo-tuy-chon') {
    st.productChoice = 'tai-treo';
    st.accessoryType = chosen;
    st.quantity = pick([10, 20, 30]);
    const doPunch = Math.random() > 0.15;
    st.holesChoice = doPunch ? 'punch' : 'none';
    st.holeTypeChoice = doPunch ? 'eus' : null;
    st.taiHolesEnabled = doPunch;
    st.taiHoleSpec = { ...DEFAULT_OVAL_HOLE, ...getOvalHoleSpecFromSettings(settings, 'D8') };
    st.holeShapeChoice = st.taiHoleSpec.shape;
    st.holeSpecChosen = doPunch;
    if (chosen === 'tai-treo-v') {
      st.taiL1 = pick([45, 50]);
      st.taiL2 = pick([45, 50]);
      st.taiW = pick([40, 50]);
    } else if (chosen === 'tai-treo-u') {
      st.taiL1 = pick([45, 50]);
      st.taiL2 = pick([35, 40, 45]);
      st.taiL3 = pick([45, 50]);
      st.taiW = pick([40, 50]);
    } else {
      const shape = pick(['v', 'u'] as const);
      st.taiBaseShape = shape;
      st.taiL1 = pick([45, 50]);
      st.taiL2 = shape === 'u' ? pick([35, 40]) : pick([45, 55, 60]);
      st.taiL3 = pick([45, 55, 60]);
      st.taiW = pick([45, 50, 60]);
      const tailLen = shape === 'u' ? st.taiL3 : st.taiL2;
      const dia = pick([5, 6, 7]);
      const count = st.taiW >= 55 ? pick([2, 3] as const) : 2;
      st.tailRivets = {
        diameter: dia,
        count,
        symmetricWidth: true,
        edgeLeft: 10,
        edgeRight: 10,
        lengthAnchor: 'from-end',
        lengthOffset: cleanCoordValue(tailLen / 2),
      };
    }
    return st;
  }

  // Nhóm Bích vuông
  st.orientation = pick(['outward', 'inward'] as const);
  const lenPairs: Array<[number, number]> = [
    [600, 400],
    [800, 400],
    [1000, 500],
    [1200, 600],
    [1400, 700],
    [1500, 800],
  ];
  const [rL, rW] = pick(lenPairs);
  st.L = rL;
  st.W = rW;
  st.quantity = pick([1, 2, 4, 6]);

  const doPunch = Math.random() > 0.12;
  st.holesChoice = doPunch ? 'punch' : 'none';
  st.holeTypeChoice = doPunch ? 'eus' : null;
  st.holes.enabled = doPunch;
  st.holeDistChoice = 'standard';
  st.holes.mode = 'standard';
  st.holeShapeChoice = st.holes.bodyHole.shape;
  st.holeSpecChosen = doPunch;
  const fab = pick(['weld', 'weld', 'rivet'] as const);
  st.fabricationChoice = fab;
  st.rivet.mode = fab;

  if (chosen === 'v3' || chosen === 'v4' || chosen === 'v5') {
    st.productChoice = chosen;
    st.vMaterial = pick(['default', 'default', 'electro', 'hot-dip'] as const);
    st.wingA = chosen === 'v3' ? 30 : chosen === 'v5' ? 50 : 40;
    st.wingB = st.wingA;
    st.ductType =
      chosen === 'v3'
        ? pick(['normal', 'EI-30', 'EI-45', 'EI-60'] as const)
        : pick(['normal', 'EI-30', 'EI-45', 'EI-60', 'EI-120'] as const);
  } else if (chosen === 'bich-v8') {
    st.productChoice = 'bich-v8';
    st.vMaterial = pick(['default', 'default', 'electro', 'hot-dip'] as const);
    st.wingA = 30;
    st.wingB = 80;
    st.ductType = 'normal';
  } else if (chosen === 'bich-v-tuy-chon') {
    st.productChoice = 'bich-v-tuy-chon';
    st.vMaterial = pick(['default', 'default', 'electro', 'hot-dip'] as const);
    st.wingA = pick([35, 40, 45]);
    st.wingB = pick([40, 45, 50]);
    st.ductType =
      st.wingA === st.wingB && (st.wingA === 40 || st.wingA === 50)
        ? pick(['normal', 'EI-30', 'EI-60', 'EI-120'] as const)
        : pick(['normal', 'EI-30', 'EI-45', 'EI-60'] as const);
  } else {
    st.productChoice = 'bich-u-vuong';
    st.vMaterial = 'default';
    const uPreset = pick([
      { a: 30, b: 30, g: 10 },
      { a: 40, b: 40, g: 10 },
      { a: 50, b: 50, g: 12 },
    ]);
    st.wingA = uPreset.a;
    st.wingB = uPreset.b;
    st.uLipG = uPreset.g;
    st.uClosedCorners = pick([false, true]);
    st.ductType = 'normal';
  }

  return st;
}

function cleanCoordValue(v: number): number {
  return Number(v.toFixed(1));
}

export function formatStepSummaryValue(state: WizardState, step: WizardStepId): string | null {
  switch (step) {
    case 'product':
      if (!state.productChoice) return null;
      if (state.productChoice === 'v3') return 'V3 (30×30)';
      if (state.productChoice === 'v4') return 'V4 (40×40)';
      if (state.productChoice === 'v5') return 'V5 (50×50)';
      if (state.productChoice === 'bich-v8') return 'V8 (80×30)';
      if (state.productChoice === 'bich-v-tuy-chon') return 'Bích V tùy chọn';
      if (state.productChoice === 'bich-u-vuong') return 'Bích U';
      if (state.productChoice === 'thanh-v-u') return 'Thanh V / Thanh U rời';
      if (state.productChoice === 'vanh-v-tron') return 'Vành V tròn';
      if (state.productChoice === 'tai-treo') return 'Tai Treo';
      return null;
    case 'barShape':
      if (!state.barShape) return null;
      return state.barShape === 'u' ? 'Thanh U (A×B×G)' : 'Thanh V (A×B)';
    case 'barSpec':
      if (!state.barShape || state.wingA === null || state.wingB === null) return null;
      if (state.barShape === 'u') {
        if (state.uLipG === null) return null;
        return `U${formatCleanNumber(state.wingA)}×${formatCleanNumber(state.wingB)}×${formatCleanNumber(state.uLipG)} mm`;
      }
      return `V${formatCleanNumber(state.wingA)}×${formatCleanNumber(state.wingB)} mm`;
    case 'accessoryType':
      if (!state.accessoryType) return null;
      return state.accessoryType === 'tai-treo-v'
        ? 'Tai V'
        : state.accessoryType === 'tai-treo-u'
          ? 'Tai U'
          : 'Tai Treo tùy chọn';
    case 'taiBaseShape':
      if (!state.taiBaseShape) return null;
      return state.taiBaseShape === 'u' ? 'Dáng U (chữ U)' : 'Dáng V (chữ L)';
    case 'wings':
      if (state.wingA === null || state.wingB === null) return null;
      return `V${formatCleanNumber(state.wingA)}×${formatCleanNumber(state.wingB)} mm`;
    case 'uSpec':
      if (state.wingA === null || state.wingB === null || state.uLipG === null) return null;
      return `U${formatCleanNumber(state.wingA)}×${formatCleanNumber(state.wingB)}×${formatCleanNumber(state.uLipG)} (${state.uClosedCorners ? 'Kín 4 góc' : 'Hở 4 góc'})`;
    case 'thickness':
      if (state.thickness === null) return null;
      return `${formatCleanNumber(state.thickness)}mm`;
    case 'vMaterial':
      return state.vMaterial ? formatVMaterialLabel(state.vMaterial) : null;
    case 'orientation':
      if (!state.orientation) return null;
      return state.orientation === 'outward' ? 'Quay Ngoài' : 'Quay Trong';
    case 'ductType':
      if (!state.ductType) return null;
      return state.ductType === 'normal' ? 'Thường' : state.ductType;
    case 'dimensions': {
      const fType = resolveFlangeTypeFromWizard(state);
      if (fType === 'thanh-v-u') {
        if (state.L === null) return null;
        return `L = ${formatCleanNumber(state.L)} mm`;
      }
      if (fType === 'vanh-v-tron') {
        if (state.dIn === null || state.rimWidth === null) return null;
        return `Ø${formatCleanNumber(state.dIn)} · Vành ${formatCleanNumber(state.rimWidth)} mm`;
      }
      if (fType === 'tai-treo-v') {
        if (state.taiL1 === null || state.taiL2 === null || state.taiW === null) return null;
        return `W=${formatCleanNumber(state.taiW)} · L1=${formatCleanNumber(state.taiL1)} · L2=${formatCleanNumber(state.taiL2)} mm`;
      }
      if (fType === 'tai-treo-u' || (fType === 'tai-treo-tuy-chon' && state.taiBaseShape === 'u')) {
        if (
          state.taiL1 === null ||
          state.taiL2 === null ||
          state.taiL3 === null ||
          state.taiW === null
        ) {
          return null;
        }
        return `W=${formatCleanNumber(state.taiW)} · L1=${formatCleanNumber(state.taiL1)} · L2=${formatCleanNumber(state.taiL2)} · L3=${formatCleanNumber(state.taiL3)} mm`;
      }
      if (fType === 'tai-treo-tuy-chon') {
        if (state.taiL1 === null || state.taiL2 === null || state.taiW === null) return null;
        return `W=${formatCleanNumber(state.taiW)} · L1=${formatCleanNumber(state.taiL1)} · L2=${formatCleanNumber(state.taiL2)} mm`;
      }
      if (state.L === null || state.W === null) return null;
      return `${formatCleanNumber(state.L)} × ${formatCleanNumber(state.W)} mm`;
    }
    case 'holes': {
      if (state.holesChoice === null) return null;
      return state.holesChoice === 'none' ? 'Không Đột' : 'Đột Lỗ';
    }
    case 'holeType': {
      if (state.holesChoice !== 'punch') return null;
      const fType = resolveFlangeTypeFromWizard(state);
      const activeSpec: HoleSpec = isWizardRectOrBar(state)
        ? state.holes.bodyHole
        : fType === 'vanh-v-tron'
          ? state.circularHoleSpec
          : state.taiHoleSpec;

      const formatCompactHole = (spec: HoleSpec): string =>
        spec.shape === 'oval'
          ? `${formatCleanNumber(spec.ovalWidth)}×${formatCleanNumber(spec.ovalLength)}`
          : `Ø${formatCleanNumber(spec.diameter)}`;

      let typeLabel: string | null = null;
      let typeLabelCompact: string | null = null;
      if (state.holeTypeChoice === 'eus') {
        const dim = `${formatCleanNumber(activeSpec.ovalWidth)}×${formatCleanNumber(activeSpec.ovalLength)}`;
        typeLabel = `Tiêu chuẩn EUS (Oval ${dim})`;
        typeLabelCompact = `Tiêu chuẩn EUS (${dim})`;
      } else if (state.holeTypeChoice === 'oval') {
        if (state.holeSpecChosen && state.customOvalW !== null && state.customOvalL !== null) {
          const dim = `${formatCleanNumber(state.customOvalW)}×${formatCleanNumber(state.customOvalL)}`;
          typeLabel = `Oval ${dim}`;
          typeLabelCompact = `Oval ${dim}`;
        } else {
          typeLabel = 'Oval (chưa nhập Rộng×Dài)';
        }
      } else if (state.holeTypeChoice === 'round') {
        if (state.holeSpecChosen && state.customRoundD !== null) {
          const dim = `Ø${formatCleanNumber(state.customRoundD)}`;
          typeLabel = `Tròn ${dim}`;
          typeLabelCompact = `Tròn ${dim}`;
        } else {
          typeLabel = 'Tròn (chưa nhập Ø)';
        }
      } else if (state.holeSpecChosen) {
        typeLabel = formatHoleSpecShort(activeSpec);
        typeLabelCompact = typeLabel;
      }

      if (!isWizardRectOrBar(state)) {
        return typeLabel;
      }

      if (state.holes.cornerHolesOnly) {
        if (typeLabel) {
          return `${typeLabelCompact ?? typeLabel} · Chỉ có lỗ góc`;
        }
        return 'Chỉ có lỗ góc (chưa chọn loại lỗ)';
      }

      const skipCorner = state.holes.skipCornerHoles;
      const indepCorner = state.holes.independentCornerHoles;
      const isCenterOne = state.holes.mode === 'center-one';
      const hasCustomEdges = hasActiveCustomEdgeHoles(state.holes);

      const distLabel = isCenterOne
        ? '1 lỗ giữa'
        : state.holeDistChoice === 'center-out'
          ? 'Từ tâm ra biên'
          : state.holeDistChoice === 'custom'
            ? 'Theo yêu cầu'
            : state.holeDistChoice === 'standard'
              ? 'Tiêu chuẩn'
              : null;
      const distShort = isCenterOne
        ? '1 lỗ giữa'
        : state.holeDistChoice === 'center-out'
          ? 'Tâm→biên'
          : state.holeDistChoice === 'custom'
            ? 'YC'
            : state.holeDistChoice === 'standard'
              ? 'TC'
              : null;

      if (!typeLabel && !distLabel) return null;

      const customSuffix = hasCustomEdges ? ' · Tùy chỉnh lỗ' : '';

      if (indepCorner && state.holeSpecChosen) {
        const cornerCompact = formatCompactHole(state.holes.cornerHole);
        const bodyCompact = formatCompactHole(state.holes.bodyHole);
        const parts: string[] = [];
        if (skipCorner) {
          parts.push('Bỏ lỗ góc', `Thân ${bodyCompact}`);
        } else {
          parts.push(`Góc ${cornerCompact}`, `Thân ${bodyCompact}`);
        }
        if (distShort) parts.push(distShort);
        if (hasCustomEdges) parts.push('Tùy chỉnh lỗ');
        return parts.join(' · ');
      }

      if (typeLabel && distLabel) {
        if (skipCorner || isCenterOne || hasCustomEdges) {
          const parts: string[] = [typeLabelCompact ?? typeLabel];
          if (skipCorner) parts.push(isWizardStandaloneBar(state) ? 'Bỏ lỗ góc' : 'Bỏ 4 lỗ góc');
          if (isCenterOne) {
            parts.push('1 lỗ giữa');
          } else if (state.holeDistChoice === 'center-out') {
            parts.push('Từ tâm ra biên');
          } else if (state.holeDistChoice === 'custom') {
            parts.push('Theo yêu cầu');
          }
          if (hasCustomEdges) parts.push(isWizardStandaloneBar(state) ? 'Tùy chỉnh lỗ' : 'Tùy chỉnh cạnh');
          return parts.join(' · ');
        }
        return `${typeLabel} · ${distLabel}`;
      }
      if (typeLabel) return `${typeLabel} (chưa chọn chia lỗ)${customSuffix}`;
      return `${distLabel} (chưa chọn loại lỗ)${customSuffix}`;
    }
    case 'fabrication': {
      if (!isWizardRectOrBar(state) || state.fabricationChoice === null) return null;
      const conn =
        state.fabricationChoice === 'rivet'
          ? `Tán đinh Ø${formatCleanNumber(state.rivet.diameter)}`
          : 'Hàn';
      if (isWizardStandaloneBar(state)) {
        const parts: string[] = [conn];
        parts.push(state.bendNotch.enabled ? 'Khấu chấn' : 'Không khấu chấn');
        const chamferEnds =
          (state.barEndChamfers.left.enabled ? 1 : 0) +
          (state.barEndChamfers.right.enabled ? 1 : 0);
        if (chamferEnds > 0) {
          parts.push(chamferEnds === 2 ? 'Vát 2 đầu' : 'Vát 1 đầu');
        }
        if (state.barFreeNotches.length > 0) {
          parts.push(`${state.barFreeNotches.length} vết khấu`);
        }
        return parts.join(' · ');
      }
      const cL = state.moduleSplit.count;
      const fType = resolveFlangeTypeFromWizard(state);
      const cW = fType === 'bich-v-tuy-chon' ? (state.moduleSplit.countW ?? 1) : 1;
      const splitTxt =
        cL <= 1 && cW <= 1
          ? 'Không chia'
          : cW > 1
            ? `L:${cL} · W:${cW}`
            : `Chia ${cL} đoạn`;
      return `${conn} · ${splitTxt}`;
    }
    case 'segments':
      if (!state.segments) return null;
      return state.segments === 1 ? 'Không chia (1 mảnh)' : `${state.segments} mảnh Lego`;
    case 'tailRivets': {
      const tr = state.tailRivets;
      const edgeTxt = tr.symmetricWidth
        ? `mép ${formatCleanNumber(tr.edgeLeft, 1)}`
        : `${formatCleanNumber(tr.edgeLeft, 1)}/${formatCleanNumber(tr.edgeRight, 1)}`;
      return `${tr.count}×Ø${formatCleanNumber(tr.diameter)} · ${edgeTxt} mm`;
    }
    default:
      return null;
  }
}

export function shouldShowDuctStep(state: WizardState): boolean {
  const fType = resolveFlangeTypeFromWizard(state);
  return fType === 'bich-v-vuong' || fType === 'bich-v-tuy-chon';
}

export function isWizardRectFlange(state: WizardState): boolean {
  const fType = resolveFlangeTypeFromWizard(state);
  return fType !== null && isRectFlangeId(fType);
}

export function isWizardStandaloneBar(state: WizardState): boolean {
  const fType = resolveFlangeTypeFromWizard(state);
  return fType !== null && isStandaloneBarId(fType);
}

export function isWizardRectOrBar(state: WizardState): boolean {
  return isWizardRectFlange(state) || isWizardStandaloneBar(state);
}
