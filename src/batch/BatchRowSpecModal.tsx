import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { HoleSpecEditor } from '../core/components/HoleSpecEditor';
import { NumericDraftInput } from '../core/components/NumericDraftInput';
import { getProductDisplayLabel } from '../core/drawingWizard';
import { getEusStandardOvalSpec } from '../core/globalSettings';
import { formatCleanNumber, hasActiveCustomEdgeHoles } from '../core/holeDistribution';
import {
  DEFAULT_BEND_NOTCH,
  getDefaultAssemblyOffset,
  getDefaultHoleEdgeOffset,
  getRectGeometryMode,
  isAccessoryId,
  isRectFlangeId,
  resolveModuleSplitPlan,
} from '../core/thicknessGeometry';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  GlobalSettings,
  HoleSpec,
  OuterBarMode,
  RectFlangeId,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  VanhVTronParams,
} from '../core/types';

export type BatchRowSpecSection = 'shape' | 'holes' | 'fabrication';

export interface BatchRowSpecModalProps {
  open: boolean;
  item: BatchFlangeItem | null;
  initialSection?: BatchRowSpecSection;
  globalSettings: GlobalSettings;
  onApply: (nextItem: BatchFlangeItem) => void;
  onOpenEdgeHoleEditor?: (itemId: string) => void;
  onClose: () => void;
}

const INPUT_DARK =
  'w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs font-medium text-white tabular-nums placeholder:text-slate-500 focus:border-sky-400 focus:outline-none';
const LBL_DARK = 'mb-1 block text-[10.5px] font-medium text-slate-400';

/**
 * Hộp chỉnh thông số trực quan đầy đủ theo đúng chuẩn "Vẽ là phải chọn" cho 1 dòng Vẽ Hàng Loạt:
 * - Cạnh / Dáng (V3/V4/V5, cánh A×B, Bích U A×B×G + Hở/Kín góc, Vành tròn + Lego, Tai Treo)
 * - Đột Lỗ, Kiểu lỗ, Chia lỗ (Tiêu chuẩn / Theo yêu cầu / Từ tâm ra biên), Lỗ tùy chọn, Tim lỗ, Sửa lỗ từng cạnh
 * - Gia Công (Hàn/Tán đinh, Cạnh phủ, Chia đoạn L/W đều & không đều, Khấu Chấn)
 */
