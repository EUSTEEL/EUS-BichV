import React, { useEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Dices,
  PanelLeftClose,
  Plus,
  RotateCcw,
  Save,
  Settings,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  formatStepSummaryValue,
  getNextIncompleteRequiredStep,
  getRequiredStepsForWizard,
  isStepCompleted,
  isWizardReadyToPreview,
  isWizardReadyToSave,
  isWizardRectFlange,
  isWizardRectOrBar,
  isWizardStandaloneBar,
  resolveFlangeTypeFromWizard,
  type ProductChoiceId,
  type WizardState,
  type WizardStepId,
} from '../drawingWizard';
import { getEusStandardOvalSpec } from '../globalSettings';
import { formatCleanNumber, hasActiveCustomEdgeHoles } from '../holeDistribution';
import {
  BAR_U_PRESETS,
  BAR_V_PRESETS,
  computeChamferAngleDeg,
  getStandaloneBarDefaultHoleEdgeOffset,
} from '../standaloneBarBase';
import {
  getDefaultAssemblyOffset,
  getDefaultHoleEdgeOffset,
  getRectGeometryMode,
  resolveEffectiveOuterBarAxis,
  resolveModuleSplitPlan,
} from '../thicknessGeometry';
import type {
  AccessoryId,
  BarNotchAnchor,
  BarWingKey,
  ComputedFlangeResult,
  DuctType,
  GlobalSettings,
  HoleSpec,
  OuterBarMode,
  RectFlangeId,
  StandaloneBarEndChamfer,
  StandaloneBarNotch,
} from '../types';
import { V_MATERIAL_OPTIONS } from '../vMaterial';
import { HoleSpecEditor } from './HoleSpecEditor';
import { NumericDraftInput } from './NumericDraftInput';

interface RightParamDrawerProps {
  state: WizardState;
  globalSettings: GlobalSettings;
  computed: ComputedFlangeResult | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onChangeState: (updater: (prev: WizardState) => WizardState) => void;
  onResetCurrent: () => void;
  onRandomize: () => void;
  onSaveOrUpdate: () => void;
  onSaveAsTemplate?: () => void;
  focusDimensionSignal?: number;
  onCancelEdit: () => void;
  onOpenSettingsGeometry: () => void;
  onOpenEdgeHoleEditor?: () => void;
}

const INPUT_DARK =
  'w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs font-medium text-white tabular-nums placeholder:text-slate-500 focus:border-sky-400 focus:outline-none';
const LBL_DARK = 'mb-1 block text-[10.5px] font-medium text-slate-400';

