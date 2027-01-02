import React, { useEffect } from 'react';
import {
  Archive,
  ArrowLeftRight,
  ArrowRightToLine,
  BookmarkPlus,
  Box,
  Check,
  Circle,
  Download,
  Eye,
  EyeOff,
  FileText,
  GitBranchPlus,
  Maximize2,
  Pencil,
  RotateCcw,
  RotateCw,
  Scissors,
  Settings,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { getEusStandardOvalSpec } from '../globalSettings';
import { DEFAULT_OVAL_HOLE, DEFAULT_ROUND_HOLE, formatCleanNumber } from '../holeDistribution';
import { RECT_EDGE_LABELS } from '../rectFlangeBase';
import {
  isAccessoryId,
  isRectFlangeId,
  isStandaloneBarId,
  STANDARD_V_PRESETS,
  THICKNESS_PRESETS,
} from '../thicknessGeometry';
import type {
  AnyFlangeParams,
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  GlobalSettings,
  HoleSpec,
  MultiViewCount,
  NestingRotationMode,
  NestingSheetConfig,
  OuterBarMode,
  Phase1FlangeId,
  RectEdgeKey,
  RibbonPopoverId,
  SmartContextMenuState,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
  ViewportTab,
} from '../types';

interface SmartContextMenuProps {
  menu: SmartContextMenuState | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  activeItem: BatchFlangeItem;
  viewportTab: ViewportTab;
  globalSettings: GlobalSettings;
  multiViewCount?: MultiViewCount;
  onChangeMultiView?: (count: MultiViewCount) => void;
  nestingConfig?: NestingSheetConfig;
  onChangeNestingConfig?: (next: NestingSheetConfig) => void;
  onPreviewNestingSheetDxf?: () => void;
  onPreviewNestingZip?: () => void;
  onPreviewNestingPdf?: () => void;
  onUpdateParams: (next: AnyFlangeParams) => void;
  onSwitchType: (type: Phase1FlangeId) => void;
  onFit: () => void;
  onSwitchViewport: (tab: 'cad' | 'cnc2d' | '3d') => void;
  onOpenPopover: (popover: RibbonPopoverId) => void;
  onOpenEdgeHoleEditor?: (edge?: RectEdgeKey) => void;
  onExtractBarFromEdge?: (edge: RectEdgeKey, segIndex?: number) => void;
  onOpenPdfPreview: () => void;
  onExportSingleDxf: () => void;
  canSaveTemplate?: boolean;
  onSaveAsTemplate?: () => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

/**
 * Menu chuột phải thông minh phân biệt đối tượng click ('hole' | 'body' | 'canvas' | 'nesting'),
 * gọn gàng kèm các hàng nút pill chọn 1 chạm.
 */
export const SmartContextMenu: React.FC<SmartContextMenuProps> = ({
  menu,
  containerRef,
  activeItem,
  viewportTab,
  globalSettings,
  multiViewCount = 1,
  onChangeMultiView,
  nestingConfig,
  onChangeNestingConfig,
  onPreviewNestingSheetDxf,
  onPreviewNestingZip,
  onPreviewNestingPdf,
  onUpdateParams,
  onSwitchType,
  onFit,
  onSwitchViewport,
  onOpenPopover,
  onOpenEdgeHoleEditor,
  onExtractBarFromEdge,
  onOpenPdfPreview,
  onExportSingleDxf,
  canSaveTemplate = false,
  onSaveAsTemplate,
  onOpenSettings,
  onClose,
}) => {
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = () => onClose();
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [menu, onClose]);

  if (!menu || !containerRef.current) return null;

  const rect = containerRef.current.getBoundingClientRect();
  const menuW = 316;
  const approxH = 380;
  let left = menu.x - rect.left;
  let top = menu.y - rect.top;
  if (left + menuW > rect.width - 8) left = Math.max(8, rect.width - menuW - 8);
  if (top + approxH > rect.height - 8) top = Math.max(8, rect.height - approxH - 8);

  const fType = activeItem.flangeType;
  const isRect = isRectFlangeId(fType);
  const isBar = isStandaloneBarId(fType);
  const isCircular = fType === 'vanh-v-tron';
  const isU = fType === 'bich-u-vuong';
  const isAccessory = isAccessoryId(fType);

  const rectP = isRect ? (activeItem.params as BichVParams) : null;
  const barP = isBar ? (activeItem.params as ThanhVUParams) : null;
  const holeHost = rectP ?? barP;
  const circP = isCircular ? (activeItem.params as VanhVTronParams) : null;
  const taiP = isAccessory
    ? (activeItem.params as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams)
    : null;

  const eusOval = getEusStandardOvalSpec(globalSettings);
  const quickRounds = [10, 12];

  const holesEnabled = holeHost
    ? holeHost.holes.enabled
    : circP
      ? circP.holesEnabled !== false
      : taiP
        ? taiP.holesEnabled !== false
        : true;
  const curHoleSpec = holeHost
    ? holeHost.holes.bodyHole
    : circP
      ? circP.holeSpec
      : (taiP?.holeSpec ?? DEFAULT_OVAL_HOLE);

  const applyHoleSpec = (spec: HoleSpec) => {
    if (holeHost) {
      onUpdateParams({
        ...holeHost,
        holes: {
          ...holeHost.holes,
          enabled: true,
          bodyHole: { ...holeHost.holes.bodyHole, ...spec },
          cornerHole: holeHost.holes.independentCornerHoles
            ? holeHost.holes.cornerHole
            : { ...holeHost.holes.bodyHole, ...spec },
        },
      });
    } else if (circP) {
      onUpdateParams({ ...circP, holesEnabled: true, holeSpec: { ...circP.holeSpec, ...spec } });
    } else if (taiP) {
      onUpdateParams({ ...taiP, holesEnabled: true, holeSpec: { ...taiP.holeSpec, ...spec } });
    }
    onClose();
  };

  const toggleAllHoles = () => {
    if (holeHost) {
      onUpdateParams({
        ...holeHost,
        holes: { ...holeHost.holes, enabled: !holeHost.holes.enabled },
      });
    } else if (circP) {
      onUpdateParams({ ...circP, holesEnabled: !holesEnabled });
    } else if (taiP) {
      onUpdateParams({ ...taiP, holesEnabled: !holesEnabled });
    }
    onClose();
  };

  const renderExtractBarButton = () => {
    if (!rectP || !menu.edge || !onExtractBarFromEdge) return null;
    const targetEdge = menu.edge;
    const labelText = isU ? 'Xuất thanh U cạnh này' : 'Xuất thanh V cạnh này';
    const edgeBadge = `Cạnh ${RECT_EDGE_LABELS[targetEdge]}${
      menu.segIndex !== undefined ? ` · Đ${menu.segIndex + 1}` : ''
    }`;
    return (
      <button
        type="button"
        onClick={() => {
          onExtractBarFromEdge(targetEdge, menu.segIndex);
          onClose();
        }}
        className="flex w-full items-center justify-between gap-2 rounded-md border border-emerald-500/45 bg-emerald-950/55 px-2.5 py-1.5 text-left font-semibold text-emerald-200 hover:bg-emerald-900/70"
      >
        <span className="inline-flex items-center gap-1.5">
          <GitBranchPlus className="h-3.5 w-3.5 text-emerald-400" />
          <span>{labelText}</span>
        </span>
        <span className="shrink-0 text-[10px] font-medium text-emerald-300/90">
          {edgeBadge}
        </span>
      </button>
    );
  };

  const targetTitle =
    menu.target === 'hole'
      ? 'Lỗ đột & Tim lỗ'
      : menu.target === 'body'
        ? isBar
          ? barP?.barShape === 'u'
            ? 'Thanh U rời & Quy cách'
            : 'Thanh V rời & Quy cách'
          : 'Khung & Quy cách'
        : menu.target === 'nesting'
          ? 'Trải tấm & Khổ tôn'
          : 'Không gian bản vẽ';

  return (
    <div
      style={{ left, top, width: menuW }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className="absolute z-50 overflow-hidden rounded-xl border border-slate-600 bg-slate-900/96 text-xs text-slate-100 shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/75 px-3 py-1.5">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-sky-400">
          {targetTitle}
        </span>
        <span className="text-[10px] text-slate-500">ESC để đóng</span>
      </div>

      <div className="space-y-1.5 p-2">
        {/* === CHẾ ĐỘ 1: CHUỘT PHẢI VÀO LỖ ĐỘT / TIM LỖ === */}
        {menu.target === 'hole' && (
          <>
            <button
              type="button"
              onClick={toggleAllHoles}
              className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left font-medium text-amber-300 hover:bg-slate-800"
            >
              <span className="inline-flex items-center gap-1.5">
                <Circle className="h-3.5 w-3.5" />
                {holesEnabled ? 'Tắt toàn bộ lỗ đột' : 'Bật lại toàn bộ lỗ đột'}
              </span>
              <span className="text-[10px] font-semibold text-slate-400">
                {holesEnabled ? 'Đang bật' : 'Đang tắt'}
              </span>
            </button>

            <div className="px-1">
              <div className="mb-1 text-[10px] font-semibold text-slate-400">Chọn nhanh cỡ lỗ</div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() =>
                    applyHoleSpec({
                      ...DEFAULT_OVAL_HOLE,
                      ovalWidth: eusOval.ovalWidth,
                      ovalLength: eusOval.ovalLength,
                    })
                  }
                  className={`rounded border px-1.5 py-1 text-[10.5px] font-medium ${
                    holesEnabled &&
                    curHoleSpec.shape === 'oval' &&
                    Math.abs(curHoleSpec.ovalWidth - eusOval.ovalWidth) < 1e-4 &&
                    Math.abs(curHoleSpec.ovalLength - eusOval.ovalLength) < 1e-4
                      ? 'border-sky-400 bg-sky-600 text-white'
                      : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  EUS {formatCleanNumber(eusOval.ovalWidth)}×{formatCleanNumber(eusOval.ovalLength)}
                </button>
                {quickRounds.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => applyHoleSpec({ ...DEFAULT_ROUND_HOLE, diameter: d })}
                    className={`rounded border px-1 py-1 text-[10.5px] font-medium ${
                      holesEnabled &&
                      curHoleSpec.shape === 'round' &&
                      Math.abs(curHoleSpec.diameter - d) < 1e-4
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    Tròn Ø{d}
                  </button>
                ))}
              </div>
            </div>

            {holeHost && (
              <>
                <div className="px-1">
                  <div className="mb-1 text-[10px] font-semibold text-slate-400">Chế độ chia lỗ</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(
                      [
                        { id: 'standard', lbl: 'Tiêu chuẩn' },
                        { id: 'custom', lbl: 'Theo yêu cầu' },
                        { id: 'center-out', lbl: 'Từ tâm ra biên' },
                        { id: 'center-one', lbl: '1 lỗ giữa' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onUpdateParams({
                            ...holeHost,
                            holes: { ...holeHost.holes, enabled: true, mode: m.id },
                          });
                          if (m.id === 'custom' || m.id === 'center-out') {
                            onOpenPopover('customHole');
                          }
                          onClose();
                        }}
                        className={`rounded border px-1.5 py-1 text-[10.5px] font-medium ${
                          holesEnabled && holeHost.holes.mode === m.id
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                        }`}
                      >
                        {m.lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onUpdateParams({
                      ...holeHost,
                      holes: { ...holeHost.holes, skipCornerHoles: !holeHost.holes.skipCornerHoles },
                    });
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <span>
                    {holeHost.holes.skipCornerHoles
                      ? isBar
                        ? 'Bật lại 2 lỗ góc'
                        : 'Bật lại 4 lỗ góc'
                      : isBar
                        ? 'Bỏ 2 lỗ góc'
                        : 'Bỏ 4 lỗ góc'}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {holeHost.holes.skipCornerHoles ? 'Đang bỏ' : 'Có lỗ góc'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const nextIndep = !holeHost.holes.independentCornerHoles;
                    onUpdateParams({
                      ...holeHost,
                      holes: {
                        ...holeHost.holes,
                        independentCornerHoles: nextIndep,
                        cornerHole: nextIndep ? holeHost.holes.cornerHole : { ...holeHost.holes.bodyHole },
                      },
                    });
                    if (nextIndep) {
                      onOpenPopover('specialHoles');
                    }
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <span>Lỗ góc khác lỗ còn lại</span>
                  <span className="text-[10px] text-sky-300">
                    {holeHost.holes.independentCornerHoles ? 'Đang bật' : 'Đồng bộ'}
                  </span>
                </button>

                {onOpenEdgeHoleEditor && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenEdgeHoleEditor(isBar ? 'top' : menu.edge);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between rounded-md border border-sky-500/40 bg-sky-950/50 px-2.5 py-1.5 text-left font-semibold text-sky-200 hover:bg-sky-900/60"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                      {isBar
                        ? 'Sửa lỗ tự do trên thanh...'
                        : menu.edge
                          ? `Sửa lỗ cạnh ${RECT_EDGE_LABELS[menu.edge]} / Tự do...`
                          : 'Sửa lỗ từng cạnh / Tự do...'}
                    </span>
                  </button>
                )}

                {renderExtractBarButton()}
              </>
            )}

            <button
              type="button"
              onClick={() => {
                onOpenPopover(holeHost ? 'specialHoles' : 'holes');
                onClose();
              }}
              className="flex w-full items-center justify-between rounded-md border-t border-slate-800 px-2.5 py-1.5 text-left font-semibold text-sky-300 hover:bg-slate-800"
            >
              <span className="inline-flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                {holeHost ? 'Mở Loại lỗ đột & Lỗ tùy chọn...' : 'Mở Loại lỗ đột...'}
              </span>
            </button>
          </>
        )}

        {/* === CHẾ ĐỘ 2: CHUỘT PHẢI VÀO KHUNG / THANH BÍCH / THANH V-U / VÀNH TRÒN / TAI TREO === */}
        {menu.target === 'body' && (
          <>
            {rectP && fType !== 'bich-v8' && (
              <div className="px-1">
                <div className="mb-1 text-[10px] font-semibold text-slate-400">Quy cách cánh</div>
                <div className="grid grid-cols-3 gap-1">
                  {STANDARD_V_PRESETS.map((wp) => {
                    const active = rectP.wingA === wp.wingA && rectP.wingB === wp.wingB;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => {
                          onUpdateParams({ ...rectP, wingA: wp.wingA, wingB: wp.wingB });
                          onClose();
                        }}
                        className={`rounded border px-2 py-1 text-[11px] font-medium ${
                          active
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                        }`}
                      >
                        {isU ? `U${wp.wingA}` : wp.id.slice(0, 2)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {barP && (
              <div className="px-1">
                <div className="mb-1 text-[10px] font-semibold text-slate-400">Dáng thanh rời</div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { id: 'v', lbl: 'Thanh V (A×B)' },
                      { id: 'u', lbl: 'Thanh U (A×B×G)' },
                    ] as const
                  ).map((sh) => (
                    <button
                      key={sh.id}
                      type="button"
                      onClick={() => {
                        onUpdateParams({ ...barP, barShape: sh.id });
                        onClose();
                      }}
                      className={`rounded border px-2 py-1 text-[11px] font-medium ${
                        barP.barShape === sh.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {sh.lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="px-1">
              <div className="mb-1 text-[10px] font-semibold text-slate-400">Độ Dày (mm)</div>
              <div className="grid grid-cols-5 gap-1">
                {THICKNESS_PRESETS.map((t) => {
                  const active = Math.abs(activeItem.params.thickness - t) < 1e-6;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        onUpdateParams({ ...activeItem.params, thickness: t });
                        onClose();
                      }}
                      className={`rounded border px-1 py-1 text-[11px] font-medium tabular-nums ${
                        active
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {formatCleanNumber(t)}
                    </button>
                  );
                })}
              </div>
            </div>

            {barP && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateParams({
                      ...barP,
                      rivet: {
                        ...barP.rivet,
                        mode: barP.rivet.mode === 'weld' ? 'rivet' : 'weld',
                      },
                    });
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <span>Gia Công: Hàn ↔ Tán đinh</span>
                  <span className="text-[10px] text-emerald-300">
                    {barP.rivet.mode === 'weld' ? 'Đang Hàn' : `Tán Ø${barP.rivet.diameter}`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onUpdateParams({
                      ...barP,
                      bendNotch: {
                        ...barP.bendNotch,
                        enabled: !barP.bendNotch.enabled,
                      },
                    });
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <span>Khấu điểm chấn (1×2 mm)</span>
                  <span className="text-[10px] text-amber-300">
                    {barP.bendNotch.enabled ? 'Đang bật' : 'Đang tắt'}
                  </span>
                </button>

                {onOpenEdgeHoleEditor && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenEdgeHoleEditor('top');
                      onClose();
                    }}
                    className="flex w-full items-center justify-between rounded-md border border-sky-500/40 bg-sky-950/50 px-2.5 py-1.5 text-left font-semibold text-sky-200 hover:bg-sky-900/60"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                      Sửa lỗ tự do trên thanh...
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onOpenPopover('spec');
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left font-semibold text-sky-300 hover:bg-slate-800"
                >
                  <span>Mở chỉnh Vát đầu & Khấu tự do...</span>
                </button>
              </>
            )}

            {rectP && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateParams({
                      ...rectP,
                      orientation: rectP.orientation === 'outward' ? 'inward' : 'outward',
                    });
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ArrowLeftRight className="h-3.5 w-3.5 text-sky-400" />
                    Đổi Quay Ngoài ↔ Quay Trong
                  </span>
                  <span className="text-[10px] text-sky-300">
                    {rectP.orientation === 'outward' ? 'Đang Ngoài' : 'Đang Trong'}
                  </span>
                </button>

                {/* Cạnh phủ: Tự động | Cạnh dài phủ | Cạnh ngắn phủ */}
                <div className="px-1">
                  <div className="mb-1 text-[10px] font-semibold text-slate-400">Cạnh phủ</div>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'auto', lbl: 'Tự động' },
                        { id: 'long', lbl: 'Cạnh dài phủ' },
                        { id: 'short', lbl: 'Cạnh ngắn phủ' },
                      ] as { id: OuterBarMode; lbl: string }[]
                    ).map((opt) => {
                      const activeMode: OuterBarMode =
                        rectP.outerBarMode ?? (rectP.swapOuterBars ? 'short' : 'auto');
                      const active = activeMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            onUpdateParams({
                              ...rectP,
                              outerBarMode: opt.id,
                              swapOuterBars: false,
                            });
                            onClose();
                          }}
                          className={`rounded border px-1 py-1 text-[10.5px] font-medium ${
                            active
                              ? 'border-indigo-400 bg-indigo-600 text-white'
                              : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          {opt.lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {isU && (
                  <button
                    type="button"
                    onClick={() => {
                      const up = rectP as BichUParams;
                      onUpdateParams({ ...up, closedCorners: !up.closedCorners });
                      onClose();
                    }}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left font-semibold text-slate-200 hover:bg-slate-800"
                  >
                    <span>Đổi Hở 4 góc ↔ Kín 4 góc</span>
                    <span className="text-[10px] text-indigo-300">
                      {(rectP as BichUParams).closedCorners ? 'Đang Kín' : 'Đang Hở'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onUpdateParams({
                      ...rectP,
                      rivet: {
                        ...rectP.rivet,
                        mode: rectP.rivet.mode === 'weld' ? 'rivet' : 'weld',
                      },
                    });
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left font-semibold text-slate-200 hover:bg-slate-800"
                >
                  <span>Gia Công: Hàn ↔ Tán đinh</span>
                  <span className="text-[10px] text-emerald-300">
                    {rectP.rivet.mode === 'weld' ? 'Đang Hàn' : `Tán Ø${rectP.rivet.diameter}`}
                  </span>
                </button>

                <div className="px-1 pt-0.5">
                  <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-slate-400">
                    <Scissors className="h-3 w-3 text-amber-400" />
                    Chia mảnh chiều L
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {[
                      { c: 1, lbl: 'Không chia' },
                      { c: 2, lbl: 'Chia 2' },
                      { c: 3, lbl: 'Chia 3' },
                    ].map((m) => {
                      const cur = rectP.moduleSplit?.count ?? 1;
                      return (
                        <button
                          key={m.c}
                          type="button"
                          onClick={() => {
                            onUpdateParams({
                              ...rectP,
                              moduleSplit: {
                                count: m.c,
                                customLengths: [],
                                countW: rectP.moduleSplit?.countW ?? 1,
                                customLengthsW: rectP.moduleSplit?.customLengthsW ?? [],
                              },
                            });
                            onClose();
                          }}
                          className={`rounded border px-1.5 py-1 text-[10.5px] font-medium ${
                            cur === m.c
                              ? 'border-amber-400 bg-amber-600 text-white'
                              : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          {m.lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {fType === 'bich-v-tuy-chon' && (
                  <div className="px-1 pt-0.5">
                    <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-slate-400">
                      <Scissors className="h-3 w-3 text-cyan-400" />
                      Chia mảnh chiều W
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        { c: 1, lbl: 'Không chia' },
                        { c: 2, lbl: 'Chia 2' },
                        { c: 3, lbl: 'Chia 3' },
                      ].map((m) => {
                        const curW = rectP.moduleSplit?.countW ?? 1;
                        return (
                          <button
                            key={m.c}
                            type="button"
                            onClick={() => {
                              onUpdateParams({
                                ...rectP,
                                moduleSplit: {
                                  count: rectP.moduleSplit?.count ?? 1,
                                  customLengths: rectP.moduleSplit?.customLengths ?? [],
                                  countW: m.c,
                                  customLengthsW: [],
                                },
                              });
                              onClose();
                            }}
                            className={`rounded border px-1.5 py-1 text-[10.5px] font-medium ${
                              curW === m.c
                                ? 'border-cyan-400 bg-cyan-600 text-white'
                                : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                            }`}
                          >
                            {m.lbl}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {onOpenEdgeHoleEditor && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenEdgeHoleEditor(menu.edge);
                      onClose();
                    }}
                    className="flex w-full items-center justify-between rounded-md border border-sky-500/40 bg-sky-950/50 px-2.5 py-1.5 text-left font-semibold text-sky-200 hover:bg-sky-900/60"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="h-3.5 w-3.5 text-sky-400" />
                      {menu.edge
                        ? `Sửa lỗ cạnh ${RECT_EDGE_LABELS[menu.edge]} / Tự do...`
                        : 'Sửa lỗ từng cạnh / Tự do...'}
                    </span>
                  </button>
                )}

                {renderExtractBarButton()}
              </>
            )}

            {circP && (
              <div className="px-1">
                <div className="mb-1 text-[10px] font-semibold text-slate-400">
                  Mảnh khớp nối Lego
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {([1, 2, 3, 4] as const).map((seg) => (
                    <button
                      key={seg}
                      type="button"
                      onClick={() => {
                        onUpdateParams({ ...circP, segments: seg });
                        onClose();
                      }}
                      className={`rounded border px-1.5 py-1 text-[11px] font-medium ${
                        circP.segments === seg
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {seg === 1 ? '1 mảnh' : `${seg} mảnh`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isAccessory && (
              <div className="space-y-1">
                <div className="grid grid-cols-3 gap-1 px-1">
                  {(
                    [
                      { id: 'tai-treo-v', lbl: 'Tai V' },
                      { id: 'tai-treo-u', lbl: 'Tai U' },
                      { id: 'tai-treo-tuy-chon', lbl: 'Tai TC' },
                    ] as const
                  ).map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => {
                        onSwitchType(acc.id);
                        onClose();
                      }}
                      className={`rounded border px-1.5 py-1 text-[10.5px] font-medium ${
                        fType === acc.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {acc.lbl}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onOpenPopover('spec');
                    onClose();
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left font-semibold text-sky-300 hover:bg-slate-800"
                >
                  <span>Mở chỉnh quy cách & Độ Dày...</span>
                </button>
              </div>
            )}

            {canSaveTemplate && onSaveAsTemplate && (
              <button
                type="button"
                onClick={() => {
                  onSaveAsTemplate();
                  onClose();
                }}
                className="flex w-full items-center gap-2 rounded-md border-t border-slate-800 px-2.5 py-1.5 text-left font-semibold text-amber-300 hover:bg-slate-800"
              >
                <BookmarkPlus className="h-3.5 w-3.5 text-amber-400" />
                <span>Lưu làm mẫu</span>
              </button>
            )}
          </>
        )}

        {/* === CHẾ ĐỘ 3: CHUỘT PHẢI VÀO VÙNG NỀN TRỐNG === */}
        {menu.target === 'canvas' && (
          <>
            <button
              type="button"
              onClick={() => {
                onFit();
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-medium text-sky-300 hover:bg-slate-800"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Zoom vừa khung (Fit)
            </button>

            <div className="px-1">
              <div className="mb-1 text-[10px] font-semibold text-slate-400">Chuyển góc nhìn</div>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'cad', lbl: 'Bản Vẽ' },
                    { id: 'cnc2d', lbl: 'Phôi 2D' },
                    { id: '3d', lbl: '3D' },
                  ] as const
                ).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      onSwitchViewport(v.id);
                      onClose();
                    }}
                    className={`inline-flex items-center justify-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                      viewportTab === v.id
                        ? 'border-sky-400 bg-sky-600 text-white'
                        : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    {v.id === '3d' && <Box className="h-3 w-3" />}
                    {v.lbl}
                  </button>
                ))}
              </div>
            </div>

            {onChangeMultiView && (
              <div className="px-1">
                <div className="mb-1 text-[10px] font-semibold text-slate-400">
                  Chế độ hiển thị
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(
                    [
                      { cnt: 1, lbl: 'Xem 1 Mục', active: multiViewCount === 1 },
                      { cnt: 4, lbl: 'Xem Nhiều Mục', active: (multiViewCount ?? 1) > 1 },
                    ] as Array<{ cnt: MultiViewCount; lbl: string; active: boolean }>
                  ).map(({ cnt, lbl, active }) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => {
                        onChangeMultiView(cnt);
                        onClose();
                      }}
                      className={`rounded border px-1.5 py-1 text-[10.5px] font-medium ${
                        active
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                onOpenPdfPreview();
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-semibold text-slate-200 hover:bg-slate-800"
            >
              <FileText className="h-3.5 w-3.5 text-sky-400" />
              Xem trước & Xuất PDF A4
            </button>

            <button
              type="button"
              onClick={() => {
                onExportSingleDxf();
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-semibold text-slate-200 hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5 text-emerald-400" />
              Xem trước & Xuất DXF
            </button>

            {canSaveTemplate && onSaveAsTemplate && (
              <button
                type="button"
                onClick={() => {
                  onSaveAsTemplate();
                  onClose();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-semibold text-amber-200 hover:bg-slate-800"
              >
                <BookmarkPlus className="h-3.5 w-3.5 text-amber-400" />
                Lưu làm mẫu
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onOpenSettings();
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-md border-t border-slate-800 px-2.5 py-1.5 text-left font-semibold text-amber-300 hover:bg-slate-800"
            >
              <Settings className="h-3.5 w-3.5" />
              Cài đặt
            </button>
          </>
        )}

        {/* === CHẾ ĐỘ 4: CHUỘT PHẢI TRONG VÙNG TRẢI TẤM === */}
        {menu.target === 'nesting' && nestingConfig && onChangeNestingConfig && (
          <>
            <button
              type="button"
              onClick={() => {
                onFit();
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-medium text-sky-300 hover:bg-slate-800"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Vừa khung
            </button>

            <div className="px-1">
              <button
                type="button"
                onClick={() => {
                  onChangeNestingConfig({ ...nestingConfig, coEdge: !nestingConfig.coEdge });
                  onClose();
                }}
                className={`inline-flex w-full items-center justify-center gap-1 rounded border px-2 py-1 text-[10.5px] font-medium ${
                  nestingConfig.coEdge
                    ? 'border-emerald-400 bg-emerald-700 text-white'
                    : 'border-slate-700 bg-slate-800 text-slate-300'
                }`}
              >
                <Scissors className="h-3 w-3 shrink-0" />
                <span className="truncate">Cắt Trùng Đường (0 mm)</span>
              </button>
            </div>

            <div className="px-1">
              <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-slate-400">
                <RotateCw className="h-3 w-3" />
                <span>Chế độ xoay phôi</span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: 'smart', lbl: 'Xoay thông minh' },
                    { id: '0', lbl: 'Xoay 0°' },
                    { id: '90', lbl: 'Xoay 90°' },
                    { id: '0-90', lbl: 'Xoay 0°–90°' },
                  ] as const
                ).map((rm) => {
                  const curMode =
                    nestingConfig.rotationMode ?? (nestingConfig.smartRotate ? 'smart' : '0');
                  return (
                    <button
                      key={rm.id}
                      type="button"
                      onClick={() => {
                        onChangeNestingConfig({
                          ...nestingConfig,
                          rotationMode: rm.id,
                          smartRotate: rm.id === 'smart',
                        });
                        onClose();
                      }}
                      className={`rounded border px-1.5 py-1 text-[10px] font-medium ${
                        curMode === rm.id
                          ? 'border-sky-400 bg-sky-600 text-white'
                          : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {rm.lbl}
                    </button>
                  );
                })}
              </div>
            </div>

            {onPreviewNestingSheetDxf && (
              <button
                type="button"
                onClick={() => {
                  onPreviewNestingSheetDxf();
                  onClose();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-semibold text-slate-200 hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5 text-emerald-400" />
                Xem trước .CNC tấm đang xem
              </button>
            )}

            {onPreviewNestingZip && (
              <button
                type="button"
                onClick={() => {
                  onPreviewNestingZip();
                  onClose();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-semibold text-slate-200 hover:bg-slate-800"
              >
                <Archive className="h-3.5 w-3.5 text-sky-400" />
                Xem trước và tải gói ZIP
              </button>
            )}

            {onPreviewNestingPdf && (
              <button
                type="button"
                onClick={() => {
                  onPreviewNestingPdf();
                  onClose();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-semibold text-slate-200 hover:bg-slate-800"
              >
                <FileText className="h-3.5 w-3.5 text-amber-300" />
                Xem trước PDF Trải tấm
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onOpenSettings();
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-md border-t border-slate-800 px-2.5 py-1.5 text-left font-semibold text-amber-300 hover:bg-slate-800"
            >
              <Settings className="h-3.5 w-3.5" />
              Cài đặt
            </button>
          </>
        )}
      </div>
    </div>
  );
};

export type NestingSheetContextMenuMode = 'sheet' | 'edit-part' | 'edit-canvas';

export interface NestingSheetContextMenuState {
  x: number;
  y: number;
  mode: NestingSheetContextMenuMode;
  sheetIdx: number;
}

export interface NestingSheetTransferTarget {
  idx: number;
  label: string;
}

interface NestingSheetContextMenuProps {
  menu: NestingSheetContextMenuState | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  sheetTitle: string;
  sheetSubtitle?: string;
  isStagingSheet: boolean;
  isManualEdited: boolean;
  activeRotationMode: NestingRotationMode;
  hasOrientationOverride: boolean;
  showGapMarkers: boolean;
  gapPartCount: number;
  selectedCount: number;
  transferTargets: NestingSheetTransferTarget[];
  onSetSheetRotationMode: (sheetIdx: number, mode: NestingRotationMode) => void;
  onApplyRotationToAll: (sheetIdx: number) => void;
  onResetRotationToGlobal: (sheetIdx: number) => void;
  onEnterEdit2D: (sheetIdx: number) => void;
  onUnlockManualSheet: (sheetIdx: number) => void;
  onToggleGapMarkers: () => void;
  onFit: () => void;
  onPreviewSheetCnc?: (sheetIdx: number) => void;
  onRotateSelection90: () => void;
  onRotateSelection180: () => void;
  onPushSelectionToStaging: () => void;
  onTransferSelectionToSheet: (targetIdx: number) => void;
  onClearSelection: () => void;
  onClose: () => void;
}

const SHEET_ROTATION_OPTIONS: ReadonlyArray<{
  mode: NestingRotationMode;
  label: string;
}> = [
  { mode: 'smart', label: 'Xoay thông minh' },
  { mode: '0', label: 'Xoay 0°' },
  { mode: '90', label: 'Xoay 90°' },
  { mode: '0-90', label: 'Xoay 0°–90°' },
];

/**
 * Menu chuột phải chuyên dụng cho từng tấm Trải tấm (mở từ màn vẽ tấm, thẻ tấm cột trái hoặc chuột phải tĩnh trên phôi khi Chỉnh sửa 2D).
 * 100% tiếng Việt xưởng sạch, giữ bảng màu tối #0B0E14 và mọi Hook đặt trước early return.
 */
export const NestingSheetContextMenu: React.FC<NestingSheetContextMenuProps> = ({
  menu,
  containerRef,
  sheetTitle,
  sheetSubtitle,
  isStagingSheet,
  isManualEdited,
  activeRotationMode,
  hasOrientationOverride,
  showGapMarkers,
  gapPartCount,
  selectedCount,
  transferTargets,
  onSetSheetRotationMode,
  onApplyRotationToAll,
  onResetRotationToGlobal,
  onEnterEdit2D,
  onUnlockManualSheet,
  onToggleGapMarkers,
  onFit,
  onPreviewSheetCnc,
  onRotateSelection90,
  onRotateSelection180,
  onPushSelectionToStaging,
  onTransferSelectionToSheet,
  onClearSelection,
  onClose,
}) => {
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = () => onClose();
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [menu, onClose]);

  if (!menu || !containerRef.current) return null;

  const rect = containerRef.current.getBoundingClientRect();
  const menuW = 286;
  const approxH = menu.mode === 'sheet' ? 370 : menu.mode === 'edit-part' ? 280 : 120;
  let left = menu.x - rect.left;
  let top = menu.y - rect.top;
  if (left + menuW > rect.width - 8) left = Math.max(8, rect.width - menuW - 8);
  if (top + approxH > rect.height - 8) top = Math.max(8, rect.height - approxH - 8);

  const gapButtonLabel = showGapMarkers
    ? gapPartCount > 0
      ? `Ẩn Gap giữ phôi (${gapPartCount})`
      : 'Ẩn Gap giữ phôi'
    : gapPartCount > 0
      ? `Hiện Gap giữ phôi (${gapPartCount})`
      : 'Hiện Gap giữ phôi';

  return (
    <div
      role="menu"
      aria-label="Menu thao tác tấm trải tôn"
      style={{ left, top, width: menuW }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className="absolute z-50 overflow-hidden rounded-xl border border-slate-700 bg-[#0E151F]/98 text-xs text-slate-100 shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-[#0B0E14] px-3 py-1.5">
        <div className="min-w-0">
          <div className="truncate text-[11px] font-bold text-sky-300">
            {menu.mode === 'edit-part'
              ? `Phôi đang chọn (${selectedCount})`
              : menu.mode === 'edit-canvas'
                ? `Khung vẽ · ${sheetTitle}`
                : sheetTitle}
          </div>
          {menu.mode === 'sheet' && sheetSubtitle && (
            <div className="truncate text-[10px] text-slate-400">{sheetSubtitle}</div>
          )}
        </div>
        <span className="shrink-0 text-[10px] text-slate-500">ESC</span>
      </div>

      <div className="space-y-1.5 p-2">
        {menu.mode === 'sheet' && (
          <>
            {!isStagingSheet && (
              <div className="px-0.5">
                <div className="mb-1 flex items-center justify-between gap-1 text-[10px] font-semibold text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <RotateCw className="h-3 w-3 text-sky-400" aria-hidden="true" />
                    <span>Xoay riêng tấm này</span>
                  </span>
                  {hasOrientationOverride && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-[9.5px] font-semibold text-amber-200">
                      Xoay riêng
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {SHEET_ROTATION_OPTIONS.map((opt) => {
                    const active = activeRotationMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSetSheetRotationMode(menu.sheetIdx, opt.mode);
                          onClose();
                        }}
                        className={`inline-flex items-center justify-between gap-1 rounded-md border px-2 py-1 text-left text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-sky-400 bg-sky-600 text-white'
                            : 'border-slate-700/90 bg-slate-800/90 text-slate-200 hover:bg-slate-700 hover:text-white'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1 truncate">
                          {opt.mode === 'smart' && (
                            <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                          )}
                          <span className="truncate">{opt.label}</span>
                        </span>
                        {active && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-1.5 space-y-1">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onApplyRotationToAll(menu.sheetIdx);
                      onClose();
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white"
                  >
                    <RotateCw className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>Áp dụng cho tất cả tấm</span>
                  </button>

                  {hasOrientationOverride && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onResetRotationToGlobal(menu.sheetIdx);
                        onClose();
                      }}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] font-medium text-amber-200 transition-colors hover:bg-slate-800 hover:text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                      <span>Về mặc định chung</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="border-t border-slate-800 pt-1.5 space-y-0.5">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onEnterEdit2D(menu.sheetIdx);
                  onClose();
                }}
                className="flex w-full items-center gap-2 rounded-md bg-emerald-600/15 px-2.5 py-1.5 text-left text-[11px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-600/30 hover:text-white"
              >
                <Pencil className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                <span>Chỉnh sửa 2D</span>
              </button>

              {isManualEdited && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onUnlockManualSheet(menu.sheetIdx);
                    onClose();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-amber-200 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  <span>Về xếp tự động</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onToggleGapMarkers();
                  onClose();
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-rose-200 transition-colors hover:bg-slate-800 hover:text-white"
              >
                <span className="inline-flex items-center gap-2">
                  {showGapMarkers ? (
                    <EyeOff className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                  ) : (
                    <Eye className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                  )}
                  <span>{gapButtonLabel}</span>
                </span>
                <span
                  className={`h-2 w-2 rounded-full ${showGapMarkers ? 'bg-[#ef4444]' : 'bg-slate-600'}`}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onFit();
                  onClose();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-sky-300 transition-colors hover:bg-slate-800 hover:text-white"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Vừa khung</span>
              </button>

              {onPreviewSheetCnc && !isStagingSheet && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onPreviewSheetCnc(menu.sheetIdx);
                    onClose();
                  }}
                  className="flex w-full items-center gap-2 rounded-md border-t border-slate-800 px-2.5 py-1.5 text-left text-[11px] font-semibold text-slate-200 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  <Download className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                  <span>Xem trước CNC tấm này</span>
                </button>
              )}
            </div>
          </>
        )}

        {menu.mode === 'edit-part' && (
          <div className="space-y-1">
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRotateSelection90();
                  onClose();
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/90 px-2 py-1.5 text-[11px] font-semibold text-slate-100 transition-colors hover:bg-slate-700"
              >
                <RotateCw className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                <span>Xoay 90°</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRotateSelection180();
                  onClose();
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/90 px-2 py-1.5 text-[11px] font-semibold text-slate-100 transition-colors hover:bg-slate-700"
              >
                <RotateCcw className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                <span>Xoay 180°</span>
              </button>
            </div>

            {!isStagingSheet && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onPushSelectionToStaging();
                  onClose();
                }}
                className="flex w-full items-center gap-2 rounded-md border border-violet-400/50 bg-violet-500/20 px-2.5 py-1.5 text-left text-[11px] font-semibold text-violet-100 transition-colors hover:bg-violet-500/35"
              >
                <ArrowRightToLine className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                <span>Đẩy sang tấm chờ</span>
              </button>
            )}

            {transferTargets.length > 0 && (
              <div className="border-t border-slate-800 pt-1">
                <div className="mb-1 px-1 text-[10px] font-semibold text-slate-400">
                  Chuyển sang tấm cùng độ dày
                </div>
                <div className="max-h-32 space-y-0.5 overflow-y-auto">
                  {transferTargets.map((tgt) => (
                    <button
                      key={tgt.idx}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onTransferSelectionToSheet(tgt.idx);
                        onClose();
                      }}
                      className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-left text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white"
                    >
                      <span className="truncate">{tgt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClearSelection();
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-md border-t border-slate-800 px-2.5 py-1.5 text-left text-[11px] font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Bỏ chọn</span>
            </button>
          </div>
        )}

        {menu.mode === 'edit-canvas' && (
          <div className="space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onFit();
                onClose();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-sky-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Vừa khung</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleGapMarkers();
                onClose();
              }}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium text-rose-200 transition-colors hover:bg-slate-800 hover:text-white"
            >
              <span className="inline-flex items-center gap-2">
                {showGapMarkers ? (
                  <EyeOff className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                )}
                <span>{gapButtonLabel}</span>
              </span>
              <span
                className={`h-2 w-2 rounded-full ${showGapMarkers ? 'bg-[#ef4444]' : 'bg-slate-600'}`}
                aria-hidden="true"
              />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