export const BatchRowSpecModal: React.FC<BatchRowSpecModalProps> = ({
  open,
  item,
  initialSection = 'holes',
  globalSettings,
  onApply,
  onOpenEdgeHoleEditor,
  onClose,
}) => {
  const [draft, setDraft] = useState<BatchFlangeItem | null>(null);
  const [activeSection, setActiveSection] = useState<BatchRowSpecSection>(initialSection);

  const shapeRef = useRef<HTMLDivElement | null>(null);
  const holesRef = useRef<HTMLDivElement | null>(null);
  const fabRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || !item) {
      setDraft(null);
      return;
    }
    setDraft(structuredClone(item));
    setActiveSection(initialSection);
  }, [open, item, initialSection]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !draft) return;
    const targetRef =
      initialSection === 'shape'
        ? shapeRef
        : initialSection === 'fabrication'
          ? fabRef
          : holesRef;
    const raf = window.requestAnimationFrame(() => {
      targetRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open, initialSection, draft?.id]);

  const eusOvalSpec = useMemo(
    () => getEusStandardOvalSpec(globalSettings),
    [globalSettings],
  );

  const { splitPlanL, splitPlanW } = useMemo(() => {
    if (!draft || !isRectFlangeId(draft.flangeType)) {
      return { splitPlanL: null, splitPlanW: null };
    }
    const rp = draft.params as BichVParams;
    const rectType = draft.flangeType as RectFlangeId;
    const geomMode = getRectGeometryMode(rectType, rp.ductType, rp.orientation, rp.wingA, rp.wingB);
    const offsetUsed =
      rp.customOffset !== null
        ? rp.customOffset
        : getDefaultAssemblyOffset(
            rectType,
            rp.ductType,
            rp.orientation,
            rp.wingA,
            rp.wingB,
            globalSettings.geometry,
          );
    const L_in = rp.L + offsetUsed;
    const W_in = rp.W + offsetUsed;
    const L_CAD = rp.orientation === 'outward' ? L_in + 2 * rp.wingB : L_in;
    const W_CAD = rp.orientation === 'outward' ? W_in + 2 * rp.wingB : W_in;
    const split = rp.moduleSplit ?? { count: 1, customLengths: [], countW: 1, customLengthsW: [] };

    const planL = resolveModuleSplitPlan({
      L: rp.L,
      L_in,
      L_CAD,
      wingB: rp.wingB,
      offsetUsed,
      geometryMode: geomMode,
      split: { count: split.count, customLengths: split.customLengths },
    });
    const planW =
      draft.flangeType === 'bich-v-tuy-chon'
        ? resolveModuleSplitPlan({
            L: rp.W,
            L_in: W_in,
            L_CAD: W_CAD,
            wingB: rp.wingB,
            offsetUsed,
            geometryMode: geomMode,
            split: {
              count: split.countW ?? 1,
              customLengths: split.customLengthsW ?? [],
            },
          })
        : null;
    return { splitPlanL: planL, splitPlanW: planW };
  }, [draft, globalSettings.geometry]);

  if (!open || !draft) return null;

  const isRect = isRectFlangeId(draft.flangeType);
  const isU = draft.flangeType === 'bich-u-vuong';
  const isCirc = draft.flangeType === 'vanh-v-tron';
  const isAcc = isAccessoryId(draft.flangeType);

  const rp = isRect ? (draft.params as BichVParams) : null;
  const up = isU ? (draft.params as BichUParams) : null;
  const cp = isCirc ? (draft.params as VanhVTronParams) : null;
  const tp = isAcc
    ? (draft.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams)
    : null;
  const ttc =
    draft.flangeType === 'tai-treo-tuy-chon' ? (draft.params as TaiTreoTuyChonParams) : null;

  const patchRect = (updater: (prev: BichVParams) => BichVParams) => {
    setDraft((prev) => {
      if (!prev || !isRectFlangeId(prev.flangeType)) return prev;
      return { ...prev, params: updater(prev.params as BichVParams) };
    });
  };

  const patchU = (updater: (prev: BichUParams) => BichUParams) => {
    setDraft((prev) => {
      if (!prev || prev.flangeType !== 'bich-u-vuong') return prev;
      return { ...prev, params: updater(prev.params as BichUParams) };
    });
  };

  const patchCirc = (updater: (prev: VanhVTronParams) => VanhVTronParams) => {
    setDraft((prev) => {
      if (!prev || prev.flangeType !== 'vanh-v-tron') return prev;
      return { ...prev, params: updater(prev.params as VanhVTronParams) };
    });
  };

  const patchTai = (
    updater: (
      prev: TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams,
    ) => TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams,
  ) => {
    setDraft((prev) => {
      if (!prev || !isAccessoryId(prev.flangeType)) return prev;
      return {
        ...prev,
        params: updater(prev.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams),
      };
    });
  };

  const scrollToSection = (sec: BatchRowSpecSection) => {
    setActiveSection(sec);
    const ref = sec === 'shape' ? shapeRef : sec === 'fabrication' ? fabRef : holesRef;
    ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  const defaultHoleEdgeMm = rp
    ? getDefaultHoleEdgeOffset(
        draft.flangeType as RectFlangeId,
        rp.wingA,
        rp.wingB,
        rp.ductType,
        rp.orientation,
        globalSettings.geometry,
      )
    : 15;

  const activeOuterBarMode: OuterBarMode = rp
    ? (rp.outerBarMode ?? (rp.swapOuterBars ? 'short' : 'auto'))
    : 'auto';

  const splitCfg = rp?.moduleSplit ?? { count: 1, customLengths: [], countW: 1, customLengthsW: [] };
  const isCustomL = splitCfg.count >= 2 && splitCfg.customLengths.length >= splitCfg.count - 1;
  const countW = splitCfg.countW ?? 1;
  const customW = splitCfg.customLengthsW ?? [];
  const isCustomW = countW >= 2 && customW.length >= countW - 1;

  const productLabel = getProductDisplayLabel(draft.flangeType, draft.params);

  const handleApplyBodyHoleSpec = (spec: HoleSpec) => {
    if (rp) {
      patchRect((p) => ({
        ...p,
        holes: {
          ...p.holes,
          enabled: true,
          bodyHole: { ...spec },
          cornerHole: p.holes.independentCornerHoles ? p.holes.cornerHole : { ...spec },
        },
      }));
    } else if (cp) {
      patchCirc((p) => ({ ...p, holesEnabled: true, holeSpec: { ...spec } }));
    } else if (tp) {
      patchTai((p) => ({ ...p, holesEnabled: true, holeSpec: { ...spec } }));
    }
  };

  const handleOpenEdgeEditor = () => {
    if (!onOpenEdgeHoleEditor) return;
    onApply(draft);
    onClose();
    onOpenEdgeHoleEditor(draft.id);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Chỉnh thông số chi tiết dòng"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#141920] text-slate-100 shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-[#0F1318] px-4 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">
                Chỉnh thông số trực quan
              </h3>
              <span className="rounded border border-sky-500/45 bg-sky-600/20 px-2 py-0.5 text-[11px] font-semibold text-sky-200">
                {productLabel}
              </span>
              {draft.meta.itemNo.trim() && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                  Mục {draft.meta.itemNo.trim()}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Chọn đầy đủ Cạnh/Dáng, Lỗ đột, Tim lỗ &amp; Gia Công theo đúng chuẩn &ldquo;Vẽ là phải chọn&rdquo;.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Đóng (ESC)"
            aria-label="Đóng hộp chỉnh thông số"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Thanh tab nhảy nhanh 3 khu vực */}
        <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-800 bg-[#111720] px-4 py-2 text-xs">
          {(
            [
              { id: 'shape', lbl: '1. Cạnh / Dáng' },
              { id: 'holes', lbl: '2. Đột lỗ & Tim lỗ' },
              { id: 'fabrication', lbl: '3. Gia Công & Chia đoạn' },
            ] as Array<{ id: BatchRowSpecSection; lbl: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => scrollToSection(tab.id)}
              className={`rounded-md border px-3 py-1 text-[11px] font-semibold transition-colors ${
                activeSection === tab.id
                  ? 'border-sky-400 bg-sky-600 text-white'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {tab.lbl}
            </button>
          ))}
        </div>

        {/* Nội dung cuộn dọc */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {/* === KHU VỰC 1: CẠNH / DÁNG === */}
          <div
            ref={shapeRef}
            className={`space-y-3 rounded-xl border p-3.5 ${
              activeSection === 'shape'
                ? 'border-sky-500/70 bg-[#111720]'
                : 'border-slate-800 bg-[#0F1318]'
            }`}
          >
            <div className="text-xs font-semibold uppercase tracking-wide text-sky-400">
              1. Cạnh / Dáng &amp; Quy cách
            </div>

            {draft.flangeType === 'bich-v-vuong' && rp && (
              <div>
                <span className={LBL_DARK}>Quy cách cánh V chuẩn</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { lbl: 'V3 (30×30)', a: 30, b: 30 },
                    { lbl: 'V4 (40×40)', a: 40, b: 40 },
                    { lbl: 'V5 (50×50)', a: 50, b: 50 },
                  ].map((v) => {
                    const active = rp.wingA === v.a && rp.wingB === v.b;
                    return (
                      <button
                        key={v.lbl}
                        type="button"
                        onClick={() => patchRect((p) => ({ ...p, wingA: v.a, wingB: v.b }))}
                        className={`rounded border py-1.5 text-[11px] font-semibold ${
                          active
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        {v.lbl}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {draft.flangeType === 'bich-v8' && (
              <div className="rounded border border-slate-700/80 bg-slate-900/70 px-3 py-2 text-[11px] text-slate-300">
                Bích V8 chuẩn nhà máy: Cánh ôm <strong>30 mm</strong> × Cánh lỗ <strong>80 mm</strong>.
              </div>
            )}

            {draft.flangeType === 'bich-v-tuy-chon' && rp && (
              <div className="space-y-2">
                <div className="grid grid-cols-4 gap-1.5">
                  {[
                    { a: 35, b: 45 },
                    { a: 40, b: 45 },
                    { a: 40, b: 50 },
                    { a: 45, b: 55 },
                  ].map((pr) => (
                    <button
                      key={`${pr.a}x${pr.b}`}
                      type="button"
                      onClick={() => patchRect((p) => ({ ...p, wingA: pr.a, wingB: pr.b }))}
                      className={`rounded border py-1 text-[11px] font-medium ${
                        rp.wingA === pr.a && rp.wingB === pr.b
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      }`}
                    >
                      {pr.a}×{pr.b}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={LBL_DARK}>Cánh ôm A (mm)</label>
                    <NumericDraftInput
                      value={rp.wingA}
                      min={15}
                      max={200}
                      onCommit={(v) => v !== null && patchRect((p) => ({ ...p, wingA: v }))}
                      className={INPUT_DARK}
                    />
                  </div>
                  <div>
                    <label className={LBL_DARK}>Cánh lỗ B (mm)</label>
                    <NumericDraftInput
                      value={rp.wingB}
                      min={15}
                      max={200}
                      onCommit={(v) => v !== null && patchRect((p) => ({ ...p, wingB: v }))}
                      className={INPUT_DARK}
                    />
                  </div>
                </div>
              </div>
            )}

            {up && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { lbl: 'U3 (30×30×10)', a: 30, b: 30, g: 10 },
                    { lbl: 'U4 (40×40×10)', a: 40, b: 40, g: 10 },
                    { lbl: 'U5 (50×50×10)', a: 50, b: 50, g: 10 },
                  ].map((u) => {
                    const active = up.wingA === u.a && up.wingB === u.b && up.lipG === u.g;
                    return (
                      <button
                        key={u.lbl}
                        type="button"
                        onClick={() =>
                          patchU((p) => ({ ...p, wingA: u.a, wingB: u.b, lipG: u.g }))
                        }
                        className={`rounded border px-1.5 py-1.5 text-[11px] font-medium ${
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
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className={LBL_DARK}>Cánh ôm A (mm)</label>
                    <NumericDraftInput
                      value={up.wingA}
                      min={15}
                      max={200}
                      onCommit={(v) => v !== null && patchU((p) => ({ ...p, wingA: v }))}
                      className={INPUT_DARK}
                    />
                  </div>
                  <div>
                    <label className={LBL_DARK}>Cánh lỗ B (mm)</label>
                    <NumericDraftInput
                      value={up.wingB}
                      min={15}
                      max={200}
                      onCommit={(v) => v !== null && patchU((p) => ({ ...p, wingB: v }))}
                      className={INPUT_DARK}
                    />
                  </div>
                  <div>
                    <label className={LBL_DARK}>Gờ bẻ G (mm)</label>
                    <NumericDraftInput
                      value={up.lipG}
                      min={4}
                      max={50}
                      onCommit={(v) => v !== null && patchU((p) => ({ ...p, lipG: v }))}
                      className={INPUT_DARK}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => patchU((p) => ({ ...p, closedCorners: false }))}
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      !up.closedCorners
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    Hở 4 góc ngoài
                  </button>
                  <button
                    type="button"
                    onClick={() => patchU((p) => ({ ...p, closedCorners: true }))}
                    className={`rounded border py-1.5 text-[11px] font-medium ${
                      up.closedCorners
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    Kín 4 góc ngoài
                  </button>
                </div>
              </div>
            )}

            {cp && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={LBL_DARK}>Đường kính trong Ø (mm)</label>
                    <NumericDraftInput
                      value={cp.dIn}
                      min={50}
                      max={5000}
                      onCommit={(v) => v !== null && patchCirc((p) => ({ ...p, dIn: v }))}
                      className={INPUT_DARK}
                    />
                  </div>
                  <div>
                    <label className={LBL_DARK}>Bản vành (mm)</label>
                    <NumericDraftInput
                      value={cp.rimWidth}
                      min={15}
                      max={300}
                      onCommit={(v) => v !== null && patchCirc((p) => ({ ...p, rimWidth: v }))}
                      className={INPUT_DARK}
                    />
                  </div>
                </div>
                <div>
                  <span className={LBL_DARK}>Chia mảnh khớp nối Lego</span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {([1, 2, 3, 4] as const).map((seg) => (
                      <button
                        key={seg}
                        type="button"
                        onClick={() => patchCirc((p) => ({ ...p, segments: seg }))}
                        className={`rounded border py-1.5 text-[11px] font-medium ${
                          cp.segments === seg
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        {seg === 1 ? 'Nguyên vành' : `${seg} mảnh`}
                      </button>
                    ))}
                  </div>
                </div>
                {cp.segments > 1 && (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className={LBL_DARK}>Rộng mộng (mm)</label>
                      <NumericDraftInput
                        value={cp.legoTabWidth}
                        allowEmpty
                        min={5}
                        max={80}
                        placeholder={formatCleanNumber(cp.rimWidth / 3, 1)}
                        onCommit={(v) => patchCirc((p) => ({ ...p, legoTabWidth: v }))}
                        className={INPUT_DARK}
                      />
                    </div>
                    <div>
                      <label className={LBL_DARK}>Sâu mộng (mm)</label>
                      <NumericDraftInput
                        value={cp.legoTabDepth}
                        allowEmpty
                        min={5}
                        max={80}
                        placeholder={formatCleanNumber(cp.rimWidth / 3, 1)}
                        onCommit={(v) => patchCirc((p) => ({ ...p, legoTabDepth: v }))}
                        className={INPUT_DARK}
                      />
                    </div>
                    <div>
                      <label className={LBL_DARK}>Khe laser (mm)</label>
                      <NumericDraftInput
                        value={cp.legoClearance}
                        min={0}
                        max={2}
                        onCommit={(v) =>
                          v !== null && patchCirc((p) => ({ ...p, legoClearance: v }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {tp && (
              <div className="space-y-2.5">
                {ttc && (
                  <div>
                    <span className={LBL_DARK}>Dáng nền Tai Treo</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          patchTai((p) => ({ ...(p as TaiTreoTuyChonParams), baseShape: 'v' }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-medium ${
                          ttc.baseShape === 'v'
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Dáng V (chữ L)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          patchTai((p) => ({ ...(p as TaiTreoTuyChonParams), baseShape: 'u' }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-medium ${
                          ttc.baseShape === 'u'
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Dáng U (chữ U)
                      </button>
                    </div>
                  </div>
                )}

                {(() => {
                  const isTaiU =
                    draft.flangeType === 'tai-treo-u' || (ttc && ttc.baseShape === 'u');
                  return (
                    <div className={`grid gap-2 ${isTaiU ? 'grid-cols-4' : 'grid-cols-3'}`}>
                      <div>
                        <label className={LBL_DARK}>Phần lỗ L1</label>
                        <NumericDraftInput
                          value={tp.L1}
                          min={10}
                          max={300}
                          onCommit={(v) => v !== null && patchTai((p) => ({ ...p, L1: v }))}
                          className={INPUT_DARK}
                        />
                      </div>
                      <div>
                        <label className={LBL_DARK}>{isTaiU ? 'Cổ giữa L2' : 'Cánh ôm L2'}</label>
                        <NumericDraftInput
                          value={tp.L2}
                          min={isTaiU ? 2 : 10}
                          max={300}
                          onCommit={(v) => v !== null && patchTai((p) => ({ ...p, L2: v }))}
                          className={INPUT_DARK}
                        />
                      </div>
                      {isTaiU && (
                        <div>
                          <label className={LBL_DARK}>Cánh ôm L3</label>
                          <NumericDraftInput
                            value={(tp as TaiTreoUParams | TaiTreoTuyChonParams).L3}
                            min={10}
                            max={300}
                            onCommit={(v) =>
                              v !== null &&
                              patchTai((p) => ({
                                ...(p as TaiTreoUParams | TaiTreoTuyChonParams),
                                L3: v,
                              }))
                            }
                            className={INPUT_DARK}
                          />
                        </div>
                      )}
                      <div>
                        <label className={LBL_DARK}>Rộng tai W</label>
                        <NumericDraftInput
                          value={tp.W}
                          min={12}
                          max={250}
                          onCommit={(v) => v !== null && patchTai((p) => ({ ...p, W: v }))}
                          className={INPUT_DARK}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          {/* === KHU VỰC 2: ĐỘT LỖ, CHIA LỖ, LỖ TÙY CHỌN & TIM LỖ === */}
          <div
            ref={holesRef}
            className={`space-y-3 rounded-xl border p-3.5 ${
              activeSection === 'holes'
                ? 'border-sky-500/70 bg-[#111720]'
                : 'border-slate-800 bg-[#0F1318]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-sky-400">
                2. Đột Lỗ, Chia lỗ, Lỗ tùy chọn &amp; Tim lỗ
              </span>
              <div className="grid grid-cols-2 gap-1">
                {(() => {
                  const enabled = rp
                    ? rp.holes.enabled
                    : cp
                      ? cp.holesEnabled
                      : Boolean(tp?.holesEnabled);
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (rp) patchRect((p) => ({ ...p, holes: { ...p.holes, enabled: true } }));
                          else if (cp) patchCirc((p) => ({ ...p, holesEnabled: true }));
                          else if (tp) patchTai((p) => ({ ...p, holesEnabled: true }));
                        }}
                        className={`rounded border px-2.5 py-1 text-[11px] font-semibold ${
                          enabled
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        Đột Lỗ
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (rp) patchRect((p) => ({ ...p, holes: { ...p.holes, enabled: false } }));
                          else if (cp) patchCirc((p) => ({ ...p, holesEnabled: false }));
                          else if (tp) patchTai((p) => ({ ...p, holesEnabled: false }));
                        }}
                        className={`rounded border px-2.5 py-1 text-[11px] font-semibold ${
                          !enabled
                            ? 'border-amber-400 bg-amber-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        Không Đột
                      </button>
                    </>
                  );
                })()}
              </div>
            </div>

            {((rp && rp.holes.enabled) || (cp && cp.holesEnabled) || (tp && tp.holesEnabled)) && (
              <>
                <HoleSpecEditor
                  theme="dark"
                  title={rp ? 'Kiểu lỗ đột thân (Tiêu chuẩn EUS / Oval / Tròn)' : 'Kiểu lỗ đột'}
                  value={rp ? rp.holes.bodyHole : cp ? cp.holeSpec : tp!.holeSpec}
                  eusStandardOval={{ width: eusOvalSpec.ovalWidth, length: eusOvalSpec.ovalLength }}
                  onChange={handleApplyBodyHoleSpec}
                />

                {rp && (
                  <>
                    {/* Kiểu chia lỗ */}
                    {!rp.holes.cornerHolesOnly && (
                      <div className="space-y-2">
                        <span className={LBL_DARK}>Kiểu chia lỗ</span>
                        <div className="grid grid-cols-3 gap-1.5">
                          {(
                            [
                              { id: 'standard', lbl: 'Tiêu chuẩn' },
                              { id: 'custom', lbl: 'Theo yêu cầu' },
                              { id: 'center-out', lbl: 'Từ tâm ra biên' },
                            ] as const
                          ).map((opt) => {
                            const active =
                              rp.holes.mode === opt.id ||
                              (opt.id === 'standard' && rp.holes.mode === 'center-one');
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  patchRect((p) => ({
                                    ...p,
                                    holes: {
                                      ...p.holes,
                                      enabled: true,
                                      cornerHolesOnly: false,
                                      mode: opt.id,
                                    },
                                  }))
                                }
                                className={`rounded border py-1.5 text-[11px] font-medium ${
                                  active
                                    ? 'border-sky-400 bg-sky-600 text-white'
                                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                                }`}
                              >
                                {opt.lbl}
                              </button>
                            );
                          })}
                        </div>

                        {(rp.holes.mode === 'custom' || rp.holes.mode === 'center-out') && (
                          <div className="space-y-1.5 rounded border border-amber-500/40 bg-amber-950/25 p-2.5">
                            <div className="grid grid-cols-3 gap-2">
                              <div>
                                <label className={LBL_DARK}>
                                  {rp.holes.mode === 'center-out' ? 'Bước P (mm)' : 'Bước lỗ (mm)'}
                                </label>
                                <NumericDraftInput
                                  value={rp.holes.customStep}
                                  allowEmpty
                                  min={20}
                                  max={600}
                                  placeholder="Trống"
                                  onCommit={(v) =>
                                    patchRect((p) => ({
                                      ...p,
                                      holes: { ...p.holes, customStep: v },
                                    }))
                                  }
                                  className={INPUT_DARK}
                                />
                              </div>
                              <div>
                                <label className={LBL_DARK}>Mép Min (mm)</label>
                                <NumericDraftInput
                                  value={rp.holes.edgeMin}
                                  allowEmpty
                                  min={0}
                                  max={300}
                                  placeholder="Trống"
                                  onCommit={(v) =>
                                    patchRect((p) => ({
                                      ...p,
                                      holes: { ...p.holes, edgeMin: v },
                                    }))
                                  }
                                  className={INPUT_DARK}
                                />
                              </div>
                              <div>
                                <label className={LBL_DARK}>Mép Max (mm)</label>
                                <NumericDraftInput
                                  value={rp.holes.edgeMax}
                                  allowEmpty
                                  min={0}
                                  max={500}
                                  placeholder="Trống"
                                  onCommit={(v) =>
                                    patchRect((p) => ({
                                      ...p,
                                      holes: { ...p.holes, edgeMax: v },
                                    }))
                                  }
                                  className={INPUT_DARK}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Lỗ tùy chọn */}
                    <div className="space-y-1.5 border-t border-slate-800/80 pt-2.5">
                      <span className={LBL_DARK}>Lỗ tùy chọn</span>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-500">
                          <input
                            type="checkbox"
                            checked={rp.holes.skipCornerHoles}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              patchRect((p) => ({
                                ...p,
                                holes: {
                                  ...p.holes,
                                  enabled: true,
                                  skipCornerHoles: checked,
                                  ...(checked ? { cornerHolesOnly: false } : {}),
                                },
                              }));
                            }}
                            className="accent-sky-400"
                          />
                          <span>Bỏ 4 lỗ góc</span>
                        </label>

                        <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-500">
                          <input
                            type="checkbox"
                            checked={rp.holes.independentCornerHoles}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              patchRect((p) => ({
                                ...p,
                                holes: {
                                  ...p.holes,
                                  enabled: true,
                                  independentCornerHoles: checked,
                                  ...(checked ? { cornerHolesOnly: false } : {}),
                                  cornerHole: checked
                                    ? { ...p.holes.cornerHole }
                                    : { ...p.holes.bodyHole },
                                },
                              }));
                            }}
                            className="accent-sky-400"
                          />
                          <span>Lỗ góc khác lỗ còn lại</span>
                        </label>

                        <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-500">
                          <input
                            type="checkbox"
                            checked={rp.holes.mode === 'center-one'}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              patchRect((p) => ({
                                ...p,
                                holes: {
                                  ...p.holes,
                                  enabled: true,
                                  ...(checked ? { cornerHolesOnly: false } : {}),
                                  mode: checked ? 'center-one' : 'standard',
                                },
                              }));
                            }}
                            className="accent-sky-400"
                          />
                          <span>Lỗ chính giữa (1 lỗ tâm mỗi cạnh)</span>
                        </label>

                        <label className="flex cursor-pointer items-center gap-2 rounded border border-slate-700 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-slate-500">
                          <input
                            type="checkbox"
                            checked={Boolean(rp.holes.cornerHolesOnly)}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              patchRect((p) => ({
                                ...p,
                                holes: {
                                  ...p.holes,
                                  enabled: true,
                                  cornerHolesOnly: checked,
                                  ...(checked
                                    ? {
                                        skipCornerHoles: false,
                                        independentCornerHoles: false,
                                        customEdgeHoles: undefined,
                                        cornerHole: { ...p.holes.bodyHole },
                                        mode: p.holes.mode === 'center-one' ? 'standard' : p.holes.mode,
                                      }
                                    : {}),
                                },
                              }));
                            }}
                            className="accent-sky-400"
                          />
                          <span>Chỉ có lỗ góc (4 lỗ góc cạnh phủ)</span>
                        </label>
                      </div>

                      {rp.holes.independentCornerHoles && !rp.holes.cornerHolesOnly && (
                        <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                          <HoleSpecEditor
                            theme="dark"
                            compact
                            title="4 Lỗ góc"
                            value={rp.holes.cornerHole}
                            eusStandardOval={{
                              width: eusOvalSpec.ovalWidth,
                              length: eusOvalSpec.ovalLength,
                            }}
                            disabled={rp.holes.skipCornerHoles}
                            onChange={(spec) =>
                              patchRect((p) => ({
                                ...p,
                                holes: { ...p.holes, cornerHole: spec },
                              }))
                            }
                          />
                          <HoleSpecEditor
                            theme="dark"
                            compact
                            title="Lỗ thân còn lại"
                            value={rp.holes.bodyHole}
                            eusStandardOval={{
                              width: eusOvalSpec.ovalWidth,
                              length: eusOvalSpec.ovalLength,
                            }}
                            quickSmallRoundSizes={[4, 5, 6]}
                            onChange={(spec) =>
                              patchRect((p) => ({
                                ...p,
                                holes: { ...p.holes, bodyHole: spec },
                              }))
                            }
                          />
                        </div>
                      )}
                    </div>

                    {/* Vị trí tim lỗ */}
                    <div className="space-y-2 border-t border-slate-800/80 pt-2.5">
                      <span className={LBL_DARK}>
                        Vị trí tim lỗ (mặc định {formatCleanNumber(defaultHoleEdgeMm)} mm từ mép ngoài)
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => patchRect((p) => ({ ...p, holeEdgeOffset: null }))}
                          className={`rounded border py-1.5 text-[11px] font-medium ${
                            rp.holeEdgeOffset === null
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          Mặc định ({formatCleanNumber(defaultHoleEdgeMm)} mm)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            patchRect((p) => ({
                              ...p,
                              holeEdgeOffset: p.holeEdgeOffset ?? defaultHoleEdgeMm,
                            }))
                          }
                          className={`rounded border py-1.5 text-[11px] font-medium ${
                            rp.holeEdgeOffset !== null
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          Lỗ cách mép tùy chỉnh
                        </button>
                      </div>
                      {rp.holeEdgeOffset !== null && (
                        <div className="flex items-center gap-2">
                          <div className="relative flex-1">
                            <NumericDraftInput
                              value={rp.holeEdgeOffset}
                              min={5}
                              max={Math.max(10, rp.wingB - 4)}
                              onCommit={(v) =>
                                v !== null && patchRect((p) => ({ ...p, holeEdgeOffset: v }))
                              }
                              className={`${INPUT_DARK} pr-8`}
                            />
                            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400">
                              mm
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => patchRect((p) => ({ ...p, holeEdgeOffset: null }))}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Mặc định
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Nút mở Sửa lỗ từng cạnh / Tự do */}
                    {onOpenEdgeHoleEditor && (
                      <div className="border-t border-slate-800/80 pt-2.5">
                        <button
                          type="button"
                          onClick={handleOpenEdgeEditor}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11.5px] font-semibold transition-colors ${
                            hasActiveCustomEdgeHoles(rp.holes)
                              ? 'border-sky-400 bg-sky-950/70 text-sky-200 hover:bg-sky-900/70'
                              : 'border-sky-500/45 bg-slate-900 text-sky-300 hover:bg-slate-800'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <SlidersHorizontal className="h-3.5 w-3.5" />
                            <span>Sửa lỗ từng cạnh / Tự do...</span>
                          </span>
                          {hasActiveCustomEdgeHoles(rp.holes) && (
                            <span className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                              Đang sửa riêng
                            </span>
                          )}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {cp && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className={LBL_DARK}>Số lượng lỗ (trống = Tự động)</label>
                      <NumericDraftInput
                        value={cp.holeCount}
                        allowEmpty
                        min={4}
                        max={120}
                        integer
                        placeholder="Tự động"
                        onCommit={(v) => patchCirc((p) => ({ ...p, holeCount: v }))}
                        className={INPUT_DARK}
                      />
                    </div>
                    <div>
                      <label className={LBL_DARK}>ĐK vòng lỗ BCD (mm)</label>
                      <NumericDraftInput
                        value={cp.bcd}
                        allowEmpty
                        min={cp.dIn + 6}
                        placeholder={`Giữa (${formatCleanNumber(cp.dIn + cp.rimWidth)})`}
                        onCommit={(v) => patchCirc((p) => ({ ...p, bcd: v }))}
                        className={INPUT_DARK}
                      />
                    </div>
                  </div>
                )}

                {tp && (
                  <div className="space-y-2.5">
                    <div>
                      <label className={LBL_DARK}>
                        Cách đỉnh lỗ treo kc_dinh (mặc định {formatCleanNumber(tp.L1 / 2)} mm)
                      </label>
                      <div className="flex items-center gap-2">
                        <NumericDraftInput
                          value={tp.kcDinh}
                          allowEmpty
                          min={5}
                          max={Math.max(10, tp.L1 - 4)}
                          placeholder={formatCleanNumber(tp.L1 / 2)}
                          onCommit={(v) => patchTai((p) => ({ ...p, kcDinh: v }))}
                          className={INPUT_DARK}
                        />
                        {tp.kcDinh !== null && (
                          <button
                            type="button"
                            onClick={() => patchTai((p) => ({ ...p, kcDinh: null }))}
                            className="shrink-0 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-sky-300"
                          >
                            Mặc định
                          </button>
                        )}
                      </div>
                    </div>

                    {ttc && (
                      <div className="space-y-2 rounded-lg border border-emerald-500/35 bg-emerald-950/20 p-2.5">
                        <div className="text-[11px] font-semibold text-emerald-300">
                          Lỗ đinh tán cánh ôm thân ống
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className={LBL_DARK}>Đường kính lỗ tròn (mm)</label>
                            <div className="mb-1 flex gap-1">
                              {[5, 6, 7].map((d) => (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() =>
                                    patchTai((p) => ({
                                      ...(p as TaiTreoTuyChonParams),
                                      tailRivets: {
                                        ...(p as TaiTreoTuyChonParams).tailRivets,
                                        diameter: d,
                                      },
                                    }))
                                  }
                                  className={`flex-1 rounded border py-1 text-[10.5px] font-medium ${
                                    Math.abs(ttc.tailRivets.diameter - d) < 1e-4
                                      ? 'border-emerald-400 bg-emerald-600 text-white'
                                      : 'border-slate-700 bg-slate-900 text-slate-300'
                                  }`}
                                >
                                  D{d}
                                </button>
                              ))}
                            </div>
                            <NumericDraftInput
                              value={ttc.tailRivets.diameter}
                              min={2}
                              max={20}
                              onCommit={(v) =>
                                v !== null &&
                                patchTai((p) => ({
                                  ...(p as TaiTreoTuyChonParams),
                                  tailRivets: {
                                    ...(p as TaiTreoTuyChonParams).tailRivets,
                                    diameter: v,
                                  },
                                }))
                              }
                              className={INPUT_DARK}
                            />
                          </div>
                          <div>
                            <label className={LBL_DARK}>Số lượng lỗ (&gt;= 2)</label>
                            <div className="mb-1 flex gap-1">
                              {[2, 3, 4].map((c) => (
                                <button
                                  key={c}
                                  type="button"
                                  onClick={() =>
                                    patchTai((p) => ({
                                      ...(p as TaiTreoTuyChonParams),
                                      tailRivets: {
                                        ...(p as TaiTreoTuyChonParams).tailRivets,
                                        count: c,
                                      },
                                    }))
                                  }
                                  className={`flex-1 rounded border py-1 text-[10.5px] font-medium ${
                                    ttc.tailRivets.count === c
                                      ? 'border-sky-400 bg-sky-600 text-white'
                                      : 'border-slate-700 bg-slate-900 text-slate-300'
                                  }`}
                                >
                                  {c}
                                </button>
                              ))}
                            </div>
                            <NumericDraftInput
                              value={ttc.tailRivets.count}
                              min={2}
                              max={12}
                              integer
                              onCommit={(v) =>
                                v !== null &&
                                patchTai((p) => ({
                                  ...(p as TaiTreoTuyChonParams),
                                  tailRivets: {
                                    ...(p as TaiTreoTuyChonParams).tailRivets,
                                    count: Math.max(2, v),
                                  },
                                }))
                              }
                              className={INPUT_DARK}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className={LBL_DARK}>Mốc đo dọc cánh ôm</label>
                            <div className="grid grid-cols-2 gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  patchTai((p) => ({
                                    ...(p as TaiTreoTuyChonParams),
                                    tailRivets: {
                                      ...(p as TaiTreoTuyChonParams).tailRivets,
                                      lengthAnchor: 'from-end',
                                    },
                                  }))
                                }
                                className={`rounded border py-1 text-[10px] font-medium ${
                                  ttc.tailRivets.lengthAnchor === 'from-end'
                                    ? 'border-sky-400 bg-sky-600 text-white'
                                    : 'border-slate-700 bg-slate-900 text-slate-300'
                                }`}
                              >
                                Từ đầu cánh
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  patchTai((p) => ({
                                    ...(p as TaiTreoTuyChonParams),
                                    tailRivets: {
                                      ...(p as TaiTreoTuyChonParams).tailRivets,
                                      lengthAnchor: 'from-bend',
                                    },
                                  }))
                                }
                                className={`rounded border py-1 text-[10px] font-medium ${
                                  ttc.tailRivets.lengthAnchor === 'from-bend'
                                    ? 'border-sky-400 bg-sky-600 text-white'
                                    : 'border-slate-700 bg-slate-900 text-slate-300'
                                }`}
                              >
                                Từ đường chấn
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className={LBL_DARK}>Khoảng cách mốc (mm)</label>
                            <NumericDraftInput
                              value={ttc.tailRivets.lengthOffset}
                              min={2}
                              max={300}
                              onCommit={(v) =>
                                v !== null &&
                                patchTai((p) => ({
                                  ...(p as TaiTreoTuyChonParams),
                                  tailRivets: {
                                    ...(p as TaiTreoTuyChonParams).tailRivets,
                                    lengthOffset: v,
                                  },
                                }))
                              }
                              className={INPUT_DARK}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className={LBL_DARK}>
                              {ttc.tailRivets.symmetricWidth ? 'Cách 2 mép W (mm)' : 'Cách mép trái W'}
                            </label>
                            <NumericDraftInput
                              value={ttc.tailRivets.edgeLeft}
                              min={1}
                              max={150}
                              onCommit={(v) =>
                                v !== null &&
                                patchTai((p) => {
                                  const prev = p as TaiTreoTuyChonParams;
                                  return {
                                    ...prev,
                                    tailRivets: {
                                      ...prev.tailRivets,
                                      edgeLeft: v,
                                      edgeRight: prev.tailRivets.symmetricWidth
                                        ? v
                                        : prev.tailRivets.edgeRight,
                                    },
                                  };
                                })
                              }
                              className={INPUT_DARK}
                            />
                          </div>
                          <div className="flex flex-col justify-end">
                            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200">
                              <input
                                type="checkbox"
                                checked={ttc.tailRivets.symmetricWidth}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  patchTai((p) => {
                                    const prev = p as TaiTreoTuyChonParams;
                                    return {
                                      ...prev,
                                      tailRivets: {
                                        ...prev.tailRivets,
                                        symmetricWidth: checked,
                                        edgeRight: checked
                                          ? prev.tailRivets.edgeLeft
                                          : prev.tailRivets.edgeRight,
                                      },
                                    };
                                  });
                                }}
                                className="accent-sky-400"
                              />
                              <span>Đối xứng 2 mép W</span>
                            </label>
                          </div>
                        </div>
                        {!ttc.tailRivets.symmetricWidth && (
                          <div>
                            <label className={LBL_DARK}>Cách mép phải W (mm)</label>
                            <NumericDraftInput
                              value={ttc.tailRivets.edgeRight}
                              min={1}
                              max={150}
                              onCommit={(v) =>
                                v !== null &&
                                patchTai((p) => ({
                                  ...(p as TaiTreoTuyChonParams),
                                  tailRivets: {
                                    ...(p as TaiTreoTuyChonParams).tailRivets,
                                    edgeRight: v,
                                  },
                                }))
                              }
                              className={INPUT_DARK}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* === KHU VỰC 3: GIA CÔNG & CHIA ĐOẠN === */}
          <div
            ref={fabRef}
            className={`space-y-3 rounded-xl border p-3.5 ${
              activeSection === 'fabrication'
                ? 'border-sky-500/70 bg-[#111720]'
                : 'border-slate-800 bg-[#0F1318]'
            }`}
          >
            <div className="text-xs font-semibold uppercase tracking-wide text-sky-400">
              3. Gia Công &amp; Chia đoạn
            </div>

            {rp && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <span className={LBL_DARK}>Liên kết đuôi bích</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          patchRect((p) => ({ ...p, rivet: { ...p.rivet, mode: 'weld' } }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-semibold ${
                          rp.rivet.mode === 'weld'
                            ? 'border-emerald-400 bg-emerald-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Hàn
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          patchRect((p) => ({ ...p, rivet: { ...p.rivet, mode: 'rivet' } }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-semibold ${
                          rp.rivet.mode === 'rivet'
                            ? 'border-emerald-400 bg-emerald-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        Tán đinh (Ø{formatCleanNumber(rp.rivet.diameter)})
                      </button>
                    </div>
                  </div>

                  {rp.rivet.mode === 'rivet' && (
                    <div>
                      <label className={LBL_DARK}>Đường kính lỗ đinh tán (mm)</label>
                      <NumericDraftInput
                        value={rp.rivet.diameter}
                        min={2}
                        max={16}
                        onCommit={(v) =>
                          v !== null &&
                          patchRect((p) => ({ ...p, rivet: { ...p.rivet, diameter: v } }))
                        }
                        className={INPUT_DARK}
                      />
                    </div>
                  )}
                </div>

                {/* Cạnh phủ */}
                <div>
                  <span className={LBL_DARK}>Cạnh phủ</span>
                  <div className="grid grid-cols-3 gap-1.5">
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
                          patchRect((p) => ({ ...p, outerBarMode: ob.id, swapOuterBars: false }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-medium ${
                          activeOuterBarMode === ob.id
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {ob.lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Chia mảnh chiều L */}
                <div className="space-y-2">
                  <span className={LBL_DARK}>Chia mảnh chiều L</span>
                  <div className="grid grid-cols-4 gap-1.5">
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
                          patchRect((p) => ({
                            ...p,
                            moduleSplit: {
                              ...splitCfg,
                              count: m.c,
                              customLengths: [],
                            },
                          }))
                        }
                        className={`rounded border py-1.5 text-[11px] font-medium ${
                          splitCfg.count === m.c
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {m.lbl}
                      </button>
                    ))}
                  </div>

                  {splitCfg.count >= 2 && splitPlanL && (
                    <div className="space-y-2 rounded border border-slate-700/80 bg-[#0F141B] p-2.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            patchRect((p) => ({
                              ...p,
                              moduleSplit: { ...splitCfg, customLengths: [] },
                            }))
                          }
                          className={`rounded border py-1 text-[11px] font-medium ${
                            !isCustomL
                              ? 'border-sky-400 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-300'
                          }`}
                        >
                          Chia đều
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isCustomL) return;
                            patchRect((p) => ({
                              ...p,
                              moduleSplit: {
                                ...splitCfg,
                                customLengths: splitPlanL.nominalDuctLengths.slice(0, -1),
                              },
                            }));
                          }}
                          className={`rounded border py-1 text-[11px] font-medium ${
                            isCustomL
                              ? 'border-amber-400 bg-amber-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-300'
                          }`}
                        >
                          Chia không đều
                        </button>
                      </div>

                      {isCustomL && (
                        <div className="grid grid-cols-3 gap-2">
                          {splitPlanL.nominalDuctLengths.map((nomLen, segIdx) => {
                            const isLast = segIdx === splitPlanL.count - 1;
                            return (
                              <div key={segIdx}>
                                <span className="mb-0.5 block text-[10px] text-slate-400">
                                  Đoạn {segIdx + 1} {isLast ? '(tự cân)' : ''}
                                </span>
                                {isLast ? (
                                  <div className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-medium tabular-nums text-sky-300">
                                    {formatCleanNumber(nomLen, 1)}
                                  </div>
                                ) : (
                                  <NumericDraftInput
                                    value={nomLen}
                                    min={40}
                                    max={Math.max(40, rp.L - 40)}
                                    onCommit={(v) => {
                                      if (v === null) return;
                                      const nextNoms = [...splitPlanL.nominalDuctLengths];
                                      nextNoms[segIdx] = v;
                                      patchRect((p) => ({
                                        ...p,
                                        moduleSplit: {
                                          ...splitCfg,
                                          customLengths: nextNoms.slice(0, -1),
                                        },
                                      }));
                                    }}
                                    className={INPUT_DARK}
                                  />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Chia mảnh chiều W (chỉ Bích V tùy chọn) */}
                {draft.flangeType === 'bich-v-tuy-chon' && (
                  <div className="space-y-2">
                    <span className={LBL_DARK}>Chia mảnh chiều W (Bích V tùy chọn)</span>
                    <div className="grid grid-cols-4 gap-1.5">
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
                            patchRect((p) => ({
                              ...p,
                              moduleSplit: {
                                ...splitCfg,
                                countW: m.c,
                                customLengthsW: [],
                              },
                            }))
                          }
                          className={`rounded border py-1.5 text-[11px] font-medium ${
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
                      <div className="space-y-2 rounded border border-slate-700/80 bg-[#0F141B] p-2.5">
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              patchRect((p) => ({
                                ...p,
                                moduleSplit: { ...splitCfg, customLengthsW: [] },
                              }))
                            }
                            className={`rounded border py-1 text-[11px] font-medium ${
                              !isCustomW
                                ? 'border-cyan-400 bg-cyan-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-300'
                            }`}
                          >
                            Chia đều
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (isCustomW) return;
                              patchRect((p) => ({
                                ...p,
                                moduleSplit: {
                                  ...splitCfg,
                                  customLengthsW: splitPlanW.nominalDuctLengths.slice(0, -1),
                                },
                              }));
                            }}
                            className={`rounded border py-1 text-[11px] font-medium ${
                              isCustomW
                                ? 'border-amber-400 bg-amber-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-300'
                            }`}
                          >
                            Chia không đều
                          </button>
                        </div>

                        {isCustomW && (
                          <div className="grid grid-cols-3 gap-2">
                            {splitPlanW.nominalDuctLengths.map((nomLen, segIdx) => {
                              const isLast = segIdx === splitPlanW.count - 1;
                              return (
                                <div key={segIdx}>
                                  <span className="mb-0.5 block text-[10px] text-slate-400">
                                    W-Đ{segIdx + 1} {isLast ? '(tự cân)' : ''}
                                  </span>
                                  {isLast ? (
                                    <div className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-medium tabular-nums text-cyan-300">
                                      {formatCleanNumber(nomLen, 1)}
                                    </div>
                                  ) : (
                                    <NumericDraftInput
                                      value={nomLen}
                                      min={40}
                                      max={Math.max(40, rp.W - 40)}
                                      onCommit={(v) => {
                                        if (v === null) return;
                                        const nextNoms = [...splitPlanW.nominalDuctLengths];
                                        nextNoms[segIdx] = v;
                                        patchRect((p) => ({
                                          ...p,
                                          moduleSplit: {
                                            ...splitCfg,
                                            customLengthsW: nextNoms.slice(0, -1),
                                          },
                                        }));
                                      }}
                                      className={INPUT_DARK}
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Khấu Chấn */}
                <label className="flex cursor-pointer items-center justify-between rounded border border-slate-700 bg-slate-900/70 px-3 py-2 text-[11px] font-medium text-slate-200">
                  <span>Khấu Chấn (1×2 mm tại đường chấn)</span>
                  <input
                    type="checkbox"
                    checked={(rp.bendNotch ?? DEFAULT_BEND_NOTCH).enabled}
                    onChange={(e) =>
                      patchRect((p) => ({
                        ...p,
                        bendNotch: {
                          ...(p.bendNotch ?? DEFAULT_BEND_NOTCH),
                          enabled: e.target.checked,
                        },
                      }))
                    }
                    className="accent-amber-400"
                  />
                </label>
              </>
            )}

            {cp && (
              <div className="rounded border border-slate-700/80 bg-slate-900/70 px-3 py-2 text-[11px] text-slate-300">
                Gia công Vành V tròn: <strong>{cp.segments === 1 ? 'Cắt nguyên vành' : `Chia ${cp.segments} mảnh khớp nối Lego`}</strong> (chỉnh số mảnh &amp; mộng Lego ở mục 1 phía trên).
              </div>
            )}

            {tp && (
              <div className="rounded border border-slate-700/80 bg-slate-900/70 px-3 py-2 text-[11px] text-slate-300">
                Gia công Tai Treo: <strong>{draft.flangeType === 'tai-treo-u' || (ttc && ttc.baseShape === 'u') ? 'Chấn 2 đường 90° dạng U' : 'Chấn 1 đường 90° dạng V'}</strong>.
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-800 bg-[#0F1318] px-4 py-3 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-700 bg-slate-800 px-3.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-1.5 font-semibold text-white shadow hover:bg-sky-500"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Áp dụng thay đổi</span>
          </button>
        </div>
      </div>
    </div>
  );
};