interface SummaryAccordionProps {
  title: string;
  summaryValue: string | null;
  isOpen: boolean;
  completed: boolean;
  isNextPrompt?: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

const SummaryAccordion: React.FC<SummaryAccordionProps> = ({
  title,
  summaryValue,
  isOpen,
  completed,
  isNextPrompt = false,
  onToggle,
  children,
}) => {
  const borderCls = isOpen
    ? isNextPrompt
      ? 'border-sky-400 bg-[#111722] ring-1 ring-sky-400/40'
      : 'border-sky-500/75 bg-[#111722]'
    : completed
      ? 'border-slate-800/90 bg-[#0F141D] hover:border-slate-600'
      : 'border-slate-800/80 bg-[#0D1219]';

  return (
    <div className={`rounded-lg border transition-colors ${borderCls}`}>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left"
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[11.5px]">
          <span
            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9.5px] font-semibold ${
              completed
                ? 'border border-emerald-500/55 bg-emerald-500/20 text-emerald-300'
                : isOpen
                  ? 'border border-sky-400 bg-sky-500/25 text-sky-300'
                  : 'border border-slate-700 bg-slate-800 text-slate-400'
            }`}
          >
            {completed ? <Check className="h-2.5 w-2.5" aria-hidden="true" /> : '•'}
          </span>
          <span className="shrink-0 font-medium text-slate-300">{title}:</span>
          <span
            className={`truncate ${
              summaryValue ? 'font-semibold text-sky-300' : 'font-normal italic text-slate-400'
            }`}
          >
            {summaryValue ?? 'Chưa chọn'}
          </span>
        </div>
        {isOpen ? (
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
        )}
      </button>

      {isOpen && (
        <div className="border-t border-slate-800/90 px-2.5 py-2.5">{children}</div>
      )}
    </div>
  );
};

type DrawerStepGroupId = 'spec' | 'dims' | 'holes';

const DRAWER_STEP_GROUP_META: Record<DrawerStepGroupId, { label: string }> = {
  spec: { label: '1. Quy cách và vật liệu' },
  dims: { label: '2. Kích thước và gia công' },
  holes: { label: '3. Đột lỗ và nâng cao' },
};

function getDrawerStepGroup(stepId: WizardStepId): DrawerStepGroupId {
  if (
    stepId === 'dimensions' ||
    stepId === 'segments' ||
    stepId === 'fabrication' ||
    stepId === 'tailRivets'
  ) {
    return 'dims';
  }
  if (stepId === 'holes' || stepId === 'holeType' || stepId === 'outerBar' || stepId === 'holePosition') {
    return 'holes';
  }
  return 'spec';
}

function formatCompactDrawerSummary(stepId: WizardStepId, raw: string | null): string | null {
  if (!raw) return null;
  if (stepId === 'holeType') {
    return raw.replace(/^Tiêu chuẩn EUS \(([^)]+)\)/, '$1');
  }
  return raw;
}

function getProductGroup(choice: ProductChoiceId | null): 'rect' | 'bar' | 'circ' | 'tai' | null {
  if (!choice) return null;
  if (choice === 'thanh-v-u') return 'bar';
  if (choice === 'vanh-v-tron') return 'circ';
  if (choice === 'tai-treo') return 'tai';
  return 'rect';
}

export const RightParamDrawer: React.FC<RightParamDrawerProps> = ({
  state,
  globalSettings,
  computed,
  collapsed,
  onToggleCollapse,
  onChangeState,
  onResetCurrent,
  onRandomize,
  onSaveOrUpdate,
  onSaveAsTemplate,
  focusDimensionSignal = 0,
  onCancelEdit,
  onOpenSettingsGeometry,
  onOpenEdgeHoleEditor,
}) => {
  const drawerRef = useRef<HTMLElement | null>(null);
  const readyToPreview = useMemo(() => isWizardReadyToPreview(state), [state]);
  const readyToSave = useMemo(() => isWizardReadyToSave(state), [state]);
  const fType = resolveFlangeTypeFromWizard(state);
  const reqSteps = useMemo(() => getRequiredStepsForWizard(state), [state]);
  const nextIncomplete = useMemo(() => getNextIncompleteRequiredStep(state), [state]);
  const isEditing = state.editingItemId !== null;
  const isRect = isWizardRectFlange(state);
  const isBar = isWizardStandaloneBar(state);
  const isRectOrBar = isWizardRectOrBar(state);

  const eusOvalSpec = useMemo(
    () => getEusStandardOvalSpec(globalSettings),
    [globalSettings],
  );

  const { splitPlanL, splitPlanW } = useMemo(() => {
    if (!isRect || !state.L || !state.W || !state.wingA || !state.wingB) {
      return { splitPlanL: null, splitPlanW: null };
    }
    const rectType: RectFlangeId =
      fType === 'bich-u-vuong' || fType === 'bich-v8' || fType === 'bich-v-tuy-chon'
        ? fType
        : 'bich-v-vuong';
    const orient = state.orientation ?? 'outward';
    const duct = state.ductType ?? 'normal';
    const A = state.wingA;
    const B = state.wingB;
    const geomMode = getRectGeometryMode(rectType, duct, orient, A, B);
    const offsetUsed =
      state.customOffset !== null
        ? state.customOffset
        : getDefaultAssemblyOffset(rectType, duct, orient, A, B, globalSettings.geometry);
    const L_in = state.L + offsetUsed;
    const W_in = state.W + offsetUsed;
    const L_CAD = orient === 'outward' ? L_in + 2 * B : L_in;
    const W_CAD = orient === 'outward' ? W_in + 2 * B : W_in;

    const planL = resolveModuleSplitPlan({
      L: state.L,
      L_in,
      L_CAD,
      wingB: B,
      offsetUsed,
      geometryMode: geomMode,
      split: {
        count: state.moduleSplit.count,
        customLengths: state.moduleSplit.customLengths,
      },
    });
    const planW =
      fType === 'bich-v-tuy-chon'
        ? resolveModuleSplitPlan({
            L: state.W,
            L_in: W_in,
            L_CAD: W_CAD,
            wingB: B,
            offsetUsed,
            geometryMode: geomMode,
            split: {
              count: state.moduleSplit.countW ?? 1,
              customLengths: state.moduleSplit.customLengthsW ?? [],
            },
          })
        : null;
    return { splitPlanL: planL, splitPlanW: planW };
  }, [
    isRect,
    fType,
    state.L,
    state.W,
    state.wingA,
    state.wingB,
    state.orientation,
    state.ductType,
    state.customOffset,
    state.moduleSplit,
    globalSettings.geometry,
  ]);

  const openStep = (step: WizardStepId) => {
    onChangeState((prev) => ({
      ...prev,
      expandedStep: prev.expandedStep === step ? null : step,
    }));
  };

  const completeAndAdvance = (
    updater: (prev: WizardState) => WizardState,
    explicitNext?: WizardStepId | null,
  ) => {
    onChangeState((prev) => {
      const updated = updater(prev);
      if (explicitNext !== undefined) {
        return { ...updated, expandedStep: explicitNext };
      }
      const next = getNextIncompleteRequiredStep(updated);
      return { ...updated, expandedStep: next };
    });
  };

  const commitDimensionAndMaybeAdvance = (updater: (prev: WizardState) => WizardState) => {
    onChangeState((prev) => {
      const updated = updater(prev);
      if (isStepCompleted(updated, 'dimensions')) {
        return { ...updated, expandedStep: getNextIncompleteRequiredStep(updated) };
      }
      return updated;
    });
  };

  const selectProductChoice = (choice: ProductChoiceId) => {
    completeAndAdvance((prev) => {
      const groupChanged =
        prev.productChoice !== null && getProductGroup(prev.productChoice) !== getProductGroup(choice);
      const next: WizardState = {
        ...prev,
        productChoice: choice,
        accessoryType: choice === 'tai-treo' ? prev.accessoryType : null,
        taiBaseShape: choice === 'tai-treo' ? prev.taiBaseShape : null,
        barShape: choice === 'thanh-v-u' ? prev.barShape : null,
        barVPreset: choice === 'thanh-v-u' ? prev.barVPreset : null,
        vMaterial:
          choice === 'bich-u-vuong' ||
          choice === 'tai-treo' ||
          (choice === 'thanh-v-u' && prev.barShape === 'u')
            ? null
            : prev.vMaterial,
        ...(groupChanged
          ? {
              holesChoice: null,
              holeTypeChoice: null,
              customOvalW: null,
              customOvalL: null,
              customRoundD: null,
              holeDistChoice: null,
              holeShapeChoice: null,
              holeSpecChosen: false,
              fabricationChoice: null,
              holes: {
                ...prev.holes,
                skipCornerHoles: false,
                independentCornerHoles: false,
                cornerHolesOnly: false,
                mode: 'standard',
                customEdgeHoles: undefined,
              },
            }
          : {}),
      };
      if (choice === 'v3') {
        next.wingA = 30;
        next.wingB = 30;
      } else if (choice === 'v4') {
        next.wingA = 40;
        next.wingB = 40;
      } else if (choice === 'v5') {
        next.wingA = 50;
        next.wingB = 50;
      } else if (choice === 'bich-v8') {
        next.wingA = 30;
        next.wingB = 80;
        next.ductType = 'normal';
      } else if (choice === 'bich-v-tuy-chon') {
        if (prev.productChoice !== 'bich-v-tuy-chon') {
          next.wingA = null;
          next.wingB = null;
        }
      } else if (choice === 'bich-u-vuong') {
        next.ductType = 'normal';
        if (prev.productChoice !== 'bich-u-vuong') {
          next.wingA = null;
          next.wingB = null;
          next.uLipG = null;
        }
      } else if (choice === 'thanh-v-u') {
        if (prev.productChoice !== 'thanh-v-u') {
          next.barShape = null;
          next.barVPreset = null;
          next.wingA = null;
          next.wingB = null;
          next.uLipG = null;
          next.L = null;
        }
      }
      return next;
    });
  };

  const selectAccessoryType = (accType: AccessoryId) => {
    completeAndAdvance((prev) => ({
      ...prev,
      productChoice: 'tai-treo',
      accessoryType: accType,
      vMaterial: null,
      taiBaseShape: accType === 'tai-treo-tuy-chon' ? prev.taiBaseShape : null,
    }));
  };

  const outerBarSummary = useMemo(() => {
    if (!isRect || state.L === null || state.W === null) return 'Tự động';
    const resolved = resolveEffectiveOuterBarAxis({
      L: state.L,
      W: state.W,
      outerBarMode: state.outerBarMode,
      swapOuterBars: false,
      splitCountL: state.moduleSplit.count,
      splitCountW: fType === 'bich-v-tuy-chon' ? (state.moduleSplit.countW ?? 1) : 1,
      longThreshold: globalSettings.geometry.autoShortOuterLongThreshold,
      shortThreshold: globalSettings.geometry.autoShortOuterShortThreshold,
    });
    const axisLabel = resolved.resolvedSide === 'short' ? 'Ngắn phủ' : 'Dài phủ';
    if (state.outerBarMode === 'auto') return `Tự động (${axisLabel})`;
    return state.outerBarMode === 'long' ? 'Cạnh dài phủ' : 'Cạnh ngắn phủ';
  }, [isRect, state.L, state.W, state.outerBarMode, state.moduleSplit, fType, globalSettings]);

  const holePosSummary = useMemo(() => {
    if (state.holeEdgeOffset !== null) {
      return `Cách mép ${formatCleanNumber(state.holeEdgeOffset)}mm`;
    }
    if (state.wingB !== null) {
      if (isBar) {
        const def = getStandaloneBarDefaultHoleEdgeOffset(state.wingB);
        return `Mặc định (${formatCleanNumber(def)}mm)`;
      }
      const rectType: RectFlangeId =
        fType === 'bich-u-vuong' || fType === 'bich-v8' || fType === 'bich-v-tuy-chon'
          ? fType
          : 'bich-v-vuong';
      const def = getDefaultHoleEdgeOffset(
        rectType,
        state.wingA ?? 40,
        state.wingB,
        state.ductType ?? 'normal',
        state.orientation ?? 'outward',
        globalSettings.geometry,
      );
      return `Mặc định (${formatCleanNumber(def)}mm)`;
    }
    return 'Mặc định';
  }, [fType, isBar, state.holeEdgeOffset, state.wingA, state.wingB, state.ductType, state.orientation, globalSettings]);

  const legoSummary = useMemo(() => {
    const tabW = state.legoTabWidth ?? Number(((state.rimWidth ?? 40) / 3).toFixed(1));
    const tabD = state.legoTabDepth ?? Number(((state.rimWidth ?? 40) / 3).toFixed(1));
    return `Mộng ${formatCleanNumber(tabW)}×${formatCleanNumber(tabD)}mm · Khe ${formatCleanNumber(state.legoClearance)}mm`;
  }, [state.legoTabWidth, state.legoTabDepth, state.rimWidth, state.legoClearance]);

  useEffect(() => {
    if (!focusDimensionSignal || collapsed) return;
    const targetLabel = isRectOrBar
      ? 'Chiều dài L'
      : fType === 'vanh-v-tron'
        ? 'Đường kính trong'
        : 'Số lượng';
    const raf = window.requestAnimationFrame(() => {
      const host = drawerRef.current;
      if (!host) return;
      const input =
        host.querySelector<HTMLInputElement>(`input[aria-label="${targetLabel}"]`) ??
        host.querySelector<HTMLInputElement>('input[aria-label="Số lượng"]');
      if (input) {
        input.scrollIntoView({ block: 'nearest' });
        input.focus();
        input.select();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [focusDimensionSignal, collapsed, isRectOrBar, fType]);

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onToggleCollapse}
        title="Mở bảng chọn thông số thiết kế"
        className="fixed left-3 top-12 z-30 inline-flex items-center gap-1.5 rounded-lg border border-sky-500/60 bg-slate-900/95 px-3 py-1.5 text-xs font-semibold text-sky-300 shadow-2xl hover:bg-slate-800 hover:text-white"
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
        <span>Thông số</span>
      </button>
    );
  }

  return (
    <aside
      ref={drawerRef}
      className="z-20 flex h-full w-[316px] shrink-0 flex-col border-r border-slate-800 bg-[#131922] text-slate-100 shadow-2xl select-none"
    >
      {/* === PHẦN TRÊN CỐ ĐỊNH: Tiêu đề rõ ràng + Vẽ lại + Icon Ngẫu nhiên + Thu gọn + Hàng LSX | Số mục | Số lượng === */}
      <div className="shrink-0 space-y-2 border-b border-slate-800 bg-[#0E131B] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                isEditing ? 'bg-amber-400' : readyToSave ? 'bg-emerald-400' : 'bg-sky-400'
              }`}
            />
            <span className="truncate text-[12.5px] font-semibold text-white">
              {isEditing
                ? `Đang sửa ${state.itemNo.trim() ? `Mục ${state.itemNo.trim()}` : 'mục đã lưu'}`
                : 'Chọn thông số vẽ'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={isEditing ? onCancelEdit : onResetCurrent}
              title={
                isEditing
                  ? 'Hủy sửa mục hiện tại và quay về tạo mới trắng'
                  : 'Xóa thông số mục hiện tại để chọn vẽ lại (không ảnh hưởng Vẽ Hàng Loạt)'
              }
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/90 px-2 py-1 text-[10.5px] font-medium text-slate-200 transition-colors hover:border-sky-500/60 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Vẽ lại</span>
            </button>
            <button
              type="button"
              onClick={onRandomize}
              title="Sinh ngẫu nhiên 1 sản phẩm hợp lệ để xem nhanh"
              aria-label="Sinh mẫu ngẫu nhiên"
              className="rounded border border-slate-700 bg-slate-800/90 p-1 text-amber-300 transition-colors hover:border-amber-500/60 hover:bg-amber-500/15"
            >
              <Dices className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Thu gọn cột thông số để xem 100% chiều ngang bản vẽ"
              aria-label="Thu gọn cột thông số"
              className="rounded border border-slate-700 bg-slate-800 p-1 text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
            >
              <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Hàng 3 ô cố định: LSX | Số mục | Số lượng */}
        <div className="grid grid-cols-[1.25fr_0.95fr_0.85fr] gap-1.5">
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              LSX
            </label>
            <input
              type="text"
              value={state.lsx}
              placeholder="VD: 10016"
              aria-label="LSX"
              onChange={(e) =>
                onChangeState((prev) => ({ ...prev, lsx: e.target.value }))
              }
              className="w-full rounded border border-slate-700 bg-[#0B0E14] px-2 py-1 font-mono text-xs font-semibold text-sky-300 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              Số mục
            </label>
            <input
              type="text"
              value={state.itemNo}
              placeholder="VD: 1"
              aria-label="Số mục"
              onChange={(e) =>
                onChangeState((prev) => ({ ...prev, itemNo: e.target.value }))
              }
              className="w-full rounded border border-slate-700 bg-[#0B0E14] px-2 py-1 font-mono text-xs font-semibold text-white placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-slate-400">
              Số lượng
            </label>
            <NumericDraftInput
              value={state.quantity}
              min={1}
              max={9999}
              integer
              ariaLabel="Số lượng"
              onLiveValid={(q) =>
                onChangeState((prev) => ({ ...prev, quantity: Math.max(1, q) }))
              }
              onCommit={(q) =>
                onChangeState((prev) => ({ ...prev, quantity: Math.max(1, q ?? 1) }))
              }
              className="w-full rounded border border-slate-700 bg-[#0B0E14] px-2 py-1 text-right font-mono text-xs font-semibold tabular-nums text-emerald-300 focus:border-sky-400 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* === PHẦN GIỮA CUỘN DỌC: TRÌNH CHỌN TUẦN TỰ PHÂN 3 NHÓM RÕ RÀNG === */}
      <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {/* Banner validation trực tiếp nếu có cảnh báo/lỗi */}
        {computed && computed.messages.length > 0 && (
          <div className="space-y-1 pb-1">
            {computed.messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                  m.severity === 'error'
                    ? 'border-red-500/80 bg-red-950/85 text-red-100'
                    : m.severity === 'warning'
                      ? 'border-amber-500/70 bg-amber-950/80 text-amber-100'
                      : 'border-sky-500/50 bg-sky-950/60 text-sky-200'
                }`}
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{m.message}</span>
              </div>
            ))}
          </div>
        )}

        {/* Render tất cả bước bắt buộc theo thứ tự — tự gắn nhãn 3 nhóm thị giác */}
        {reqSteps.map((stepId, stepIdx) => {
          const completed = isStepCompleted(state, stepId);
          const isOpen = state.expandedStep === stepId;
          const isNextPrompt = nextIncomplete === stepId;
          const summaryVal = formatCompactDrawerSummary(
            stepId,
            formatStepSummaryValue(state, stepId),
          );
          const grpId = getDrawerStepGroup(stepId);
          const showGroupHeader =
            stepIdx === 0 || getDrawerStepGroup(reqSteps[stepIdx - 1]) !== grpId;
          const grpSteps = showGroupHeader
            ? reqSteps.filter((id) => getDrawerStepGroup(id) === grpId)
            : [];
          const grpDoneCount = showGroupHeader
            ? grpSteps.filter((id) => isStepCompleted(state, id)).length
            : 0;
          const grpAllDone = showGroupHeader && grpSteps.length > 0 && grpDoneCount === grpSteps.length;

          const stepNode = ((): React.ReactNode => {
          if (stepId === 'product') {
            return (
              <SummaryAccordion
                key="product"
                title="Sản phẩm"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('product')}
              >
                <div className="space-y-2.5">
                  <div>
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Hệ Bích
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'v3', lbl: 'V3' },
                          { id: 'v4', lbl: 'V4' },
                          { id: 'v5', lbl: 'V5' },
                          { id: 'bich-v8', lbl: 'V8' },
                          { id: 'bich-u-vuong', lbl: 'Bích U' },
                          { id: 'vanh-v-tron', lbl: 'Vành V tròn' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => selectProductChoice(opt.id)}
                          className={`rounded border px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                            state.productChoice === opt.id
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          {opt.lbl}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => selectProductChoice('bich-v-tuy-chon')}
                      className={`mt-1 w-full rounded border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                        state.productChoice === 'bich-v-tuy-chon'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      Bích V tùy chọn (tự do cánh A × B · chia L/W)
                    </button>
                  </div>

                  <div className="border-t border-slate-800 pt-2">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Thanh rời
                    </div>
                    <button
                      type="button"
                      onClick={() => selectProductChoice('thanh-v-u')}
                      className={`w-full rounded border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                        state.productChoice === 'thanh-v-u'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      Thanh V / Thanh U rời (Vát đầu · Khấu tự do)
                    </button>
                  </div>

                  <div className="border-t border-slate-800 pt-2">
                    <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Tai Treo
                    </div>
                    <button
                      type="button"
                      onClick={() => selectProductChoice('tai-treo')}
                      className={`w-full rounded border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                        state.productChoice === 'tai-treo'
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      Tai Treo (Tai V · Tai U · Tai Treo tùy chọn)
                    </button>
                  </div>
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'barShape') {
            return (
              <SummaryAccordion
                key="barShape"
                title="Dáng thanh"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('barShape')}
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      completeAndAdvance((prev) => ({
                        ...prev,
                        barShape: 'v',
                        barVPreset: prev.barShape === 'v' ? prev.barVPreset : null,
                        wingA: prev.barShape === 'v' ? prev.wingA : null,
                        wingB: prev.barShape === 'v' ? prev.wingB : null,
                        uLipG: null,
                      }))
                    }
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      state.barShape === 'v'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Thanh V (A × B)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      completeAndAdvance((prev) => ({
                        ...prev,
                        barShape: 'u',
                        barVPreset: null,
                        vMaterial: null,
                        wingA: prev.barShape === 'u' ? prev.wingA : null,
                        wingB: prev.barShape === 'u' ? prev.wingB : null,
                        uLipG: prev.barShape === 'u' ? prev.uLipG : null,
                      }))
                    }
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      state.barShape === 'u'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Thanh U (A × B × G)
                  </button>
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'barSpec') {
            return (
              <SummaryAccordion
                key="barSpec"
                title={state.barShape === 'u' ? 'Quy cách Thanh U' : 'Quy cách Thanh V'}
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('barSpec')}
              >
                {state.barShape === 'v' ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-5 gap-1">
                      {BAR_V_PRESETS.map((vp) => {
                        const active =
                          state.wingA === vp.wingA &&
                          state.wingB === vp.wingB &&
                          state.barVPreset !== 'custom';
                        return (
                          <button
                            key={vp.id}
                            type="button"
                            onClick={() =>
                              completeAndAdvance((prev) => ({
                                ...prev,
                                barVPreset: vp.id,
                                wingA: vp.wingA,
                                wingB: vp.wingB,
                              }))
                            }
                            className={`rounded border py-1 text-[10.5px] font-medium ${
                              active
                                ? 'border-sky-400 bg-sky-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                            }`}
                          >
                            {vp.id}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState((prev) => ({
                            ...prev,
                            barVPreset: 'custom',
                          }))
                        }
                        className={`rounded border py-1 text-[10px] font-medium ${
                          state.barVPreset === 'custom'
                            ? 'border-amber-400 bg-amber-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Tự chọn
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className={LBL_DARK}>Cánh ôm A (mm)</label>
                        <NumericDraftInput
                          value={state.wingA}
                          min={15}
                          max={200}
                          placeholder="VD: 40"
                          ariaLabel="Cánh ôm A"
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, wingA: v, barVPreset: 'custom' }))
                          }
                          onCommit={(v) =>
                            v !== null &&
                            onChangeState((prev) => ({ ...prev, wingA: v, barVPreset: 'custom' }))
                          }
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>Cánh lỗ B (mm)</label>
                        <NumericDraftInput
                          value={state.wingB}
                          min={15}
                          max={200}
                          placeholder="VD: 40"
                          ariaLabel="Cánh lỗ B"
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, wingB: v, barVPreset: 'custom' }))
                          }
                          onCommit={(v) =>
                            v !== null &&
                            onChangeState((prev) => ({ ...prev, wingB: v, barVPreset: 'custom' }))
                          }
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                    {completed && (
                      <button
                        type="button"
                        onClick={() => completeAndAdvance((prev) => prev)}
                        className="w-full rounded bg-sky-700 py-1 text-[11px] font-medium text-white hover:bg-sky-600"
                      >
                        Xác nhận A × B (khổ phẳng {formatCleanNumber((state.wingA ?? 0) + (state.wingB ?? 0))} mm)
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-3 gap-1">
                      {BAR_U_PRESETS.map((up) => {
                        const active =
                          state.wingA === up.wingA &&
                          state.wingB === up.wingB &&
                          state.uLipG === up.lipG;
                        return (
                          <button
                            key={up.id}
                            type="button"
                            onClick={() =>
                              completeAndAdvance((prev) => ({
                                ...prev,
                                wingA: up.wingA,
                                wingB: up.wingB,
                                uLipG: up.lipG,
                              }))
                            }
                            className={`rounded border px-1 py-1.5 text-[10px] font-medium ${
                              active
                                ? 'border-sky-400 bg-sky-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                            }`}
                          >
                            {up.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label className={LBL_DARK}>Cánh ôm A</label>
                        <NumericDraftInput
                          value={state.wingA}
                          min={15}
                          max={200}
                          placeholder="40"
                          ariaLabel="Cánh ôm A"
                          onLiveValid={(v) => onChangeState((prev) => ({ ...prev, wingA: v }))}
                          onCommit={(v) =>
                            v !== null && onChangeState((prev) => ({ ...prev, wingA: v }))
                          }
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>Cánh lỗ B</label>
                        <NumericDraftInput
                          value={state.wingB}
                          min={15}
                          max={200}
                          placeholder="40"
                          ariaLabel="Cánh lỗ B"
                          onLiveValid={(v) => onChangeState((prev) => ({ ...prev, wingB: v }))}
                          onCommit={(v) =>
                            v !== null && onChangeState((prev) => ({ ...prev, wingB: v }))
                          }
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>Gờ bẻ G</label>
                        <NumericDraftInput
                          value={state.uLipG}
                          min={4}
                          max={50}
                          placeholder="10"
                          ariaLabel="Gờ bẻ G"
                          onLiveValid={(v) => onChangeState((prev) => ({ ...prev, uLipG: v }))}
                          onCommit={(v) =>
                            v !== null && onChangeState((prev) => ({ ...prev, uLipG: v }))
                          }
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                    {completed && (
                      <button
                        type="button"
                        onClick={() => completeAndAdvance((prev) => prev)}
                        className="w-full rounded bg-sky-700 py-1 text-[11px] font-medium text-white hover:bg-sky-600"
                      >
                        Xác nhận A × B × G (khổ phẳng{' '}
                        {formatCleanNumber((state.wingA ?? 0) + (state.wingB ?? 0) + (state.uLipG ?? 0))} mm)
                      </button>
                    )}
                  </div>
                )}
              </SummaryAccordion>
            );
          }

          if (stepId === 'accessoryType') {
            return (
              <SummaryAccordion
                key="accessoryType"
                title="Kiểu Tai Treo"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('accessoryType')}
              >
                <div className="grid grid-cols-1 gap-1.5">
                  {(
                    [
                      { id: 'tai-treo-v', lbl: 'Tai V (chữ L chuẩn)' },
                      { id: 'tai-treo-u', lbl: 'Tai U (chữ U chuẩn)' },
                      {
                        id: 'tai-treo-tuy-chon',
                        lbl: 'Tai Treo tùy chọn (kèm lỗ đinh tán cánh ôm)',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => selectAccessoryType(opt.id)}
                      className={`rounded border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                        state.accessoryType === opt.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {opt.lbl}
                    </button>
                  ))}
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'taiBaseShape') {
            return (
              <SummaryAccordion
                key="taiBaseShape"
                title="Dáng nền Tai Treo"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('taiBaseShape')}
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      completeAndAdvance((prev) => ({ ...prev, taiBaseShape: 'v' }))
                    }
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      state.taiBaseShape === 'v'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Dáng V (chữ L)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      completeAndAdvance((prev) => ({ ...prev, taiBaseShape: 'u' }))
                    }
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      state.taiBaseShape === 'u'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Dáng U (chữ U)
                  </button>
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'wings') {
            return (
              <SummaryAccordion
                key="wings"
                title="Quy cách cánh A × B"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('wings')}
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-4 gap-1">
                    {[
                      { a: 35, b: 45 },
                      { a: 40, b: 45 },
                      { a: 40, b: 50 },
                      { a: 45, b: 55 },
                    ].map((p) => {
                      const active = state.wingA === p.a && state.wingB === p.b;
                      return (
                        <button
                          key={`${p.a}x${p.b}`}
                          type="button"
                          onClick={() =>
                            completeAndAdvance((prev) => ({
                              ...prev,
                              wingA: p.a,
                              wingB: p.b,
                            }))
                          }
                          className={`rounded border py-1 text-[10.5px] font-medium ${
                            active
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          {p.a}×{p.b}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className={LBL_DARK}>Cánh ôm A (mm)</label>
                      <NumericDraftInput
                        value={state.wingA}
                        min={15}
                        max={200}
                        placeholder="VD: 40"
                        ariaLabel="Cánh ôm A"
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({ ...prev, wingA: v }))
                        }
                        onCommit={(v) =>
                          v !== null && onChangeState((prev) => ({ ...prev, wingA: v }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>
                    <div>
                      <label className={LBL_DARK}>Cánh lỗ B (mm)</label>
                      <NumericDraftInput
                        value={state.wingB}
                        min={15}
                        max={200}
                        placeholder="VD: 45"
                        ariaLabel="Cánh lỗ B"
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({ ...prev, wingB: v }))
                        }
                        onCommit={(v) =>
                          v !== null && onChangeState((prev) => ({ ...prev, wingB: v }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>
                  </div>
                  {completed && (
                    <button
                      type="button"
                      onClick={() => completeAndAdvance((prev) => prev)}
                      className="w-full rounded bg-sky-700 py-1 text-[11px] font-medium text-white hover:bg-sky-600"
                    >
                      Xác nhận A × B
                    </button>
                  )}
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'uSpec') {
            return (
              <SummaryAccordion
                key="uSpec"
                title="Quy cách Bích U"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('uSpec')}
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-1">
                    {[
                      { lbl: 'U3 (30×30×10)', a: 30, b: 30, g: 10 },
                      { lbl: 'U4 (40×40×10)', a: 40, b: 40, g: 10 },
                      { lbl: 'U5 (50×50×10)', a: 50, b: 50, g: 10 },
                    ].map((u) => {
                      const active =
                        state.wingA === u.a && state.wingB === u.b && state.uLipG === u.g;
                      return (
                        <button
                          key={u.lbl}
                          type="button"
                          onClick={() =>
                            completeAndAdvance((prev) => ({
                              ...prev,
                              wingA: u.a,
                              wingB: u.b,
                              uLipG: u.g,
                            }))
                          }
                          className={`rounded border px-1 py-1.5 text-[10px] font-medium ${
                            active
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          {u.lbl}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className={LBL_DARK}>Cánh ôm A</label>
                      <NumericDraftInput
                        value={state.wingA}
                        min={15}
                        max={200}
                        placeholder="40"
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({ ...prev, wingA: v }))
                        }
                        onCommit={(v) =>
                          v !== null && onChangeState((prev) => ({ ...prev, wingA: v }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>
                    <div>
                      <label className={LBL_DARK}>Cánh lỗ B</label>
                      <NumericDraftInput
                        value={state.wingB}
                        min={15}
                        max={200}
                        placeholder="40"
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({ ...prev, wingB: v }))
                        }
                        onCommit={(v) =>
                          v !== null && onChangeState((prev) => ({ ...prev, wingB: v }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>
                    <div>
                      <label className={LBL_DARK}>Gờ bẻ G</label>
                      <NumericDraftInput
                        value={state.uLipG}
                        min={4}
                        max={50}
                        placeholder="10"
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({ ...prev, uLipG: v }))
                        }
                        onCommit={(v) =>
                          v !== null && onChangeState((prev) => ({ ...prev, uLipG: v }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeState((prev) => ({ ...prev, uClosedCorners: false }))
                      }
                      className={`rounded border py-1 text-[10.5px] font-medium ${
                        !state.uClosedCorners
                          ? 'border-sky-400 bg-sky-600/30 text-sky-200'
                          : 'border-slate-700 bg-slate-900 text-slate-400'
                      }`}
                    >
                      Hở 4 góc ngoài
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeState((prev) => ({ ...prev, uClosedCorners: true }))
                      }
                      className={`rounded border py-1 text-[10.5px] font-medium ${
                        state.uClosedCorners
                          ? 'border-sky-400 bg-sky-600/30 text-sky-200'
                          : 'border-slate-700 bg-slate-900 text-slate-400'
                      }`}
                    >
                      Kín 4 góc ngoài
                    </button>
                  </div>
                  {completed && (
                    <button
                      type="button"
                      onClick={() => completeAndAdvance((prev) => prev)}
                      className="w-full rounded bg-sky-700 py-1 text-[11px] font-medium text-white hover:bg-sky-600"
                    >
                      Xác nhận Bích U
                    </button>
                  )}
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'thickness') {
            const presetThks = [1.5, 2, 3, 4, 5];
            return (
              <SummaryAccordion
                key="thickness"
                title="Độ Dày"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('thickness')}
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-5 gap-1">
                    {presetThks.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() =>
                          completeAndAdvance((prev) => ({ ...prev, thickness: t }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-medium tabular-nums ${
                          state.thickness === t
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        {t}mm
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10.5px] text-slate-400">Nhập tay:</span>
                    <NumericDraftInput
                      value={state.thickness}
                      min={0.5}
                      max={20}
                      placeholder="VD: 2"
                      ariaLabel="Độ Dày"
                      onCommit={(v) => {
                        if (v !== null && v > 0) {
                          completeAndAdvance((prev) => ({ ...prev, thickness: v }));
                        }
                      }}
                      className={`${INPUT_DARK} w-20 text-right`}
                    />
                    <span className="text-[10.5px] text-slate-400">mm</span>
                  </div>
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'vMaterial') {
            return (
              <SummaryAccordion
                key="vMaterial"
                title="Vật Liệu V"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('vMaterial')}
              >
                <div className="grid grid-cols-3 gap-1">
                  {V_MATERIAL_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        completeAndAdvance((prev) => ({ ...prev, vMaterial: opt.id }))
                      }
                      className={`rounded border px-1 py-1.5 text-[10.5px] font-medium transition-colors ${
                        state.vMaterial === opt.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'orientation') {
            return (
              <SummaryAccordion
                key="orientation"
                title="Chiều quay"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('orientation')}
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      completeAndAdvance((prev) => ({ ...prev, orientation: 'outward' }))
                    }
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      state.orientation === 'outward'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Quay Ngoài
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      completeAndAdvance((prev) => ({ ...prev, orientation: 'inward' }))
                    }
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      state.orientation === 'inward'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Quay Trong
                  </button>
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'ductType') {
            const opts: Array<{ id: DuctType; lbl: string }> = [
              { id: 'normal', lbl: 'Thường' },
              { id: 'EI-30', lbl: 'EI-30' },
              { id: 'EI-45', lbl: 'EI-45' },
              { id: 'EI-60', lbl: 'EI-60' },
              { id: 'EI-120', lbl: 'EI-120' },
            ];
            return (
              <SummaryAccordion
                key="ductType"
                title="Hệ bích"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('ductType')}
              >
                <div className="grid grid-cols-3 gap-1">
                  {opts.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() =>
                        completeAndAdvance((prev) => ({ ...prev, ductType: d.id }))
                      }
                      className={`rounded border py-1.5 text-[11px] font-medium ${
                        state.ductType === d.id
                          ? d.id === 'EI-120' && state.productChoice === 'v3'
                            ? 'border-red-500 bg-red-700 text-white'
                            : 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {d.lbl}
                    </button>
                  ))}
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'dimensions') {
            const isCirc = fType === 'vanh-v-tron';
            const isTai =
              fType === 'tai-treo-v' ||
              fType === 'tai-treo-u' ||
              fType === 'tai-treo-tuy-chon';
            const isTaiU =
              fType === 'tai-treo-u' ||
              (fType === 'tai-treo-tuy-chon' && state.taiBaseShape === 'u');

            return (
              <SummaryAccordion
                key="dimensions"
                title="Kích thước"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('dimensions')}
              >
                {isBar && (
                  <div className="space-y-2">
                    <div>
                      <label className={LBL_DARK}>Chiều dài phôi L (mm)</label>
                      <NumericDraftInput
                        value={state.L}
                        min={40}
                        max={12000}
                        placeholder="VD: 1000"
                        ariaLabel="Chiều dài L"
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({ ...prev, L: v }))
                        }
                        onCommit={(v) => {
                          if (v === null) return;
                          commitDimensionAndMaybeAdvance((prev) => ({ ...prev, L: v }));
                        }}
                        className={INPUT_DARK}
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {[500, 800, 1000, 1200, 1500, 2000].map((len) => (
                        <button
                          key={len}
                          type="button"
                          onClick={() =>
                            completeAndAdvance((prev) => ({
                              ...prev,
                              L: len,
                            }))
                          }
                          className={`rounded border py-1 text-[10.5px] font-medium tabular-nums ${
                            state.L === len
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {len} mm
                        </button>
                      ))}
                    </div>
                    <p className="rounded border border-sky-500/30 bg-sky-950/30 px-2 py-1 text-[10px] leading-snug text-sky-200/90">
                      Chiều dài phôi cắt thật (0 cộng/trừ bù lắp ghép) · Khổ phẳng{' '}
                      <strong>
                        {formatCleanNumber(
                          (state.wingA ?? 0) +
                            (state.wingB ?? 0) +
                            (state.barShape === 'u' ? (state.uLipG ?? 0) : 0),
                        )}{' '}
                        mm
                      </strong>
                    </p>
                  </div>
                )}

                {!isBar && !isCirc && !isTai && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className={LBL_DARK}>Dài L (mm)</label>
                        <NumericDraftInput
                          value={state.L}
                          min={80}
                          max={12000}
                          placeholder="VD: 1000"
                          ariaLabel="Chiều dài L"
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, L: v }))
                          }
                          onCommit={(v) => {
                            if (v === null) return;
                            commitDimensionAndMaybeAdvance((prev) => ({ ...prev, L: v }));
                          }}
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>Rộng W (mm)</label>
                        <NumericDraftInput
                          value={state.W}
                          min={80}
                          max={12000}
                          placeholder="VD: 500"
                          ariaLabel="Chiều rộng W"
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, W: v }))
                          }
                          onCommit={(v) => {
                            if (v === null) return;
                            commitDimensionAndMaybeAdvance((prev) => ({ ...prev, W: v }));
                          }}
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {[
                        { l: 500, w: 400 },
                        { l: 800, w: 400 },
                        { l: 1000, w: 500 },
                        { l: 1200, w: 600 },
                      ].map((sz) => (
                        <button
                          key={`${sz.l}x${sz.w}`}
                          type="button"
                          onClick={() =>
                            completeAndAdvance((prev) => ({
                              ...prev,
                              L: sz.l,
                              W: sz.w,
                            }))
                          }
                          className="rounded border border-slate-700 bg-slate-900 py-1 text-[10px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                        >
                          {sz.l}×{sz.w}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {isCirc && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className={LBL_DARK}>ĐK trong Ø (mm)</label>
                        <NumericDraftInput
                          value={state.dIn}
                          min={50}
                          max={5000}
                          placeholder="VD: 500"
                          ariaLabel="Đường kính trong"
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, dIn: v }))
                          }
                          onCommit={(v) => {
                            if (v === null) return;
                            commitDimensionAndMaybeAdvance((prev) => ({ ...prev, dIn: v }));
                          }}
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>Bản vành (mm)</label>
                        <NumericDraftInput
                          value={state.rimWidth}
                          min={15}
                          max={300}
                          placeholder="VD: 40"
                          ariaLabel="Bản vành"
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, rimWidth: v }))
                          }
                          onCommit={(v) => {
                            if (v === null) return;
                            commitDimensionAndMaybeAdvance((prev) => ({ ...prev, rimWidth: v }));
                          }}
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        { d: 300, r: 40 },
                        { d: 500, r: 40 },
                        { d: 800, r: 50 },
                      ].map((sz) => (
                        <button
                          key={sz.d}
                          type="button"
                          onClick={() =>
                            completeAndAdvance((prev) => ({
                              ...prev,
                              dIn: sz.d,
                              rimWidth: sz.r,
                            }))
                          }
                          className="rounded border border-slate-700 bg-slate-900 py-1 text-[10px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                        >
                          Ø{sz.d} · {sz.r}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {isTai && (
                  <div className="space-y-2">
                    <div className={`grid gap-1.5 ${isTaiU ? 'grid-cols-2' : 'grid-cols-3'}`}>
                      <div>
                        <label className={LBL_DARK}>Phần lỗ L1</label>
                        <NumericDraftInput
                          value={state.taiL1}
                          min={10}
                          max={300}
                          placeholder="45"
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, taiL1: v }))
                          }
                          onCommit={(v) => {
                            if (v === null) return;
                            commitDimensionAndMaybeAdvance((prev) => ({ ...prev, taiL1: v }));
                          }}
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>
                          {isTaiU ? 'Cổ giữa L2' : 'Cánh ôm L2'}
                        </label>
                        <NumericDraftInput
                          value={state.taiL2}
                          min={isTaiU ? 2 : 10}
                          max={300}
                          placeholder={isTaiU ? '40' : '45'}
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, taiL2: v }))
                          }
                          onCommit={(v) => {
                            if (v === null) return;
                            commitDimensionAndMaybeAdvance((prev) => ({ ...prev, taiL2: v }));
                          }}
                          className={INPUT_DARK}
                        />
                      </div>
                      {isTaiU && (
                        <div>
                          <label className={LBL_DARK}>Cánh ôm L3</label>
                          <NumericDraftInput
                            value={state.taiL3}
                            min={10}
                            max={300}
                            placeholder="45"
                            onLiveValid={(v) =>
                              onChangeState((prev) => ({ ...prev, taiL3: v }))
                            }
                            onCommit={(v) => {
                              if (v === null) return;
                              commitDimensionAndMaybeAdvance((prev) => ({ ...prev, taiL3: v }));
                            }}
                            className={INPUT_DARK}
                          />
                        </div>
                      )}
                      <div>
                        <label className={LBL_DARK}>Rộng tai W</label>
                        <NumericDraftInput
                          value={state.taiW}
                          min={12}
                          max={250}
                          placeholder="40"
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({ ...prev, taiW: v }))
                          }
                          onCommit={(v) => {
                            if (v === null) return;
                            commitDimensionAndMaybeAdvance((prev) => ({ ...prev, taiW: v }));
                          }}
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        completeAndAdvance((prev) => {
                          const cfg = isTaiU
                            ? globalSettings.geometry.taiU
                            : globalSettings.geometry.taiV;
                          const tail = isTaiU
                            ? globalSettings.geometry.taiU.L3
                            : globalSettings.geometry.taiV.L2;
                          return {
                            ...prev,
                            taiL1: cfg.L1,
                            taiL2: cfg.L2,
                            taiL3: globalSettings.geometry.taiU.L3,
                            taiW: cfg.W,
                            tailRivets: {
                              ...prev.tailRivets,
                              lengthOffset: Number((tail / 2).toFixed(1)),
                            },
                          };
                        })
                      }
                      className="w-full rounded border border-sky-500/50 bg-sky-950/50 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-900/60"
                    >
                      Chọn kích thước Chuẩn xưởng (L1=
                      {isTaiU ? globalSettings.geometry.taiU.L1 : globalSettings.geometry.taiV.L1}
                      {' · '}
                      W={isTaiU ? globalSettings.geometry.taiU.W : globalSettings.geometry.taiV.W})
                    </button>
                  </div>
                )}
              </SummaryAccordion>
            );
          }

          if (stepId === 'holes') {
            return (
              <SummaryAccordion
                key="holes"
                title="Đột Lỗ"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('holes')}
              >
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      completeAndAdvance(
                        (prev) => ({
                          ...prev,
                          holesChoice: 'punch',
                          holes: { ...prev.holes, enabled: true },
                          circularHolesEnabled: true,
                          taiHolesEnabled: true,
                        }),
                        'holeType',
                      )
                    }
                    className={`rounded border py-1.5 text-[11px] font-medium transition-colors ${
                      state.holesChoice === 'punch'
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Đột Lỗ
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      completeAndAdvance((prev) => ({
                        ...prev,
                        holesChoice: 'none',
                        holes: { ...prev.holes, enabled: false },
                        circularHolesEnabled: false,
                        taiHolesEnabled: false,
                      }))
                    }
                    className={`rounded border py-1.5 text-[11px] font-medium transition-colors ${
                      state.holesChoice === 'none'
                        ? 'border-amber-400 bg-amber-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    Không Đột
                  </button>
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'holeType') {
            const applyActiveSpec = (prev: WizardState, spec: HoleSpec): WizardState => {
              if (isWizardRectOrBar(prev)) {
                return {
                  ...prev,
                  holes: {
                    ...prev.holes,
                    enabled: true,
                    bodyHole: spec,
                    cornerHole: prev.holes.independentCornerHoles ? prev.holes.cornerHole : spec,
                  },
                };
              }
              if (resolveFlangeTypeFromWizard(prev) === 'vanh-v-tron') {
                return { ...prev, circularHolesEnabled: true, circularHoleSpec: spec };
              }
              return { ...prev, taiHolesEnabled: true, taiHoleSpec: spec };
            };

            const getActiveSpec = (prev: WizardState): HoleSpec => {
              if (isWizardRectOrBar(prev)) return prev.holes.bodyHole;
              if (resolveFlangeTypeFromWizard(prev) === 'vanh-v-tron') return prev.circularHoleSpec;
              return prev.taiHoleSpec;
            };

            const commitCustomOval = (w: number | null, l: number | null, autoAdvance: boolean) => {
              onChangeState((prev) => {
                const valid =
                  w !== null && l !== null && Number.isFinite(w) && Number.isFinite(l) && w >= 2 && l >= w;
                let updated: WizardState = {
                  ...prev,
                  holeTypeChoice: 'oval',
                  holeShapeChoice: 'oval',
                  customOvalW: w,
                  customOvalL: l,
                  holeSpecChosen: valid,
                };
                if (valid && w !== null && l !== null) {
                  const base = getActiveSpec(prev);
                  updated = applyActiveSpec(updated, {
                    ...base,
                    shape: 'oval',
                    ovalWidth: w,
                    ovalLength: l,
                    ovalOrientation: 'along',
                  });
                }
                if (autoAdvance && !isWizardRectOrBar(updated) && isStepCompleted(updated, 'holeType')) {
                  return { ...updated, expandedStep: getNextIncompleteRequiredStep(updated) };
                }
                return updated;
              });
            };

            const commitCustomRound = (d: number | null, autoAdvance: boolean) => {
              onChangeState((prev) => {
                const valid = d !== null && Number.isFinite(d) && d >= 2;
                let updated: WizardState = {
                  ...prev,
                  holeTypeChoice: 'round',
                  holeShapeChoice: 'round',
                  customRoundD: d,
                  holeSpecChosen: valid,
                };
                if (valid && d !== null) {
                  const base = getActiveSpec(prev);
                  updated = applyActiveSpec(updated, {
                    ...base,
                    shape: 'round',
                    diameter: d,
                  });
                }
                if (autoAdvance && !isWizardRectOrBar(updated) && isStepCompleted(updated, 'holeType')) {
                  return { ...updated, expandedStep: getNextIncompleteRequiredStep(updated) };
                }
                return updated;
              });
            };

            return (
              <SummaryAccordion
                key="holeType"
                title="Loại lỗ đột"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('holeType')}
              >
                <div className="space-y-2.5">
                  <div>
                    <span className={LBL_DARK}>Chọn kiểu lỗ đột</span>
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState((prev) => {
                            let updated: WizardState = {
                              ...prev,
                              holeTypeChoice: 'eus',
                              holeShapeChoice: 'oval',
                              customOvalW: null,
                              customOvalL: null,
                              customRoundD: null,
                              holeSpecChosen: true,
                            };
                            updated = applyActiveSpec(updated, { ...eusOvalSpec });
                            if (!isWizardRectOrBar(updated) && isStepCompleted(updated, 'holeType')) {
                              return { ...updated, expandedStep: getNextIncompleteRequiredStep(updated) };
                            }
                            return { ...updated, expandedStep: 'holeType' };
                          })
                        }
                        className={`rounded border px-1 py-1.5 text-[10.5px] font-medium transition-colors ${
                          state.holeTypeChoice === 'eus'
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Tiêu chuẩn EUS
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState((prev) => ({
                            ...prev,
                            holeTypeChoice: 'oval',
                            holeShapeChoice: 'oval',
                            customOvalW: prev.holeTypeChoice === 'oval' ? prev.customOvalW : null,
                            customOvalL: prev.holeTypeChoice === 'oval' ? prev.customOvalL : null,
                            customRoundD: null,
                            holeSpecChosen:
                              prev.holeTypeChoice === 'oval' &&
                              prev.customOvalW !== null &&
                              prev.customOvalL !== null &&
                              prev.customOvalW >= 2 &&
                              prev.customOvalL >= prev.customOvalW,
                            expandedStep: 'holeType',
                          }))
                        }
                        className={`rounded border px-1 py-1.5 text-[10.5px] font-medium transition-colors ${
                          state.holeTypeChoice === 'oval'
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Oval
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState((prev) => ({
                            ...prev,
                            holeTypeChoice: 'round',
                            holeShapeChoice: 'round',
                            customOvalW: null,
                            customOvalL: null,
                            customRoundD: prev.holeTypeChoice === 'round' ? prev.customRoundD : null,
                            holeSpecChosen:
                              prev.holeTypeChoice === 'round' &&
                              prev.customRoundD !== null &&
                              prev.customRoundD >= 2,
                            expandedStep: 'holeType',
                          }))
                        }
                        className={`rounded border px-1 py-1.5 text-[10.5px] font-medium transition-colors ${
                          state.holeTypeChoice === 'round'
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Tròn
                      </button>
                    </div>
                  </div>

                  {state.holeTypeChoice === 'eus' && (
                    <div className="rounded border border-sky-500/35 bg-sky-950/30 px-2.5 py-1.5 text-[11px] text-sky-200">
                      Áp chuẩn nhà máy: <strong>Oval {formatCleanNumber(eusOvalSpec.ovalWidth)}×{formatCleanNumber(eusOvalSpec.ovalLength)} mm</strong>
                    </div>
                  )}

                  {state.holeTypeChoice === 'oval' && (
                    <div className="grid grid-cols-2 gap-1.5 rounded border border-slate-700/80 bg-[#0F141B] p-2">
                      <div>
                        <label className={LBL_DARK}>Rộng (mm)</label>
                        <NumericDraftInput
                          value={state.customOvalW}
                          allowEmpty
                          min={2}
                          max={40}
                          placeholder="Nhập rộng"
                          ariaLabel="Oval rộng (mm)"
                          onLiveValid={(w) => commitCustomOval(w, state.customOvalL, false)}
                          onCommit={(w) => commitCustomOval(w, state.customOvalL, true)}
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>Dài (mm)</label>
                        <NumericDraftInput
                          value={state.customOvalL}
                          allowEmpty
                          min={2}
                          max={80}
                          placeholder="Nhập dài"
                          ariaLabel="Oval dài (mm)"
                          onLiveValid={(l) => commitCustomOval(state.customOvalW, l, false)}
                          onCommit={(l) => commitCustomOval(state.customOvalW, l, true)}
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                  )}

                  {state.holeTypeChoice === 'round' && (
                    <div className="rounded border border-slate-700/80 bg-[#0F141B] p-2">
                      <label className={LBL_DARK}>Đường kính D (mm)</label>
                      <div className="relative">
                        <NumericDraftInput
                          value={state.customRoundD}
                          allowEmpty
                          min={2}
                          max={60}
                          placeholder="Nhập đường kính D"
                          ariaLabel="Đường kính lỗ tròn D (mm)"
                          onLiveValid={(d) => commitCustomRound(d, false)}
                          onCommit={(d) => commitCustomRound(d, true)}
                          className={`${INPUT_DARK} pr-8`}
                        />
                        <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
                          mm
                        </span>
                      </div>
                    </div>
                  )}

                  {isRectOrBar && (
                    <>
                      {!state.holes.cornerHolesOnly && (
                        <>
                          <div>
                            <span className={LBL_DARK}>Kiểu chia lỗ</span>
                            <div className="grid grid-cols-3 gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  onChangeState((prev) => ({
                                    ...prev,
                                    holeDistChoice: 'standard',
                                    holes: {
                                      ...prev.holes,
                                      enabled: true,
                                      mode:
                                        prev.holes.mode === 'center-one'
                                          ? 'center-one'
                                          : 'standard',
                                    },
                                    expandedStep: 'holeType',
                                  }))
                                }
                                className={`rounded border px-1 py-1.5 text-[10.5px] font-medium ${
                                  state.holeDistChoice === 'standard'
                                    ? 'border-sky-400 bg-sky-600 text-white'
                                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                                }`}
                              >
                                Tiêu chuẩn
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onChangeState((prev) => ({
                                    ...prev,
                                    holeDistChoice: 'custom',
                                    holes: {
                                      ...prev.holes,
                                      enabled: true,
                                      mode: 'custom',
                                    },
                                    expandedStep: 'holeType',
                                  }))
                                }
                                className={`rounded border px-1 py-1.5 text-[10.5px] font-medium ${
                                  state.holeDistChoice === 'custom'
                                    ? 'border-sky-400 bg-sky-600 text-white'
                                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                                }`}
                              >
                                Theo yêu cầu
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onChangeState((prev) => ({
                                    ...prev,
                                    holeDistChoice: 'center-out',
                                    holes: {
                                      ...prev.holes,
                                      enabled: true,
                                      mode: 'center-out',
                                    },
                                    expandedStep: 'holeType',
                                  }))
                                }
                                className={`rounded border px-1 py-1.5 text-[10.5px] font-medium ${
                                  state.holeDistChoice === 'center-out'
                                    ? 'border-sky-400 bg-sky-600 text-white'
                                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                                }`}
                              >
                                Từ tâm ra biên
                              </button>
                            </div>
                          </div>

                          {(state.holeDistChoice === 'custom' ||
                            state.holeDistChoice === 'center-out') && (
                            <div className="space-y-1.5 rounded border border-amber-500/40 bg-amber-950/25 p-2">
                              <div className="grid grid-cols-3 gap-1.5">
                                <div>
                                  <label className={LBL_DARK}>
                                    {state.holeDistChoice === 'center-out'
                                      ? 'Bước P'
                                      : 'Bước lỗ'}
                                  </label>
                                  <NumericDraftInput
                                    value={state.holes.customStep}
                                    allowEmpty
                                    min={20}
                                    max={600}
                                    placeholder="Trống"
                                    onLiveValid={(v) =>
                                      onChangeState((prev) => ({
                                        ...prev,
                                        holes: { ...prev.holes, customStep: v },
                                      }))
                                    }
                                    onCommit={(v) =>
                                      onChangeState((prev) => ({
                                        ...prev,
                                        holes: { ...prev.holes, customStep: v },
                                      }))
                                    }
                                    className={INPUT_DARK}
                                  />
                                </div>
                                <div>
                                  <label className={LBL_DARK}>Mép Min</label>
                                  <NumericDraftInput
                                    value={state.holes.edgeMin}
                                    allowEmpty
                                    min={0}
                                    max={300}
                                    placeholder="Trống"
                                    onLiveValid={(v) =>
                                      onChangeState((prev) => ({
                                        ...prev,
                                        holes: { ...prev.holes, edgeMin: v },
                                      }))
                                    }
                                    onCommit={(v) =>
                                      onChangeState((prev) => ({
                                        ...prev,
                                        holes: { ...prev.holes, edgeMin: v },
                                      }))
                                    }
                                    className={INPUT_DARK}
                                  />
                                </div>
                                <div>
                                  <label className={LBL_DARK}>Mép Max</label>
                                  <NumericDraftInput
                                    value={state.holes.edgeMax}
                                    allowEmpty
                                    min={0}
                                    max={500}
                                    placeholder="Trống"
                                    onLiveValid={(v) =>
                                      onChangeState((prev) => ({
                                        ...prev,
                                        holes: { ...prev.holes, edgeMax: v },
                                      }))
                                    }
                                    onCommit={(v) =>
                                      onChangeState((prev) => ({
                                        ...prev,
                                        holes: { ...prev.holes, edgeMax: v },
                                      }))
                                    }
                                    className={INPUT_DARK}
                                  />
                                </div>
                              </div>
                              {state.holeDistChoice === 'center-out' && (
                                <p className="text-[10px] leading-snug text-amber-200/90">
                                  {isBar
                                    ? '1 lỗ tại tâm thanh (L/2), rải ±P đối xứng ra hai đầu thanh.'
                                    : '1 lỗ tại tâm cạnh, rải ±P ra hai biên (mốc: tâm lỗ góc ở cạnh phủ, mép đầu thanh ở cạnh lọt lòng).'}
                                </p>
                              )}
                              {isBar && state.holeDistChoice === 'custom' && (
                                <p className="text-[10px] leading-snug text-amber-200/90">
                                  Tính trực tiếp trên chiều dài thật [0..L] (không trừ cánh B).
                                </p>
                              )}
                            </div>
                          )}
                        </>
                      )}

                      {/* Lỗ tùy chọn (gộp trực tiếp trong bước Loại lỗ đột — tùy chọn mở rộng) */}
                      <div className="space-y-1.5 border-t border-slate-800/90 pt-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10.5px] font-medium text-slate-400">
                            Lỗ tùy chọn <span className="font-normal text-slate-500">(tùy chọn)</span>
                          </span>
                        </div>

                        <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-[#0F1318] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-600">
                          <input
                            type="checkbox"
                            checked={state.holes.skipCornerHoles}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              onChangeState((prev) => ({
                                ...prev,
                                holes: {
                                  ...prev.holes,
                                  enabled: true,
                                  skipCornerHoles: checked,
                                  ...(checked ? { cornerHolesOnly: false } : {}),
                                },
                              }));
                            }}
                            className="accent-sky-400"
                          />
                          <span>
                            {isBar ? 'Bỏ 2 lỗ góc (chỉ đột lỗ thân)' : 'Bỏ 4 lỗ góc (chỉ đột lỗ thân)'}
                          </span>
                        </label>

                        <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-[#0F1318] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-600">
                          <input
                            type="checkbox"
                            checked={state.holes.independentCornerHoles}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              onChangeState((prev) => ({
                                ...prev,
                                holes: {
                                  ...prev.holes,
                                  enabled: true,
                                  independentCornerHoles: checked,
                                  ...(checked ? { cornerHolesOnly: false } : {}),
                                  cornerHole: checked
                                    ? { ...prev.holes.cornerHole }
                                    : { ...prev.holes.bodyHole },
                                },
                              }));
                            }}
                            className="accent-sky-400"
                          />
                          <span>Lỗ góc khác lỗ còn lại</span>
                        </label>

                        <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-[#0F1318] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-600">
                          <input
                            type="checkbox"
                            checked={state.holes.mode === 'center-one'}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              onChangeState((prev) => ({
                                ...prev,
                                holeDistChoice: checked
                                  ? (prev.holeDistChoice ?? 'standard')
                                  : prev.holeDistChoice,
                                holes: {
                                  ...prev.holes,
                                  enabled: true,
                                  ...(checked ? { cornerHolesOnly: false } : {}),
                                  mode: checked
                                    ? 'center-one'
                                    : (prev.holeDistChoice ?? 'standard'),
                                },
                              }));
                            }}
                            className="accent-sky-400"
                          />
                          <span>
                            {isBar
                              ? 'Lỗ chính giữa (1 lỗ tâm thanh)'
                              : 'Lỗ chính giữa (1 lỗ tâm mỗi cạnh)'}
                          </span>
                        </label>

                        <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-[#0F1318] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-600">
                          <input
                            type="checkbox"
                            checked={Boolean(state.holes.cornerHolesOnly)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              onChangeState((prev) => ({
                                ...prev,
                                holes: {
                                  ...prev.holes,
                                  enabled: true,
                                  cornerHolesOnly: checked,
                                  ...(checked
                                    ? {
                                        skipCornerHoles: false,
                                        independentCornerHoles: false,
                                        customEdgeHoles: undefined,
                                        cornerHole: { ...prev.holes.bodyHole },
                                        mode:
                                          prev.holes.mode === 'center-one'
                                            ? (prev.holeDistChoice ?? 'standard')
                                            : prev.holes.mode,
                                      }
                                    : {}),
                                },
                              }));
                            }}
                            className="accent-sky-400"
                          />
                          <span>
                            {isBar
                              ? 'Chỉ có lỗ góc (2 lỗ góc 2 đầu thanh)'
                              : 'Chỉ có lỗ góc (4 lỗ góc trên cạnh phủ)'}
                          </span>
                        </label>

                        {state.holes.independentCornerHoles && !state.holes.cornerHolesOnly && (
                          <div className="space-y-2 pt-1">
                            <HoleSpecEditor
                              theme="dark"
                              title={isBar ? '2 Lỗ góc' : '4 Lỗ góc'}
                              value={state.holes.cornerHole}
                              eusStandardOval={globalSettings.holes.ovalSizes.D8}
                              disabled={state.holes.skipCornerHoles}
                              onChange={(spec) =>
                                onChangeState((prev) => ({
                                  ...prev,
                                  holes: { ...prev.holes, cornerHole: spec },
                                }))
                              }
                            />
                            <HoleSpecEditor
                              theme="dark"
                              title="Lỗ thân còn lại"
                              value={state.holes.bodyHole}
                              eusStandardOval={globalSettings.holes.ovalSizes.D8}
                              quickSmallRoundSizes={[4, 5, 6]}
                              onChange={(spec) =>
                                onChangeState((prev) => ({
                                  ...prev,
                                  holes: { ...prev.holes, bodyHole: spec },
                                }))
                              }
                            />
                          </div>
                        )}

                        {onOpenEdgeHoleEditor && (
                          <button
                            type="button"
                            disabled={
                              !readyToPreview ||
                              state.L === null ||
                              (!isBar && state.W === null)
                            }
                            onClick={() => onOpenEdgeHoleEditor()}
                            className={`flex w-full items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                              !readyToPreview ||
                              state.L === null ||
                              (!isBar && state.W === null)
                                ? 'cursor-not-allowed border-slate-800 bg-slate-900/50 text-slate-500'
                                : hasActiveCustomEdgeHoles(state.holes)
                                  ? 'border-sky-400 bg-sky-950/60 text-sky-200 hover:bg-sky-900/60'
                                  : 'border-slate-700 bg-[#0F1318] text-sky-300 hover:border-sky-500/60 hover:bg-slate-800/80'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                              {isBar ? 'Sửa lỗ tự do trên thanh...' : 'Sửa lỗ từng cạnh / Tự do...'}
                            </span>
                            {hasActiveCustomEdgeHoles(state.holes) && (
                              <span className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[9.5px] font-semibold text-sky-300">
                                Đang sửa riêng
                              </span>
                            )}
                          </button>
                        )}
                      </div>

                      {completed && (
                        <button
                          type="button"
                          onClick={() =>
                            onChangeState((prev) => ({
                              ...prev,
                              expandedStep: getNextIncompleteRequiredStep(prev),
                            }))
                          }
                          className="flex w-full items-center justify-center gap-1 rounded border border-emerald-500/60 bg-emerald-600/20 py-1.5 text-[11px] font-medium text-emerald-200 transition-colors hover:bg-emerald-600/35"
                        >
                          <span>
                            {state.fabricationChoice === null
                              ? 'Tiếp tục → Gia Công'
                              : 'Xong · Thu gọn mục này'}
                          </span>
                        </button>
                      )}
                    </>
                  )}

                  {fType === 'vanh-v-tron' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className={LBL_DARK}>Số lượng lỗ (Auto nếu trống)</label>
                        <NumericDraftInput
                          value={state.circularHoleCount}
                          allowEmpty
                          min={4}
                          max={120}
                          integer
                          placeholder="Tự động"
                          onCommit={(v) =>
                            onChangeState((prev) => ({ ...prev, circularHoleCount: v }))
                          }
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>ĐK vòng lỗ BCD</label>
                        <NumericDraftInput
                          value={state.bcd}
                          allowEmpty
                          min={(state.dIn ?? 500) + 6}
                          placeholder={`Giữa (${formatCleanNumber((state.dIn ?? 500) + (state.rimWidth ?? 40))})`}
                          onCommit={(v) => onChangeState((prev) => ({ ...prev, bcd: v }))}
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                  )}

                  {!isRectOrBar && fType !== 'vanh-v-tron' && (
                    <div>
                      <label className={LBL_DARK}>
                        Cách đỉnh lỗ treo kc_dinh (mặc định L1/2)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <NumericDraftInput
                          value={state.taiKcDinh}
                          allowEmpty
                          min={5}
                          max={Math.max(10, (state.taiL1 ?? 45) - 4)}
                          placeholder={formatCleanNumber((state.taiL1 ?? 45) / 2)}
                          onCommit={(v) => onChangeState((prev) => ({ ...prev, taiKcDinh: v }))}
                          className={INPUT_DARK}
                        />
                        {state.taiKcDinh !== null && (
                          <button
                            type="button"
                            onClick={() => onChangeState((prev) => ({ ...prev, taiKcDinh: null }))}
                            className="shrink-0 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] text-sky-300"
                          >
                            Mặc định
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'fabrication') {
            const isCustomL =
              state.moduleSplit.count >= 2 &&
              state.moduleSplit.customLengths.length >= state.moduleSplit.count - 1;
            const countW = state.moduleSplit.countW ?? 1;
            const customW = state.moduleSplit.customLengthsW ?? [];
            const isCustomW = countW >= 2 && customW.length >= countW - 1;

            const updateCustomSegL = (segIdx: number, val: number) => {
              if (!splitPlanL || !state.L) return;
              const nextNoms = [...splitPlanL.nominalDuctLengths];
              nextNoms[segIdx] = val;
              onChangeState((prev) => ({
                ...prev,
                moduleSplit: {
                  ...prev.moduleSplit,
                  customLengths: nextNoms.slice(0, -1),
                },
              }));
            };

            const updateCustomSegW = (segIdx: number, val: number) => {
              if (!splitPlanW || !state.W) return;
              const nextNoms = [...splitPlanW.nominalDuctLengths];
              nextNoms[segIdx] = val;
              onChangeState((prev) => ({
                ...prev,
                moduleSplit: {
                  ...prev.moduleSplit,
                  customLengthsW: nextNoms.slice(0, -1),
                },
              }));
            };

            return (
              <SummaryAccordion
                key="fabrication"
                title="Gia Công"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('fabrication')}
              >
                <div className="space-y-2.5">
                  <div>
                    <span className={LBL_DARK}>
                      {isBar ? 'Kiểu liên kết' : 'Kiểu liên kết đuôi bích'}
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          completeAndAdvance((prev) => ({
                            ...prev,
                            fabricationChoice: 'weld',
                            rivet: { ...prev.rivet, mode: 'weld' },
                          }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-medium ${
                          state.fabricationChoice === 'weld'
                            ? 'border-emerald-500 bg-emerald-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Hàn
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          completeAndAdvance((prev) => ({
                            ...prev,
                            fabricationChoice: 'rivet',
                            rivet: { ...prev.rivet, mode: 'rivet' },
                          }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-medium ${
                          state.fabricationChoice === 'rivet'
                            ? 'border-emerald-500 bg-emerald-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Tán đinh (Ø{formatCleanNumber(state.rivet.diameter)})
                      </button>
                    </div>
                  </div>

                  {isBar && (
                    <>
                      {/* VÁT ĐẦU TRÁI / PHẢI */}
                      <div className="space-y-1.5 rounded border border-slate-700/80 bg-[#0F141B] p-2">
                        <span className={LBL_DARK}>Vát đầu (Trái / Phải)</span>
                        {(['left', 'right'] as const).map((side) => {
                          const ch: StandaloneBarEndChamfer = state.barEndChamfers[side];
                          const wingsAvailable: BarWingKey[] =
                            state.barShape === 'u' ? ['A', 'B', 'G'] : ['A', 'B'];
                          const angleDeg =
                            ch.mode === '45deg'
                              ? 45
                              : computeChamferAngleDeg(ch.lengthX, ch.depthY);
                          const updateSide = (patch: Partial<StandaloneBarEndChamfer>) =>
                            onChangeState((prev) => ({
                              ...prev,
                              barEndChamfers: {
                                ...prev.barEndChamfers,
                                [side]: { ...prev.barEndChamfers[side], ...patch },
                              },
                            }));
                          const toggleWing = (w: BarWingKey) => {
                            const has = ch.wings.includes(w);
                            const next = has
                              ? ch.wings.filter((k) => k !== w)
                              : [...ch.wings, w];
                            updateSide({ wings: next.length > 0 ? next : [w] });
                          };
                          return (
                            <div
                              key={side}
                              className="space-y-1.5 rounded border border-slate-800 bg-slate-950/70 p-2"
                            >
                              <label className="flex cursor-pointer items-center justify-between text-[11px] font-medium text-slate-200">
                                <span>{side === 'left' ? 'Vát đầu trái' : 'Vát đầu phải'}</span>
                                <input
                                  type="checkbox"
                                  checked={ch.enabled}
                                  onChange={(e) => updateSide({ enabled: e.target.checked })}
                                  className="accent-sky-400"
                                />
                              </label>
                              {ch.enabled && (
                                <div className="space-y-1.5 pt-0.5">
                                  <div className="grid grid-cols-2 gap-1">
                                    <button
                                      type="button"
                                      onClick={() => updateSide({ mode: '45deg' })}
                                      className={`rounded border py-1 text-[10px] font-medium ${
                                        ch.mode === '45deg'
                                          ? 'border-sky-400 bg-sky-600 text-white'
                                          : 'border-slate-700 bg-slate-900 text-slate-300'
                                      }`}
                                    >
                                      Vát 45°
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => updateSide({ mode: 'custom' })}
                                      className={`rounded border py-1 text-[10px] font-medium ${
                                        ch.mode === 'custom'
                                          ? 'border-amber-400 bg-amber-600 text-white'
                                          : 'border-slate-700 bg-slate-900 text-slate-300'
                                      }`}
                                    >
                                      Tùy chỉnh ({formatCleanNumber(angleDeg, 1)}°)
                                    </button>
                                  </div>
                                  {ch.mode === '45deg' ? (
                                    <div>
                                      <span className="mb-0.5 block text-[10px] text-slate-400">
                                        Cỡ vát 45° (mm)
                                      </span>
                                      <NumericDraftInput
                                        value={ch.size}
                                        min={1}
                                        max={300}
                                        ariaLabel={`Cỡ vát 45 độ đầu ${side === 'left' ? 'trái' : 'phải'}`}
                                        onLiveValid={(v) => updateSide({ size: v })}
                                        onCommit={(v) => v !== null && updateSide({ size: v })}
                                        className={INPUT_DARK}
                                      />
                                    </div>
                                  ) : (
                                    <div className="grid grid-cols-2 gap-1.5">
                                      <div>
                                        <span className="mb-0.5 block text-[10px] text-slate-400">
                                          Dài dọc thanh (mm)
                                        </span>
                                        <NumericDraftInput
                                          value={ch.lengthX}
                                          min={1}
                                          max={500}
                                          ariaLabel={`Chiều dài vát đầu ${side === 'left' ? 'trái' : 'phải'}`}
                                          onLiveValid={(v) => updateSide({ lengthX: v })}
                                          onCommit={(v) =>
                                            v !== null && updateSide({ lengthX: v })
                                          }
                                          className={INPUT_DARK}
                                        />
                                      </div>
                                      <div>
                                        <span className="mb-0.5 block text-[10px] text-slate-400">
                                          Sâu vào cánh (mm)
                                        </span>
                                        <NumericDraftInput
                                          value={ch.depthY}
                                          min={1}
                                          max={300}
                                          ariaLabel={`Chiều sâu vát đầu ${side === 'left' ? 'trái' : 'phải'}`}
                                          onLiveValid={(v) => updateSide({ depthY: v })}
                                          onCommit={(v) =>
                                            v !== null && updateSide({ depthY: v })
                                          }
                                          className={INPUT_DARK}
                                        />
                                      </div>
                                    </div>
                                  )}
                                  <div>
                                    <span className="mb-0.5 block text-[10px] text-slate-400">
                                      Cánh áp dụng
                                    </span>
                                    <div className="flex gap-1">
                                      {wingsAvailable.map((w) => {
                                        const active = ch.wings.includes(w);
                                        return (
                                          <button
                                            key={w}
                                            type="button"
                                            onClick={() => toggleWing(w)}
                                            className={`flex-1 rounded border py-1 text-[10px] font-semibold ${
                                              active
                                                ? 'border-emerald-400 bg-emerald-600 text-white'
                                                : 'border-slate-700 bg-slate-900 text-slate-400 hover:bg-slate-800'
                                            }`}
                                          >
                                            Cánh {w}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* KHẤU TỰ DO THEO Ý */}
                      <div className="space-y-1.5 rounded border border-slate-700/80 bg-[#0F141B] p-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-medium text-slate-200">
                            Khấu tự do theo ý ({state.barFreeNotches.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const newNotch: StandaloneBarNotch = {
                                id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                                wing: 'A',
                                anchor: 'left',
                                length: Math.min(40, Math.max(10, Math.floor((state.L ?? 1000) / 4))),
                                depth: Math.min(20, Math.max(5, Math.floor((state.wingA ?? 40) / 2))),
                              };
                              onChangeState((prev) => ({
                                ...prev,
                                barFreeNotches: [...prev.barFreeNotches, newNotch],
                              }));
                            }}
                            className="inline-flex items-center gap-1 rounded border border-sky-500/60 bg-sky-900/40 px-2 py-0.5 text-[10px] font-medium text-sky-200 hover:bg-sky-800/50"
                          >
                            <Plus className="h-3 w-3" />
                            Thêm vết khấu
                          </button>
                        </div>

                        {state.barFreeNotches.length === 0 ? (
                          <p className="text-[10px] text-slate-500">
                            Chưa có vết khấu tự do. Bấm &ldquo;Thêm vết khấu&rdquo; để khấu chữ nhật trên cánh A, B{state.barShape === 'u' ? ' hoặc G' : ''}.
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {state.barFreeNotches.map((notch, idx) => {
                              const wingsAvailable: BarWingKey[] =
                                state.barShape === 'u' ? ['A', 'B', 'G'] : ['A', 'B'];
                              const updateNotch = (patch: Partial<StandaloneBarNotch>) =>
                                onChangeState((prev) => ({
                                  ...prev,
                                  barFreeNotches: prev.barFreeNotches.map((n) =>
                                    n.id === notch.id ? { ...n, ...patch } : n,
                                  ),
                                }));
                              return (
                                <div
                                  key={notch.id}
                                  className="space-y-1.5 rounded border border-slate-800 bg-slate-950/70 p-2"
                                >
                                  <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-semibold text-amber-300">
                                      Vết khấu #{idx + 1}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onChangeState((prev) => ({
                                          ...prev,
                                          barFreeNotches: prev.barFreeNotches.filter(
                                            (n) => n.id !== notch.id,
                                          ),
                                        }))
                                      }
                                      title="Xóa vết khấu"
                                      className="rounded p-0.5 text-slate-400 hover:bg-rose-950 hover:text-rose-300"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <div>
                                      <span className="mb-0.5 block text-[10px] text-slate-400">
                                        Cánh khấu
                                      </span>
                                      <select
                                        value={notch.wing}
                                        onChange={(e) =>
                                          updateNotch({ wing: e.target.value as BarWingKey })
                                        }
                                        className={INPUT_DARK}
                                      >
                                        {wingsAvailable.map((w) => (
                                          <option key={w} value={w}>
                                            Cánh {w}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <span className="mb-0.5 block text-[10px] text-slate-400">
                                        Vị trí
                                      </span>
                                      <select
                                        value={notch.anchor}
                                        onChange={(e) => {
                                          const anchor = e.target.value as BarNotchAnchor;
                                          updateNotch({
                                            anchor,
                                            x:
                                              anchor === 'x'
                                                ? notch.x ??
                                                  Math.max(
                                                    10,
                                                    Math.round(((state.L ?? 1000) - notch.length) / 2),
                                                  )
                                                : undefined,
                                          });
                                        }}
                                        className={INPUT_DARK}
                                      >
                                        <option value="left">Đầu trái</option>
                                        <option value="right">Đầu phải</option>
                                        <option value="x">Tọa độ X</option>
                                      </select>
                                    </div>
                                  </div>
                                  <div
                                    className={`grid gap-1.5 ${
                                      notch.anchor === 'x' ? 'grid-cols-3' : 'grid-cols-2'
                                    }`}
                                  >
                                    {notch.anchor === 'x' && (
                                      <div>
                                        <span className="mb-0.5 block text-[10px] text-slate-400">
                                          Cách trái X
                                        </span>
                                        <NumericDraftInput
                                          value={notch.x ?? 0}
                                          min={0}
                                          max={Math.max(0, (state.L ?? 1000) - 1)}
                                          ariaLabel={`Tọa độ X vết khấu ${idx + 1}`}
                                          onLiveValid={(v) => updateNotch({ x: v })}
                                          onCommit={(v) => v !== null && updateNotch({ x: v })}
                                          className={INPUT_DARK}
                                        />
                                      </div>
                                    )}
                                    <div>
                                      <span className="mb-0.5 block text-[10px] text-slate-400">
                                        Dài (mm)
                                      </span>
                                      <NumericDraftInput
                                        value={notch.length}
                                        min={1}
                                        max={Math.max(10, (state.L ?? 1000) - 1)}
                                        ariaLabel={`Chiều dài vết khấu ${idx + 1}`}
                                        onLiveValid={(v) => updateNotch({ length: v })}
                                        onCommit={(v) => v !== null && updateNotch({ length: v })}
                                        className={INPUT_DARK}
                                      />
                                    </div>
                                    <div>
                                      <span className="mb-0.5 block text-[10px] text-slate-400">
                                        Sâu (mm)
                                      </span>
                                      <NumericDraftInput
                                        value={notch.depth}
                                        min={1}
                                        max={300}
                                        ariaLabel={`Chiều sâu vết khấu ${idx + 1}`}
                                        onLiveValid={(v) => updateNotch({ depth: v })}
                                        onCommit={(v) => v !== null && updateNotch({ depth: v })}
                                        className={INPUT_DARK}
                                      />
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {!isBar && (
                    <div>
                      <span className={LBL_DARK}>Chia mảnh chiều L</span>
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { c: 1, lbl: 'Không chia' },
                          { c: 2, lbl: '2 đoạn' },
                          { c: 3, lbl: '3 đoạn' },
                          { c: 4, lbl: '4 đoạn' },
                        ].map((m) => (
                          <button
                            key={m.c}
                            type="button"
                            onClick={() =>
                              onChangeState((prev) => ({
                                ...prev,
                                moduleSplit: {
                                  ...prev.moduleSplit,
                                  count: m.c,
                                  customLengths: [],
                                },
                              }))
                            }
                            className={`rounded border py-1 text-[10px] font-medium ${
                              state.moduleSplit.count === m.c
                                ? 'border-sky-400 bg-sky-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            {m.lbl}
                          </button>
                        ))}
                      </div>

                      {state.moduleSplit.count >= 2 && splitPlanL && (
                        <div className="mt-2 space-y-1.5 rounded border border-slate-700/80 bg-[#0F141B] p-2">
                          <div className="grid grid-cols-2 gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                onChangeState((prev) => ({
                                  ...prev,
                                  moduleSplit: { ...prev.moduleSplit, customLengths: [] },
                                }))
                              }
                              className={`rounded border py-1 text-[10.5px] font-medium ${
                                !isCustomL
                                  ? 'border-sky-400 bg-sky-600 text-white'
                                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                              }`}
                            >
                              Chia đều
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (isCustomL) return;
                                const init = splitPlanL.nominalDuctLengths.slice(0, -1);
                                onChangeState((prev) => ({
                                  ...prev,
                                  moduleSplit: { ...prev.moduleSplit, customLengths: init },
                                }));
                              }}
                              className={`rounded border py-1 text-[10.5px] font-medium ${
                                isCustomL
                                  ? 'border-amber-400 bg-amber-600 text-white'
                                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                              }`}
                            >
                              Chia không đều
                            </button>
                          </div>

                          {isCustomL && (
                            <div className="grid grid-cols-3 gap-1.5">
                              {splitPlanL.nominalDuctLengths.map((nomLen, idx) => {
                                const isLast = idx === splitPlanL.count - 1;
                                return (
                                  <div key={idx}>
                                    <span className="mb-0.5 block text-[10px] text-slate-400">
                                      Đoạn {idx + 1} {isLast ? '(tự cân)' : ''}
                                    </span>
                                    {isLast ? (
                                      <div className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-medium tabular-nums text-sky-300">
                                        {formatCleanNumber(nomLen, 1)}
                                      </div>
                                    ) : (
                                      <NumericDraftInput
                                        value={nomLen}
                                        min={40}
                                        max={Math.max(40, (state.L ?? 1000) - 40)}
                                        ariaLabel={`Chiều dài đoạn L ${idx + 1}`}
                                        onCommit={(v) => v !== null && updateCustomSegL(idx, v)}
                                        className={INPUT_DARK}
                                      />
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {splitPlanL.offsetNote && (
                            <p className="text-[10px] leading-snug text-slate-400">
                              {splitPlanL.offsetNote}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {!isBar && fType === 'bich-v-tuy-chon' && (
                    <div>
                      <span className={LBL_DARK}>Chia mảnh chiều W (Bích V tùy chọn)</span>
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { c: 1, lbl: 'Không chia' },
                          { c: 2, lbl: 'W:2' },
                          { c: 3, lbl: 'W:3' },
                          { c: 4, lbl: 'W:4' },
                        ].map((m) => (
                          <button
                            key={m.c}
                            type="button"
                            onClick={() =>
                              onChangeState((prev) => ({
                                ...prev,
                                moduleSplit: {
                                  ...prev.moduleSplit,
                                  countW: m.c,
                                  customLengthsW: [],
                                },
                              }))
                            }
                            className={`rounded border py-1 text-[10px] font-medium ${
                              countW === m.c
                                ? 'border-cyan-400 bg-cyan-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            {m.lbl}
                          </button>
                        ))}
                      </div>

                      {countW >= 2 && splitPlanW && (
                        <div className="mt-2 space-y-1.5 rounded border border-slate-700/80 bg-[#0F141B] p-2">
                          <div className="grid grid-cols-2 gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                onChangeState((prev) => ({
                                  ...prev,
                                  moduleSplit: { ...prev.moduleSplit, customLengthsW: [] },
                                }))
                              }
                              className={`rounded border py-1 text-[10.5px] font-medium ${
                                !isCustomW
                                  ? 'border-cyan-400 bg-cyan-600 text-white'
                                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                              }`}
                            >
                              Chia đều
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (isCustomW) return;
                                const init = splitPlanW.nominalDuctLengths.slice(0, -1);
                                onChangeState((prev) => ({
                                  ...prev,
                                  moduleSplit: { ...prev.moduleSplit, customLengthsW: init },
                                }));
                              }}
                              className={`rounded border py-1 text-[10.5px] font-medium ${
                                isCustomW
                                  ? 'border-amber-400 bg-amber-600 text-white'
                                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                              }`}
                            >
                              Chia không đều
                            </button>
                          </div>

                          {isCustomW && (
                            <div className="grid grid-cols-3 gap-1.5">
                              {splitPlanW.nominalDuctLengths.map((nomLen, idx) => {
                                const isLast = idx === splitPlanW.count - 1;
                                return (
                                  <div key={idx}>
                                    <span className="mb-0.5 block text-[10px] text-slate-400">
                                      W-Đ{idx + 1} {isLast ? '(tự cân)' : ''}
                                    </span>
                                    {isLast ? (
                                      <div className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-medium tabular-nums text-cyan-300">
                                        {formatCleanNumber(nomLen, 1)}
                                      </div>
                                    ) : (
                                      <NumericDraftInput
                                        value={nomLen}
                                        min={40}
                                        max={Math.max(40, (state.W ?? 500) - 40)}
                                        ariaLabel={`Chiều dài đoạn W ${idx + 1}`}
                                        onCommit={(v) => v !== null && updateCustomSegW(idx, v)}
                                        className={INPUT_DARK}
                                      />
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {splitPlanW.offsetNote && (
                            <p className="text-[10px] leading-snug text-slate-400">
                              {splitPlanW.offsetNote}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <label className="flex cursor-pointer items-center justify-between rounded border border-slate-700 bg-[#0F1318] px-2.5 py-1.5 text-[11px] font-medium text-slate-200">
                    <span>{isBar ? 'Khấu điểm chấn (1×2 mm)' : 'Khấu Chấn (1×2 mm)'}</span>
                    <input
                      type="checkbox"
                      checked={state.bendNotch.enabled}
                      onChange={(e) =>
                        onChangeState((prev) => ({
                          ...prev,
                          bendNotch: { ...prev.bendNotch, enabled: e.target.checked },
                        }))
                      }
                      className="accent-amber-400"
                    />
                  </label>
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'segments') {
            return (
              <SummaryAccordion
                key="segments"
                title="Chia mảnh Lego"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('segments')}
              >
                <div className="grid grid-cols-4 gap-1">
                  {([1, 2, 3, 4] as const).map((seg) => (
                    <button
                      key={seg}
                      type="button"
                      onClick={() =>
                        completeAndAdvance((prev) => ({ ...prev, segments: seg }))
                      }
                      className={`rounded border py-1.5 text-[11px] font-medium ${
                        state.segments === seg
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {seg === 1 ? 'Không chia' : `${seg} mảnh`}
                    </button>
                  ))}
                </div>
              </SummaryAccordion>
            );
          }

          if (stepId === 'tailRivets') {
            const tr = state.tailRivets;
            const tailLen =
              state.taiBaseShape === 'u'
                ? (state.taiL3 ?? 45)
                : (state.taiL2 ?? 45);
            const distOpposite = Math.max(0, tailLen - tr.lengthOffset);

            return (
              <SummaryAccordion
                key="tailRivets"
                title="Lỗ đinh tán cánh ôm"
                summaryValue={summaryVal}
                isOpen={isOpen}
                completed={completed}
                isNextPrompt={isNextPrompt}
                onToggle={() => openStep('tailRivets')}
              >
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className={LBL_DARK}>Đường kính lỗ tròn</span>
                      <div className="mb-1 flex gap-1">
                        {[5, 6, 7].map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() =>
                              onChangeState((prev) => ({
                                ...prev,
                                tailRivets: { ...prev.tailRivets, diameter: d },
                              }))
                            }
                            className={`flex-1 rounded border py-1 text-[10.5px] font-medium ${
                              Math.abs(tr.diameter - d) < 1e-4
                                ? 'border-emerald-400 bg-emerald-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            D{d}
                          </button>
                        ))}
                      </div>
                      <NumericDraftInput
                        value={tr.diameter}
                        min={2}
                        max={20}
                        ariaLabel="Đường kính lỗ đinh tán"
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: { ...prev.tailRivets, diameter: v },
                          }))
                        }
                        onCommit={(v) =>
                          v !== null &&
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: { ...prev.tailRivets, diameter: v },
                          }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>

                    <div>
                      <span className={LBL_DARK}>Số lượng lỗ (&gt;= 2)</span>
                      <div className="mb-1 flex gap-1">
                        {[2, 3, 4].map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() =>
                              onChangeState((prev) => ({
                                ...prev,
                                tailRivets: { ...prev.tailRivets, count: c },
                              }))
                            }
                            className={`flex-1 rounded border py-1 text-[10.5px] font-medium ${
                              tr.count === c
                                ? 'border-sky-400 bg-sky-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                      <NumericDraftInput
                        value={tr.count}
                        min={2}
                        max={12}
                        integer
                        ariaLabel="Số lượng lỗ cánh ôm"
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: { ...prev.tailRivets, count: Math.max(2, v) },
                          }))
                        }
                        onCommit={(v) =>
                          v !== null &&
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: { ...prev.tailRivets, count: Math.max(2, v) },
                          }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>
                  </div>

                  {/* Khoảng cách mép theo W */}
                  <div className="space-y-1.5 rounded border border-slate-800 bg-[#0F1318] p-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-200">
                      <input
                        type="checkbox"
                        checked={tr.symmetricWidth}
                        onChange={(e) =>
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: {
                              ...prev.tailRivets,
                              symmetricWidth: e.target.checked,
                              edgeRight: e.target.checked
                                ? prev.tailRivets.edgeLeft
                                : prev.tailRivets.edgeRight,
                            },
                          }))
                        }
                        className="accent-sky-400"
                      />
                      <span>Mép trái/phải đối xứng (chiều W)</span>
                    </label>
                    <div
                      className={`grid gap-1.5 ${tr.symmetricWidth ? 'grid-cols-1' : 'grid-cols-2'}`}
                    >
                      <div>
                        <label className={LBL_DARK}>
                          {tr.symmetricWidth ? 'Cách 2 mép chiều W (mm)' : 'Cách mép trái (mm)'}
                        </label>
                        <NumericDraftInput
                          value={tr.edgeLeft}
                          min={1}
                          max={150}
                          onLiveValid={(v) =>
                            onChangeState((prev) => ({
                              ...prev,
                              tailRivets: {
                                ...prev.tailRivets,
                                edgeLeft: v,
                                edgeRight: prev.tailRivets.symmetricWidth
                                  ? v
                                  : prev.tailRivets.edgeRight,
                              },
                            }))
                          }
                          onCommit={(v) =>
                            v !== null &&
                            onChangeState((prev) => ({
                              ...prev,
                              tailRivets: {
                                ...prev.tailRivets,
                                edgeLeft: v,
                                edgeRight: prev.tailRivets.symmetricWidth
                                  ? v
                                  : prev.tailRivets.edgeRight,
                              },
                            }))
                          }
                          className={INPUT_DARK}
                        />
                      </div>
                      {!tr.symmetricWidth && (
                        <div>
                          <label className={LBL_DARK}>Cách mép phải (mm)</label>
                          <NumericDraftInput
                            value={tr.edgeRight}
                            min={1}
                            max={150}
                            onLiveValid={(v) =>
                              onChangeState((prev) => ({
                                ...prev,
                                tailRivets: { ...prev.tailRivets, edgeRight: v },
                              }))
                            }
                            onCommit={(v) =>
                              v !== null &&
                              onChangeState((prev) => ({
                                ...prev,
                                tailRivets: { ...prev.tailRivets, edgeRight: v },
                              }))
                            }
                            className={INPUT_DARK}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Mốc đo dọc chiều dài cánh */}
                  <div className="space-y-1.5 rounded border border-slate-800 bg-[#0F1318] p-2">
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: { ...prev.tailRivets, lengthAnchor: 'from-end' },
                          }))
                        }
                        className={`rounded border py-1 text-[10.5px] font-medium ${
                          tr.lengthAnchor === 'from-end'
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-300'
                        }`}
                      >
                        Từ mép đầu cánh
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: { ...prev.tailRivets, lengthAnchor: 'from-bend' },
                          }))
                        }
                        className={`rounded border py-1 text-[10.5px] font-medium ${
                          tr.lengthAnchor === 'from-bend'
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-300'
                        }`}
                      >
                        Từ đường chấn
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <NumericDraftInput
                        value={tr.lengthOffset}
                        min={2}
                        max={300}
                        onLiveValid={(v) =>
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: { ...prev.tailRivets, lengthOffset: v },
                          }))
                        }
                        onCommit={(v) =>
                          v !== null &&
                          onChangeState((prev) => ({
                            ...prev,
                            tailRivets: { ...prev.tailRivets, lengthOffset: v },
                          }))
                        }
                        className={`${INPUT_DARK} w-24`}
                      />
                      <span className="text-[10px] text-slate-400">
                        {tr.lengthAnchor === 'from-end'
                          ? `Cách đường chấn: ${formatCleanNumber(distOpposite, 1)} mm`
                          : `Cách đầu cánh: ${formatCleanNumber(distOpposite, 1)} mm`}
                      </span>
                    </div>
                  </div>
                </div>
              </SummaryAccordion>
            );
          }

          return null;
          })();

          if (!stepNode) return null;
          return (
            <React.Fragment key={stepId}>
              {showGroupHeader && (
                <div
                  className={`flex items-center justify-between px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 ${
                    stepIdx > 0 ? 'mt-2 border-t border-slate-800/90 pt-2' : 'pt-0.5'
                  }`}
                >
                  <span>{DRAWER_STEP_GROUP_META[grpId].label}</span>
                  <span
                    className={`font-mono text-[10px] ${
                      grpAllDone ? 'text-emerald-300' : 'text-slate-400'
                    }`}
                  >
                    {grpAllDone
                      ? `Đủ (${grpSteps.length})`
                      : `Còn ${grpSteps.length - grpDoneCount}`}
                  </span>
                </div>
              )}
              {stepNode}
            </React.Fragment>
          );
        })}

        {/* === CÁC MỤC TÙY CHỌN MẶC ĐỊNH HỢP LỆ (CHỈ HIỆN SAU KHI ĐỦ BƯỚC BẮT BUỘC) === */}
        {readyToPreview && fType && (isRectOrBar || fType === 'vanh-v-tron') && (
          <div className="space-y-1.5 border-t border-slate-800/90 pt-2">
            <div className="px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Tùy chỉnh nâng cao
            </div>

            {/* 1. CẠNH PHỦ (chỉ Bích vuông) */}
            {isRect && (
              <SummaryAccordion
                title="Cạnh phủ"
                summaryValue={outerBarSummary}
                isOpen={state.expandedStep === 'outerBar'}
                completed={true}
                onToggle={() => openStep('outerBar')}
              >
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'auto', lbl: 'Tự động' },
                      { id: 'long', lbl: 'Cạnh dài phủ' },
                      { id: 'short', lbl: 'Cạnh ngắn phủ' },
                    ] as Array<{ id: OuterBarMode; lbl: string }>
                  ).map((ob) => (
                    <button
                      key={ob.id}
                      type="button"
                      onClick={() =>
                        onChangeState((prev) => ({ ...prev, outerBarMode: ob.id }))
                      }
                      className={`rounded border px-1 py-1.5 text-[10.5px] font-medium ${
                        state.outerBarMode === ob.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                      }`}
                    >
                      {ob.lbl}
                    </button>
                  ))}
                </div>
              </SummaryAccordion>
            )}

            {/* 3. VỊ TRÍ TIM LỖ (Bích vuông & Thanh V/U rời) */}
            {isRectOrBar && (
              <SummaryAccordion
                title="Vị trí tim lỗ"
                summaryValue={holePosSummary}
                isOpen={state.expandedStep === 'holePosition'}
                completed={true}
                onToggle={() => openStep('holePosition')}
              >
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onChangeState((prev) => ({ ...prev, holeEdgeOffset: null }))
                      }
                      className={`rounded border py-1 text-[10.5px] font-medium ${
                        state.holeEdgeOffset === null
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      Mặc định
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeState((prev) => {
                          if (isBar) {
                            return {
                              ...prev,
                              holeEdgeOffset:
                                prev.holeEdgeOffset ??
                                getStandaloneBarDefaultHoleEdgeOffset(prev.wingB ?? 40),
                            };
                          }
                          const rectType: RectFlangeId =
                            fType === 'bich-u-vuong' ||
                            fType === 'bich-v8' ||
                            fType === 'bich-v-tuy-chon'
                              ? fType
                              : 'bich-v-vuong';
                          return {
                            ...prev,
                            holeEdgeOffset:
                              prev.holeEdgeOffset ??
                              getDefaultHoleEdgeOffset(
                                rectType,
                                prev.wingA ?? 40,
                                prev.wingB ?? 40,
                                prev.ductType ?? 'normal',
                                prev.orientation ?? 'outward',
                                globalSettings.geometry,
                              ),
                          };
                        })
                      }
                      className={`rounded border py-1 text-[10.5px] font-medium ${
                        state.holeEdgeOffset !== null
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      Lỗ cách mép
                    </button>
                  </div>
                  {state.holeEdgeOffset !== null && (
                    <div className="space-y-1.5 rounded border border-slate-800 bg-[#0F1318] p-2">
                      <label className={LBL_DARK}>
                        Khoảng cách từ mép ngoài tới tim lỗ (mm)
                      </label>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <NumericDraftInput
                            value={state.holeEdgeOffset}
                            min={5}
                            max={Math.max(10, (state.wingB ?? 40) - 4)}
                            placeholder="VD: 15"
                            ariaLabel="Lỗ cách mép (mm)"
                            onLiveValid={(v) =>
                              onChangeState((prev) => ({ ...prev, holeEdgeOffset: v }))
                            }
                            onCommit={(v) =>
                              v !== null &&
                              onChangeState((prev) => ({ ...prev, holeEdgeOffset: v }))
                            }
                            className={`${INPUT_DARK} pr-8`}
                          />
                          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
                            mm
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeState((prev) => ({ ...prev, holeEdgeOffset: null }))
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] text-sky-300"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset
                        </button>
                      </div>
                    </div>
                  )}
                  {isRect && (
                    <button
                      type="button"
                      onClick={onOpenSettingsGeometry}
                      className="inline-flex items-center gap-1 text-[10.5px] font-medium text-slate-400 hover:text-sky-300"
                    >
                      <Settings className="h-3 w-3" />
                      <span>Bù trừ lắp ghép đang cấu hình trong Cài đặt →</span>
                    </button>
                  )}
                </div>
              </SummaryAccordion>
            )}

            {/* 4. KHỚP NỐI LEGO (chỉ Vành V tròn) */}
            {fType === 'vanh-v-tron' && (
              <SummaryAccordion
                title="Khớp nối Lego"
                summaryValue={legoSummary}
                isOpen={state.expandedStep === 'fabrication'}
                completed={true}
                onToggle={() => openStep('fabrication')}
              >
                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className={LBL_DARK}>Rộng mộng</label>
                    <NumericDraftInput
                      value={state.legoTabWidth}
                      allowEmpty
                      min={5}
                      max={80}
                      placeholder={formatCleanNumber((state.rimWidth ?? 40) / 3, 1)}
                      onCommit={(v) =>
                        onChangeState((prev) => ({ ...prev, legoTabWidth: v }))
                      }
                      className={INPUT_DARK}
                    />
                  </div>
                  <div>
                    <label className={LBL_DARK}>Sâu mộng</label>
                    <NumericDraftInput
                      value={state.legoTabDepth}
                      allowEmpty
                      min={5}
                      max={80}
                      placeholder={formatCleanNumber((state.rimWidth ?? 40) / 3, 1)}
                      onCommit={(v) =>
                        onChangeState((prev) => ({ ...prev, legoTabDepth: v }))
                      }
                      className={INPUT_DARK}
                    />
                  </div>
                  <div>
                    <label className={LBL_DARK}>Khe laser</label>
                    <NumericDraftInput
                      value={state.legoClearance}
                      min={0}
                      max={2}
                      onCommit={(v) =>
                        v !== null &&
                        onChangeState((prev) => ({ ...prev, legoClearance: v }))
                      }
                      className={INPUT_DARK}
                    />
                  </div>
                </div>
              </SummaryAccordion>
            )}

            {/* Dòng tóm tắt khổ phôi trải phẳng (không trừ chấn) + Độ Dày */}
            {isRectOrBar && state.wingA !== null && state.wingB !== null && state.thickness !== null && (
              <div className="rounded border border-slate-800 bg-[#0F1318] px-2.5 py-1.5 text-[10.5px] text-slate-400">
                Khổ phôi trải phẳng:{' '}
                <span className="font-medium text-slate-200 tabular-nums">
                  {formatCleanNumber(
                    state.wingA +
                      state.wingB +
                      (fType === 'bich-u-vuong' || (isBar && state.barShape === 'u')
                        ? (state.uLipG ?? 0)
                        : 0),
                  )}{' '}
                  mm
                </span>{' '}
                · Độ Dày{' '}
                <span className="font-medium text-slate-200 tabular-nums">
                  {formatCleanNumber(state.thickness)} mm
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* === PHẦN ĐÁY CỐ ĐỊNH: Ghi chú thêm + Nút Lưu vẽ hàng loạt và Lưu làm mẫu === */}
      <div className="shrink-0 space-y-2 border-t border-slate-800 bg-[#0E131B] p-2.5">
        <div>
          <label className="mb-1 block text-[10.5px] font-medium text-slate-300">
            Ghi chú thêm <span className="font-normal text-slate-400">(tùy chọn)</span>
          </label>
          <input
            type="text"
            value={state.note}
            placeholder="Nhập ghi chú (đồng bộ với Vẽ Hàng Loạt)..."
            aria-label="Ghi chú thêm"
            onChange={(e) =>
              onChangeState((prev) => ({ ...prev, note: e.target.value }))
            }
            className="w-full rounded border border-slate-700 bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!readyToSave}
            onClick={onSaveOrUpdate}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold shadow-md transition-colors ${
              readyToSave
                ? isEditing
                  ? 'bg-sky-600 text-white hover:bg-sky-500'
                  : 'bg-emerald-600 text-white hover:bg-emerald-500'
                : 'cursor-not-allowed border border-slate-700 bg-slate-800/80 text-slate-500'
            }`}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isEditing ? 'Cập nhật mục' : 'Lưu vẽ hàng loạt'}</span>
          </button>

          {onSaveAsTemplate && (
            <button
              type="button"
              disabled={!readyToSave}
              onClick={onSaveAsTemplate}
              title="Lưu quy cách đang chọn làm Mẫu hay dùng (không lưu cứng kích thước và số lượng)"
              className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                readyToSave
                  ? 'border-slate-700 bg-slate-800/95 text-amber-200 hover:border-amber-500/60 hover:bg-slate-800'
                  : 'cursor-not-allowed border-slate-700 bg-slate-800/70 text-slate-500'
              }`}
            >
              <BookmarkPlus className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              <span>Lưu làm mẫu</span>
            </button>
          )}
        </div>

        {!readyToSave && (
          <p className="text-center text-[10.5px] text-slate-400">
            {readyToPreview
              ? 'Đã dựng hình xem trước — chọn xong Đột Lỗ để mở khóa Lưu và Xuất PDF, DXF.'
              : 'Vui lòng chọn đủ các mục từ trên xuống để dựng hình và lưu.'}
          </p>
        )}
      </div>
    </aside>
  );
};
