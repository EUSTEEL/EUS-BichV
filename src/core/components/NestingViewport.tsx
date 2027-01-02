import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowRightToLine,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Crop,
  Download,
  FileText,
  Filter,
  Layers,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  SplitSquareHorizontal,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { computeSheetGapSummary } from '../cncExporter';
import { getProductDisplayLabel } from '../drawingWizard';
import { polylineToSvgPath } from '../geometry2d';
import { formatCleanNumber } from '../holeDistribution';
import {
  buildEditedNestingResultPreviewFromSheets,
  buildManualOverridesFromSession,
  canSaveEditSession,
  commitCamductRotationInSession,
  commitCamductTranslationInSession,
  commitRotateInSession,
  commitTranslateInSession,
  computeSelectionGroupBBox,
  computeSelectionPivot,
  createNestingEditSession,
  evaluateCamductRotation,
  evaluateCamductTranslation,
  pushSelectionToStagingSheet,
  redoEditSession,
  restoreOriginalEditSession,
  selectPartsInMarquee,
  setEditorActiveSheetIdx,
  setEditorSelection,
  transferSelectionToSheet,
  undoEditSession,
  type CamductRotateEval,
  type CamductTranslateEval,
  type EditorSheetDraft,
  type NestingEditSession,
} from '../nestingEditor';
import {
  makeSheetOrientationKey,
  makeThicknessSizeKey,
  resolveNestingRotationMode,
  SHEET_SIZE_PRESETS,
} from '../nestingEngine';
import type {
  BatchFlangeItem,
  ContextTargetKind,
  ManualSheetLayoutsByThicknessMap,
  NestedPartPlacement,
  NestedSheet,
  NestingResult,
  NestingRotationMode,
  NestingSheetConfig,
  OversizePartAlert,
  SheetOrientationOverridesMap,
  SheetSizeOverridesByThicknessMap,
  SheetSizePreset,
} from '../types';
import { NumericDraftInput } from './NumericDraftInput';
import {
  NestingSheetContextMenu,
  type NestingSheetContextMenuState,
} from './SmartContextMenu';

const ROTATION_SHORT_LABEL: Record<NestingRotationMode, string> = {
  '0': '0°',
  '90': '90°',
  '0-90': '0°–90°',
  smart: 'Thông minh',
};

interface NestingViewportProps {
  lsx: string;
  config: NestingSheetConfig;
  sheetPresets?: SheetSizePreset[];
  onChangeConfig: (next: NestingSheetConfig) => void;
  nesting: NestingResult;
  scope: 'single' | 'batch';
  onChangeScope: (scope: 'single' | 'batch') => void;
  batchItems: BatchFlangeItem[];
  defaultLsx: string;
  selectedBatchIds: string[];
  onChangeSelectedBatchIds: (ids: string[]) => void;
  fitSignal?: number;
  onContextMenuTarget?: (clientX: number, clientY: number, target: ContextTargetKind) => void;
  onAutoSplitOversize: (alert: OversizePartAlert) => void;
  onDownloadSheetCnc: (sheet: NestedSheet) => void;
  onDownloadAllZip: () => void;
  onExportNestingPdf: () => void;
}

type PointerInteractionState =
  | {
      mode: 'pan';
      startClientX: number;
      startClientY: number;
      latestClientX: number;
      latestClientY: number;
      origPanX: number;
      origPanY: number;
      pointerId: number;
      captured: boolean;
    }
  | {
      mode: 'drag-parts';
      startClientX: number;
      startClientY: number;
      latestClientX: number;
      latestClientY: number;
      selectedUids: string[];
      lastEval: CamductTranslateEval | null;
      altKey: boolean;
      pointerId: number;
      moved: boolean;
      scalePx: number;
      zoomAtStart: number;
    }
  | {
      mode: 'rotate-parts';
      startClientX: number;
      startClientY: number;
      latestClientX: number;
      latestClientY: number;
      pivotCad: { x: number; y: number };
      pivotSvg: { x: number; y: number };
      startAngleDeg: number;
      baseRotationDeg: number;
      altKey: boolean;
      activated: boolean;
      startedOnPart: boolean;
      selectedUids: string[];
      lastRawDeltaDeg: number;
      lastEval: CamductRotateEval | null;
      pointerId: number;
    }
  | {
      mode: 'marquee';
      startCad: { x: number; y: number };
      startSvg: { x: number; y: number };
      latestClientX: number;
      latestClientY: number;
      additive: boolean;
      baseSelected: string[];
      pointerId: number;
    };

export const NestingViewport: React.FC<NestingViewportProps> = ({
  lsx,
  config,
  sheetPresets = SHEET_SIZE_PRESETS,
  onChangeConfig,
  nesting,
  scope,
  onChangeScope,
  batchItems,
  defaultLsx,
  selectedBatchIds,
  onChangeSelectedBatchIds,
  fitSignal = 0,
  onContextMenuTarget: _onContextMenuTarget,
  onAutoSplitOversize,
  onDownloadSheetCnc,
  onDownloadAllZip,
  onExportNestingPdf,
}) => {
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [isSheetListCollapsed, setIsSheetListCollapsed] = useState(false);
  const [filterLsx, setFilterLsx] = useState<string>('ALL');
  const [filterThickness, setFilterThickness] = useState<string>('ALL');
  const [hoveredPart, setHoveredPart] = useState<NestedPartPlacement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [showGapMarkers, setShowGapMarkers] = useState(true);
  const [sheetContextMenu, setSheetContextMenu] = useState<NestingSheetContextMenuState | null>(
    null,
  );

  // Trạng thái Chỉnh sửa 2D và Tấm chờ cuối nhóm độ dày
  const [editSession, setEditSession] = useState<NestingEditSession | null>(null);
  const [editorNotice, setEditorNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(
    null,
  );
  const [isSpaceHeld, setIsSpaceHeld] = useState(false);

  const rootContainerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const viewportGroupRef = useRef<SVGGElement | null>(null);
  const sheetCardRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const partGroupRefs = useRef<Record<string, SVGGElement | null>>({});
  const ghostOriginGroupRef = useRef<SVGGElement | null>(null);
  const selectionOverlayRef = useRef<SVGGElement | null>(null);
  const selectionBoxRectRef = useRef<SVGRectElement | null>(null);
  const marqueeRectRef = useRef<SVGRectElement | null>(null);
  const rotateHudGroupRef = useRef<SVGGElement | null>(null);
  const rotateHudLineRef = useRef<SVGLineElement | null>(null);
  const rotateHudPivotRef = useRef<SVGCircleElement | null>(null);
  const rotateHudBadgeRectRef = useRef<SVGRectElement | null>(null);
  const rotateHudTextRef = useRef<SVGTextElement | null>(null);
  const interactionRef = useRef<PointerInteractionState | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const spaceHeldRef = useRef(false);
  const suppressNextContextMenuRef = useRef(false);

  const isEditing2D = editSession !== null;
  const editDraftSheets = editSession ? editSession.current.sheets : null;

  // Tách phụ thuộc theo danh sách tấm nháp để khi chọn phôi hoặc kéo xoay 60 FPS không tính lại tôn thừa và Gap
  const displayNesting: NestingResult = useMemo(() => {
    if (!editDraftSheets) return nesting;
    return buildEditedNestingResultPreviewFromSheets(editDraftSheets, nesting);
  }, [editDraftSheets, nesting]);

  const effectiveSheetIdx = isEditing2D
    ? editSession.current.activeSheetIdx
    : selectedSheetIdx;

  const activeDraftSheet: EditorSheetDraft | null = editSession
    ? (editSession.current.sheets[editSession.current.activeSheetIdx] ??
      editSession.current.sheets[0] ??
      null)
    : null;
  const activeSheet: NestedSheet | null =
    displayNesting.sheets[effectiveSheetIdx] ?? displayNesting.sheets[0] ?? null;
  const selectedEditUids = editSession ? editSession.current.selectedUids : [];

  const editSessionRef = useRef<NestingEditSession | null>(editSession);
  editSessionRef.current = editSession;
  const activeDraftSheetRef = useRef<EditorSheetDraft | null>(activeDraftSheet);
  activeDraftSheetRef.current = activeDraftSheet;

  // Một nguồn chân lý từ cncExporter — chỉ tính lại khi danh sách tấm thay đổi (không gọi khi chọn, kéo hay xoay)
  const gapSummariesBySheet = useMemo(
    () => displayNesting.sheets.map((sh) => computeSheetGapSummary(sh)),
    [displayNesting.sheets],
  );
  const activeGapSummary = useMemo(() => {
    if (!activeSheet) return { gapMarkers: [], gapPartCount: 0 };
    const cached = gapSummariesBySheet[effectiveSheetIdx];
    if (cached && displayNesting.sheets[effectiveSheetIdx] === activeSheet) return cached;
    return computeSheetGapSummary(activeSheet);
  }, [activeSheet, displayNesting.sheets, effectiveSheetIdx, gapSummariesBySheet]);

  // Danh sách tấm đích cùng độ dày có thể nhận phôi chuyển sang
  const sameThicknessTransferTargets = useMemo(() => {
    if (!editSession || !activeDraftSheet) return [];
    return editSession.current.sheets
      .map((sh, idx) => ({ sh, idx }))
      .filter(
        ({ sh, idx }) =>
          idx !== editSession.current.activeSheetIdx &&
          Math.abs(sh.thickness - activeDraftSheet.thickness) <= 1e-4,
      );
  }, [activeDraftSheet, editSession]);

  const showNotice = useCallback((kind: 'info' | 'error', text: string) => {
    setEditorNotice({ kind, text });
  }, []);

  useEffect(() => {
    if (!editorNotice) return;
    const timer = window.setTimeout(() => setEditorNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [editorNotice]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [fitSignal]);

  useEffect(() => {
    if (isEditing2D) return;
    if (nesting.sheets.length === 0) {
      if (selectedSheetIdx !== 0) setSelectedSheetIdx(0);
    } else if (selectedSheetIdx >= nesting.sheets.length) {
      setSelectedSheetIdx(nesting.sheets.length - 1);
    }
  }, [isEditing2D, nesting.sheets.length, selectedSheetIdx]);

  const clearTemporarySvgTransforms = useCallback(() => {
    for (const el of Object.values(partGroupRefs.current)) {
      if (!el) continue;
      el.removeAttribute('transform');
      const contours = el.querySelectorAll<SVGPathElement>('path[data-contour="1"]');
      contours.forEach((p) => {
        const baseStroke = p.getAttribute('data-base-stroke');
        const baseFill = p.getAttribute('data-base-fill');
        const baseStrokeWidth = p.getAttribute('data-base-sw');
        if (baseStroke) p.setAttribute('stroke', baseStroke);
        if (baseFill) p.setAttribute('fill', baseFill);
        if (baseStrokeWidth) p.setAttribute('stroke-width', baseStrokeWidth);
        p.removeAttribute('data-preview-state');
      });
    }
    if (ghostOriginGroupRef.current) {
      ghostOriginGroupRef.current.setAttribute('visibility', 'hidden');
    }
    if (selectionOverlayRef.current) {
      selectionOverlayRef.current.removeAttribute('transform');
    }
    if (selectionBoxRectRef.current) {
      selectionBoxRectRef.current.setAttribute('stroke', '#38bdf8');
    }
    if (marqueeRectRef.current) {
      marqueeRectRef.current.setAttribute('visibility', 'hidden');
    }
    if (rotateHudGroupRef.current) {
      rotateHudGroupRef.current.setAttribute('visibility', 'hidden');
    }
  }, []);

  /** Hàm dọn chung duy nhất cho pointerup lúc viền đỏ, pointercancel và phím Esc */
  const cancelAndResetTransientPreview = useCallback(() => {
    const st = interactionRef.current;
    interactionRef.current = null;
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (st && svgRef.current) {
      try {
        if (svgRef.current.hasPointerCapture(st.pointerId)) {
          svgRef.current.releasePointerCapture(st.pointerId);
        }
      } catch {
        // Ignore
      }
    }
    setIsPanning(false);
    clearTemporarySvgTransforms();
  }, [clearTemporarySvgTransforms]);

  const applyCamductContourPreviewState = useCallback((uids: string[], valid: boolean) => {
    const stroke = valid ? '#22c55e' : '#ef4444';
    const fill = valid ? 'rgba(34, 197, 94, 0.24)' : 'rgba(239, 68, 68, 0.28)';
    const stateTag = valid ? 'valid' : 'invalid';
    for (const uid of uids) {
      const el = partGroupRefs.current[uid];
      if (!el) continue;
      const contours = el.querySelectorAll<SVGPathElement>('path[data-contour="1"]');
      contours.forEach((p) => {
        p.setAttribute('stroke', stroke);
        p.setAttribute('fill', fill);
        p.setAttribute('stroke-width', '2.5');
        p.setAttribute('data-preview-state', stateTag);
      });
    }
    if (selectionBoxRectRef.current) {
      selectionBoxRectRef.current.setAttribute('stroke', stroke);
    }
  }, []);

  const selectSheetIndex = useCallback(
    (nextIdx: number) => {
      cancelAndResetTransientPreview();
      setSheetContextMenu(null);
      setHoveredPart(null);
      if (editSession) {
        setEditSession((prev) => (prev ? setEditorActiveSheetIdx(prev, nextIdx) : null));
      } else {
        setSelectedSheetIdx(
          Math.max(0, Math.min(Math.max(0, nesting.sheets.length - 1), nextIdx)),
        );
      }
    },
    [cancelAndResetTransientPreview, editSession, nesting.sheets.length],
  );

  const handleEnterEdit2D = useCallback(
    (targetIdx?: number) => {
      if (nesting.sheets.length === 0) return;
      const safeIdx =
        targetIdx !== undefined
          ? Math.max(0, Math.min(nesting.sheets.length - 1, targetIdx))
          : selectedSheetIdx;
      cancelAndResetTransientPreview();
      setSheetContextMenu(null);
      setHoveredPart(null);
      setEditorNotice(null);
      if (safeIdx !== selectedSheetIdx) {
        setSelectedSheetIdx(safeIdx);
      }
      setEditSession(createNestingEditSession(nesting, safeIdx));
    },
    [cancelAndResetTransientPreview, nesting, selectedSheetIdx],
  );

  const handleCancelEdit2D = useCallback(() => {
    cancelAndResetTransientPreview();
    setSheetContextMenu(null);
    setEditorNotice(null);
    if (editSession) {
      const nonEmptyBefore = editSession.current.sheets
        .slice(0, editSession.current.activeSheetIdx)
        .filter((s) => !s.isStagingSheet).length;
      setSelectedSheetIdx(
        Math.max(0, Math.min(Math.max(0, nesting.sheets.length - 1), nonEmptyBefore)),
      );
    }
    setEditSession(null);
  }, [cancelAndResetTransientPreview, editSession, nesting.sheets.length]);

  const handleSaveEdit2D = useCallback(() => {
    if (!editSession) return;
    const check = canSaveEditSession(editSession);
    if (!check.ok) {
      showNotice('error', check.reason);
      return;
    }
    const built = buildManualOverridesFromSession(editSession, config.manualSheetLayouts);
    if (!built.ok) {
      showNotice('error', built.reason);
      return;
    }
    cancelAndResetTransientPreview();
    setSheetContextMenu(null);
    const nonEmptySheets = editSession.current.sheets.filter((sh) => sh.parts.length > 0);
    const activeDraft = editSession.current.sheets[editSession.current.activeSheetIdx];
    const keptIdx = activeDraft
      ? nonEmptySheets.findIndex((sh) => sh.draftId === activeDraft.draftId)
      : -1;
    const nextIdx =
      keptIdx >= 0
        ? keptIdx
        : Math.max(0, Math.min(Math.max(0, nonEmptySheets.length - 1), editSession.current.activeSheetIdx));
    setSelectedSheetIdx(nextIdx);
    setEditSession(null);
    setEditorNotice(null);
    onChangeConfig({
      ...config,
      manualSheetLayouts: built.overrides,
    });
  }, [cancelAndResetTransientPreview, config, editSession, onChangeConfig, showNotice]);

  const handleNudgeSelection = useCallback(
    (dx: number, dy: number) => {
      if (!editSession || editSession.current.selectedUids.length === 0) return;
      const res = commitTranslateInSession(
        editSession,
        editSession.current.selectedUids,
        dx,
        dy,
      );
      if (res.ok) {
        setEditSession(res.session);
        setEditorNotice(null);
      } else if (res.reason) {
        showNotice('info', res.reason);
      }
    },
    [editSession, showNotice],
  );

  const handleRotateSelection = useCallback(
    (deltaDeg: number) => {
      if (!editSession || editSession.current.selectedUids.length === 0) return;
      const res = commitRotateInSession(editSession, editSession.current.selectedUids, deltaDeg);
      if (!res.ok) {
        showNotice('error', res.reason ?? 'Không thể xoay phôi tại vị trí này.');
        return;
      }
      setEditSession(res.session);
      setEditorNotice(null);
    },
    [editSession, showNotice],
  );

  const handlePushSelectionToStaging = useCallback(() => {
    if (!editSession || editSession.current.selectedUids.length === 0) return;
    const movedCount = editSession.current.selectedUids.length;
    const res = pushSelectionToStagingSheet(editSession);
    if (!res.ok) {
      showNotice('error', res.reason ?? 'Không thể đẩy phôi sang Tấm chờ.');
      return;
    }
    setEditSession(res.session);
    showNotice('info', `Đã đẩy ${movedCount} phôi sang Tấm chờ.`);
  }, [editSession, showNotice]);

  const handleTransferSelectionToSheet = useCallback(
    (targetIdx: number) => {
      if (!editSession || editSession.current.selectedUids.length === 0) return;
      const movedCount = editSession.current.selectedUids.length;
      const targetSheet = editSession.current.sheets[targetIdx];
      const res = transferSelectionToSheet(editSession, targetIdx);
      if (!res.ok) {
        showNotice('error', res.reason ?? 'Không thể chuyển phôi sang tấm đích.');
        return;
      }
      setEditSession(res.session);
      const targetName = targetSheet?.isStagingSheet
        ? 'Tấm chờ'
        : `Tấm #${targetSheet?.sheetIndex ?? targetIdx + 1}`;
      showNotice('info', `Đã chuyển ${movedCount} phôi sang ${targetName}.`);
    },
    [editSession, showNotice],
  );

  const handleUnlockManualSheetForIdx = useCallback(
    (targetIdx?: number) => {
      const idx = targetIdx ?? effectiveSheetIdx;
      const targetSheet = displayNesting.sheets[idx] ?? activeSheet;
      if (!targetSheet || !config.manualSheetLayouts) return;
      if (targetIdx !== undefined && targetIdx !== selectedSheetIdx) {
        setSelectedSheetIdx(targetIdx);
      }
      const thkKey = makeThicknessSizeKey(targetSheet.thickness);
      const grp = config.manualSheetLayouts[thkKey];
      if (!grp) return;
      const remainingLocked = grp.sheets.filter((s) => s.groupIndex !== targetSheet.groupIndex);
      const nextMap: ManualSheetLayoutsByThicknessMap = { ...config.manualSheetLayouts };
      if (remainingLocked.length > 0) {
        nextMap[thkKey] = { ...grp, sheets: remainingLocked };
      } else {
        delete nextMap[thkKey];
      }
      onChangeConfig({
        ...config,
        manualSheetLayouts: Object.keys(nextMap).length > 0 ? nextMap : undefined,
      });
    },
    [activeSheet, config, displayNesting.sheets, effectiveSheetIdx, onChangeConfig, selectedSheetIdx],
  );

  // Theo dõi phím Space (kéo khung nhìn) và phím Alt sống (bật tắt hít 45° và hít mép ngay khi đang kéo hoặc xoay)
  const scheduleFrameRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!isEditing2D) {
      spaceHeldRef.current = false;
      setIsSpaceHeld(false);
      return;
    }
    const isEditable = (node: EventTarget | null): boolean => {
      if (!(node instanceof HTMLElement)) return false;
      const tag = node.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isEditable(e.target)) {
        e.preventDefault();
        if (!spaceHeldRef.current) {
          spaceHeldRef.current = true;
          setIsSpaceHeld(true);
        }
        return;
      }
      if (e.key === 'Alt') {
        const st = interactionRef.current;
        if (st && (st.mode === 'rotate-parts' || st.mode === 'drag-parts')) {
          e.preventDefault();
          if (!st.altKey) {
            st.altKey = true;
            scheduleFrameRef.current();
          }
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeldRef.current = false;
        setIsSpaceHeld(false);
        return;
      }
      if (e.key === 'Alt') {
        const st = interactionRef.current;
        if (st && (st.mode === 'rotate-parts' || st.mode === 'drag-parts')) {
          e.preventDefault();
          if (st.altKey) {
            st.altKey = false;
            scheduleFrameRef.current();
          }
        }
      }
    };
    const onBlur = () => {
      spaceHeldRef.current = false;
      setIsSpaceHeld(false);
      const st = interactionRef.current;
      if (st && (st.mode === 'rotate-parts' || st.mode === 'drag-parts')) {
        st.altKey = false;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [isEditing2D]);

  // Xử lý bàn phím: khi đang chọn phôi trong Chỉnh sửa 2D thì 4 phím mũi tên đẩy tinh 1 mm (giữ Shift 10 mm);
  // ngược lại dùng 4 phím mũi tên đổi tấm. Hỗ trợ Ctrl+S, Ctrl+Z, Ctrl+Y, R, Escape.
  useEffect(() => {
    const isEditableOrModal = (node: EventTarget | null): boolean => {
      if (!(node instanceof HTMLElement)) return false;
      const tag = node.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (node.isContentEditable) return true;
      if (node.closest('[role="dialog"], [aria-modal="true"]')) return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableOrModal(e.target) || isEditableOrModal(document.activeElement)) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;

      if (editSession) {
        const mod = e.ctrlKey || e.metaKey;
        const lower = e.key.toLowerCase();
        if (mod && lower === 's') {
          e.preventDefault();
          handleSaveEdit2D();
          return;
        }
        if (mod && lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          cancelAndResetTransientPreview();
          setEditSession((prev) => (prev ? undoEditSession(prev) : null));
          return;
        }
        if ((mod && lower === 'y') || (mod && lower === 'z' && e.shiftKey)) {
          e.preventDefault();
          cancelAndResetTransientPreview();
          setEditSession((prev) => (prev ? redoEditSession(prev) : null));
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          if (interactionRef.current) {
            cancelAndResetTransientPreview();
            return;
          }
          if (sheetContextMenu) {
            setSheetContextMenu(null);
            return;
          }
          if (editSession.current.selectedUids.length > 0) {
            setEditSession((prev) => (prev ? setEditorSelection(prev, []) : null));
          } else if (editSession.undoStack.length === 0) {
            handleCancelEdit2D();
          }
          return;
        }

        const hasSelection = editSession.current.selectedUids.length > 0;
        if (hasSelection && !mod && !e.altKey) {
          if (lower === 'r') {
            e.preventDefault();
            handleRotateSelection(90);
            return;
          }
          if (
            e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight' ||
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown'
          ) {
            e.preventDefault();
            const step = e.shiftKey ? 10 : 1;
            const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
            const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0;
            handleNudgeSelection(dx, dy);
            return;
          }
        }
      }

      const total = displayNesting.sheets.length;
      if (total <= 1) return;
      if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      const isPrev = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
      const isNext = e.key === 'ArrowDown' || e.key === 'ArrowRight';
      if (!isPrev && !isNext) return;

      e.preventDefault();
      const next = isPrev
        ? Math.max(0, effectiveSheetIdx - 1)
        : Math.min(total - 1, effectiveSheetIdx + 1);
      selectSheetIndex(next);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cancelAndResetTransientPreview,
    displayNesting.sheets.length,
    editSession,
    effectiveSheetIdx,
    handleCancelEdit2D,
    handleNudgeSelection,
    handleRotateSelection,
    handleSaveEdit2D,
    selectSheetIndex,
    sheetContextMenu,
  ]);

  useEffect(() => {
    if (isSheetListCollapsed) return;
    const activeBtn = sheetCardRefs.current[effectiveSheetIdx];
    activeBtn?.scrollIntoView({ block: 'nearest' });
  }, [effectiveSheetIdx, isSheetListCollapsed]);

  const uniqueLsxList = useMemo(() => {
    const s = new Set<string>();
    batchItems.forEach((it) => {
      const code = (it.meta.lsx ?? defaultLsx).trim();
      if (code) s.add(code);
    });
    return Array.from(s);
  }, [batchItems, defaultLsx]);

  const uniqueThicknessList = useMemo(() => {
    const s = new Set<number>();
    batchItems.forEach((it) => s.add(it.params.thickness));
    return Array.from(s).sort((a, b) => a - b);
  }, [batchItems]);

  const filteredBatchItems = useMemo(
    () =>
      batchItems.filter((it) => {
        const code = (it.meta.lsx ?? defaultLsx).trim();
        if (filterLsx !== 'ALL') {
          if (filterLsx === '__EMPTY__' && code !== '') return false;
          if (filterLsx !== '__EMPTY__' && code !== filterLsx) return false;
        }
        if (filterThickness !== 'ALL') {
          if (Math.abs(it.params.thickness - Number(filterThickness)) > 1e-6) return false;
        }
        return true;
      }),
    [batchItems, defaultLsx, filterLsx, filterThickness],
  );

  const remnantEnabled = config.remnantCutEnabled !== false;
  const globalRotationMode = resolveNestingRotationMode(config);
  const activeRotationMode: NestingRotationMode =
    activeSheet?.effectiveRotationMode ?? globalRotationMode;
  const activeHasOverride = Boolean(activeSheet?.hasOrientationOverride);

  const stripManualLockForSheet = (
    currentMap: ManualSheetLayoutsByThicknessMap | undefined,
    sheet: NestedSheet | null,
  ): ManualSheetLayoutsByThicknessMap | undefined => {
    if (!currentMap || !sheet) return currentMap;
    const thkKey = makeThicknessSizeKey(sheet.thickness);
    const grp = currentMap[thkKey];
    if (!grp) return currentMap;
    const left = grp.sheets.filter((s) => s.groupIndex !== sheet.groupIndex);
    const nextMap: ManualSheetLayoutsByThicknessMap = { ...currentMap };
    if (left.length > 0) {
      nextMap[thkKey] = { ...grp, sheets: left };
    } else {
      delete nextMap[thkKey];
    }
    return Object.keys(nextMap).length > 0 ? nextMap : undefined;
  };

  const handleSelectSheetRotation = (sheetIdx: number, nextMode: NestingRotationMode) => {
    const targetSheet = displayNesting.sheets[sheetIdx] ?? activeSheet;
    if (sheetIdx !== selectedSheetIdx && !isEditing2D) {
      setSelectedSheetIdx(sheetIdx);
    }
    const targetKey = targetSheet
      ? (targetSheet.orientationKey ??
        makeSheetOrientationKey(targetSheet.thickness, targetSheet.groupIndex))
      : null;
    if (!targetKey) {
      onChangeConfig({
        ...config,
        rotationMode: nextMode,
        smartRotate: nextMode === 'smart',
        sheetOrientationOverrides: undefined,
      });
      return;
    }

    const nextOverrides: SheetOrientationOverridesMap = {
      ...(config.sheetOrientationOverrides ?? {}),
    };
    if (nextMode === globalRotationMode) {
      delete nextOverrides[targetKey];
    } else {
      nextOverrides[targetKey] = nextMode;
    }
    const hasEntries = Object.keys(nextOverrides).length > 0;
    onChangeConfig({
      ...config,
      sheetOrientationOverrides: hasEntries ? nextOverrides : undefined,
      manualSheetLayouts: stripManualLockForSheet(config.manualSheetLayouts, targetSheet),
    });
  };

  const handleApplyRotationToAllSheets = (sheetIdx: number) => {
    const targetSheet = displayNesting.sheets[sheetIdx] ?? activeSheet;
    const targetMode: NestingRotationMode =
      targetSheet?.effectiveRotationMode ?? globalRotationMode;
    if (sheetIdx !== selectedSheetIdx && !isEditing2D) {
      setSelectedSheetIdx(sheetIdx);
    }
    onChangeConfig({
      ...config,
      rotationMode: targetMode,
      smartRotate: targetMode === 'smart',
      sheetOrientationOverrides: undefined,
      manualSheetLayouts: undefined,
    });
  };

  const handleResetSheetRotationToGlobal = (sheetIdx: number) => {
    const targetSheet = displayNesting.sheets[sheetIdx] ?? activeSheet;
    if (sheetIdx !== selectedSheetIdx && !isEditing2D) {
      setSelectedSheetIdx(sheetIdx);
    }
    const targetKey = targetSheet
      ? (targetSheet.orientationKey ??
        makeSheetOrientationKey(targetSheet.thickness, targetSheet.groupIndex))
      : null;
    if (!targetKey || !config.sheetOrientationOverrides) return;
    const nextOverrides: SheetOrientationOverridesMap = {
      ...config.sheetOrientationOverrides,
    };
    delete nextOverrides[targetKey];
    const hasEntries = Object.keys(nextOverrides).length > 0;
    onChangeConfig({
      ...config,
      sheetOrientationOverrides: hasEntries ? nextOverrides : undefined,
    });
  };

  const handlePreviewSheetCncForIdx = (sheetIdx: number) => {
    const targetSheet = displayNesting.sheets[sheetIdx] ?? activeSheet;
    if (!targetSheet) return;
    if (sheetIdx !== selectedSheetIdx && !isEditing2D) {
      setSelectedSheetIdx(sheetIdx);
    }
    onDownloadSheetCnc(targetSheet);
  };

  const padX = 110;
  const padY = 95;
  const rawSheetL = activeSheet?.sheetLength ?? config.sheetLength;
  const rawSheetW = activeSheet?.sheetWidth ?? config.sheetWidth;
  const sheetL = Number.isFinite(rawSheetL) && rawSheetL >= 100 ? rawSheetL : 2440;
  const sheetW = Number.isFinite(rawSheetW) && rawSheetW >= 100 ? rawSheetW : 1220;
  const vbW = sheetL + 2 * padX;
  const vbH = sheetW + 2 * padY;
  const dimFont = Math.max(24, Math.min(48, vbW * 0.014));

  // Chuyển CAD (gốc 0,0 dưới-trái, Y hướng lên) -> SVG (Y hướng xuống)
  const mapPt = useCallback(
    (x: number, y: number) => ({
      x: x + padX,
      y: sheetW - y + padY,
    }),
    [padX, padY, sheetW],
  );

  const clientToSvgAndCad = useCallback(
    (clientX: number, clientY: number, svgEl: SVGSVGElement) => {
      const rect = svgEl.getBoundingClientRect();
      const scalePx = Math.min(
        Math.max(1, rect.width) / vbW,
        Math.max(1, rect.height) / vbH,
      );
      const renderedW = vbW * scalePx;
      const renderedH = vbH * scalePx;
      const offsetLeft = rect.left + (rect.width - renderedW) / 2;
      const offsetTop = rect.top + (rect.height - renderedH) / 2;
      const vx = (clientX - offsetLeft) / scalePx;
      const vy = (clientY - offsetTop) / scalePx;
      const sx = (vx - vbW / 2 - pan.x) / zoom + vbW / 2;
      const sy = (vy - vbH / 2 - pan.y) / zoom + vbH / 2;
      return {
        svg: { x: sx, y: sy },
        cad: { x: sx - padX, y: sheetW - (sy - padY) },
        scalePx,
      };
    },
    [padX, padY, pan.x, pan.y, sheetW, vbH, vbW, zoom],
  );

  const selectionGroupBBox = useMemo(() => {
    if (!activeDraftSheet || selectedEditUids.length === 0) return null;
    return computeSelectionGroupBBox(activeDraftSheet, selectedEditUids);
  }, [activeDraftSheet, selectedEditUids]);

  const startPanInteraction = (e: React.PointerEvent<SVGSVGElement>) => {
    interactionRef.current = {
      mode: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      latestClientX: e.clientX,
      latestClientY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      pointerId: e.pointerId,
      captured: false,
    };
  };

  const startRightDragRotate = (
    e: React.PointerEvent<Element>,
    targetUids: string[],
    draftSheet: EditorSheetDraft,
    startedOnPart: boolean,
  ) => {
    const svgEl = svgRef.current;
    if (!svgEl || targetUids.length === 0) return;
    const pivotCad = computeSelectionPivot(draftSheet, targetUids);
    if (!pivotCad) return;
    const pivotSvg = mapPt(pivotCad.x, pivotCad.y);
    const { cad } = clientToSvgAndCad(e.clientX, e.clientY, svgEl);
    const startAngleDeg = (Math.atan2(cad.y - pivotCad.y, cad.x - pivotCad.x) * 180) / Math.PI;
    const firstPart = draftSheet.parts.find((p) => p.placement.uid === targetUids[0]);
    const baseRotationDeg = firstPart ? firstPart.placement.rotationDeg : 0;

    interactionRef.current = {
      mode: 'rotate-parts',
      startClientX: e.clientX,
      startClientY: e.clientY,
      latestClientX: e.clientX,
      latestClientY: e.clientY,
      pivotCad,
      pivotSvg,
      startAngleDeg,
      baseRotationDeg,
      altKey: e.altKey,
      activated: false,
      startedOnPart,
      selectedUids: targetUids,
      lastRawDeltaDeg: 0,
      lastEval: null,
      pointerId: e.pointerId,
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (sheetContextMenu) setSheetContextMenu(null);
    if (e.button === 1 || (e.button === 0 && (!isEditing2D || spaceHeldRef.current))) {
      startPanInteraction(e);
      return;
    }
    if (!isEditing2D || !editSession || !activeDraftSheet) return;

    // Giữ chuột phải kéo (>= 5 px) trên vùng trống khi đã có phôi chọn -> xoay mượt quanh tâm cụm
    if (e.button === 2 && editSession.current.selectedUids.length > 0 && !spaceHeldRef.current) {
      startRightDragRotate(e, editSession.current.selectedUids, activeDraftSheet, false);
      return;
    }

    if (e.button !== 0) return;

    const { svg, cad } = clientToSvgAndCad(e.clientX, e.clientY, e.currentTarget);

    // Kéo chuột trái trên nền trống để quét khung chọn cụm nhiều phôi (60 FPS qua ref)
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    interactionRef.current = {
      mode: 'marquee',
      startCad: cad,
      startSvg: svg,
      latestClientX: e.clientX,
      latestClientY: e.clientY,
      additive,
      baseSelected: editSession.current.selectedUids,
      pointerId: e.pointerId,
    };
  };

  const handlePartPointerDown = (e: React.PointerEvent<SVGGElement>, partUid: string) => {
    if (sheetContextMenu) setSheetContextMenu(null);
    if (!isEditing2D || !editSession || !activeDraftSheet) return;
    if (e.button === 1 || spaceHeldRef.current) return;

    // Giữ chuột phải trên phôi -> nếu kéo >= 5 px xoay mượt bóng mờ; nếu thả tĩnh < 5 px mở menu thao tác phôi
    if (e.button === 2) {
      e.stopPropagation();
      const curSel = editSession.current.selectedUids;
      const targetUids = curSel.includes(partUid) ? curSel : [partUid];
      if (!curSel.includes(partUid)) {
        setEditSession(setEditorSelection(editSession, targetUids));
      }
      startRightDragRotate(e, targetUids, activeDraftSheet, true);
      return;
    }

    if (e.button !== 0) return;
    e.stopPropagation();

    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const curSel = editSession.current.selectedUids;
    let nextSel: string[];
    if (additive) {
      nextSel = curSel.includes(partUid)
        ? curSel.filter((id) => id !== partUid)
        : [...curSel, partUid];
      setEditSession(setEditorSelection(editSession, nextSel));
      return;
    } else if (curSel.includes(partUid)) {
      nextSel = curSel;
    } else {
      nextSel = [partUid];
      setEditSession(setEditorSelection(editSession, nextSel));
    }

    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const scalePx = Math.min(Math.max(1, rect.width) / vbW, Math.max(1, rect.height) / vbH);
    try {
      svgEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }

    interactionRef.current = {
      mode: 'drag-parts',
      startClientX: e.clientX,
      startClientY: e.clientY,
      latestClientX: e.clientX,
      latestClientY: e.clientY,
      selectedUids: nextSel,
      lastEval: null,
      altKey: e.altKey,
      pointerId: e.pointerId,
      moved: false,
      scalePx,
      zoomAtStart: zoom,
    };
  };

  const scheduleInteractionFrame = () => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      const st = interactionRef.current;
      const svgEl = svgRef.current;
      const curSession = editSessionRef.current;
      const curDraft = activeDraftSheetRef.current;
      if (!st || !svgEl) return;

      if (st.mode === 'pan') {
        const dx = st.latestClientX - st.startClientX;
        const dy = st.latestClientY - st.startClientY;
        const rect = svgEl.getBoundingClientRect();
        const unitsPerPx = Math.max(
          vbW / Math.max(1, rect.width),
          vbH / Math.max(1, rect.height),
        );
        const nextPanX = st.origPanX + dx * unitsPerPx;
        const nextPanY = st.origPanY + dy * unitsPerPx;
        if (viewportGroupRef.current) {
          viewportGroupRef.current.setAttribute(
            'transform',
            `translate(${vbW / 2 + nextPanX}, ${vbH / 2 + nextPanY}) scale(${zoom}) translate(${-vbW / 2}, ${-vbH / 2})`,
          );
        }
        return;
      }

      if (st.mode === 'drag-parts' && curDraft && curSession) {
        const screenDx = st.latestClientX - st.startClientX;
        const screenDy = st.latestClientY - st.startClientY;
        if (!st.moved && Math.hypot(screenDx, screenDy) < 3) return;
        st.moved = true;
        const cadDx = screenDx / (st.scalePx * st.zoomAtStart);
        const cadDy = -screenDy / (st.scalePx * st.zoomAtStart);
        const evalRes = evaluateCamductTranslation(
          curDraft,
          st.selectedUids,
          cadDx,
          cadDy,
          curSession.config,
          { disableSnap: st.altKey },
        );
        st.lastEval = evalRes;

        if (ghostOriginGroupRef.current) {
          ghostOriginGroupRef.current.setAttribute('visibility', 'visible');
        }
        const tf = `translate(${evalRes.dx}, ${-evalRes.dy})`;
        for (const uid of st.selectedUids) {
          const el = partGroupRefs.current[uid];
          if (el) el.setAttribute('transform', tf);
        }
        if (selectionOverlayRef.current) {
          selectionOverlayRef.current.setAttribute('transform', tf);
        }
        applyCamductContourPreviewState(st.selectedUids, evalRes.valid);
        return;
      }

      if (st.mode === 'rotate-parts' && curDraft && curSession) {
        const distPx = Math.hypot(
          st.latestClientX - st.startClientX,
          st.latestClientY - st.startClientY,
        );
        if (!st.activated) {
          if (distPx < 5) return;
          st.activated = true;
          suppressNextContextMenuRef.current = true;
          try {
            svgEl.setPointerCapture(st.pointerId);
          } catch {
            // Ignore
          }
        }

        const { cad, svg } = clientToSvgAndCad(st.latestClientX, st.latestClientY, svgEl);
        const curAngleDeg =
          (Math.atan2(cad.y - st.pivotCad.y, cad.x - st.pivotCad.x) * 180) / Math.PI;
        let rawDelta = curAngleDeg - st.startAngleDeg;
        while (rawDelta - st.lastRawDeltaDeg > 180) rawDelta -= 360;
        while (rawDelta - st.lastRawDeltaDeg < -180) rawDelta += 360;
        st.lastRawDeltaDeg = rawDelta;

        const evalRes = evaluateCamductRotation(
          curDraft,
          st.selectedUids,
          rawDelta,
          curSession.config,
          {
            pivot: st.pivotCad,
            disableSnap: st.altKey,
          },
        );
        st.lastEval = evalRes;

        if (ghostOriginGroupRef.current) {
          ghostOriginGroupRef.current.setAttribute('visibility', 'visible');
        }
        // Đặt translate(microDx, -microDy) bên ngoài rotate(-deltaDeg pivotSvg) để khớp tuyệt đối tọa độ chốt 0 giật
        const rotPart = `rotate(${-evalRes.deltaDeg} ${st.pivotSvg.x} ${st.pivotSvg.y})`;
        const tf =
          evalRes.microDx !== 0 || evalRes.microDy !== 0
            ? `translate(${evalRes.microDx}, ${-evalRes.microDy}) ${rotPart}`
            : rotPart;
        for (const uid of st.selectedUids) {
          const el = partGroupRefs.current[uid];
          if (el) el.setAttribute('transform', tf);
        }
        if (selectionOverlayRef.current) {
          selectionOverlayRef.current.setAttribute('transform', tf);
        }
        applyCamductContourPreviewState(st.selectedUids, evalRes.valid);

        const hudColor = evalRes.valid ? '#22c55e' : '#ef4444';
        if (rotateHudGroupRef.current) {
          rotateHudGroupRef.current.setAttribute('visibility', 'visible');
        }
        if (rotateHudPivotRef.current) {
          rotateHudPivotRef.current.setAttribute('cx', String(st.pivotSvg.x));
          rotateHudPivotRef.current.setAttribute('cy', String(st.pivotSvg.y));
          rotateHudPivotRef.current.setAttribute('fill', hudColor);
        }
        if (rotateHudLineRef.current) {
          rotateHudLineRef.current.setAttribute('x1', String(st.pivotSvg.x));
          rotateHudLineRef.current.setAttribute('y1', String(st.pivotSvg.y));
          rotateHudLineRef.current.setAttribute('x2', String(svg.x));
          rotateHudLineRef.current.setAttribute('y2', String(svg.y));
          rotateHudLineRef.current.setAttribute('stroke', hudColor);
        }
        if (rotateHudTextRef.current && rotateHudBadgeRectRef.current) {
          const degStr = formatCleanNumber(evalRes.targetAbsDeg, 1);
          const suffix = !evalRes.valid
            ? evalRes.outOfBounds
              ? ' · Ngoài khổ'
              : ' · Đè phôi'
            : evalRes.snapped
              ? ' · Hít'
              : st.altKey
                ? ' · Tự do'
                : '';
          const label = `${degStr}°${suffix}`;
          const hudFont = Math.max(20, Math.min(40, vbW * 0.013));
          const padH = hudFont * 0.55;
          const badgeW = Math.max(hudFont * 3.4, label.length * hudFont * 0.62 + padH * 2);
          const badgeH = hudFont * 1.65;
          const bx = Math.max(padX, Math.min(padX + sheetL - badgeW, svg.x + hudFont * 0.6));
          const by = Math.max(padY, Math.min(padY + sheetW - badgeH, svg.y - badgeH - hudFont * 0.4));
          rotateHudBadgeRectRef.current.setAttribute('x', String(bx));
          rotateHudBadgeRectRef.current.setAttribute('y', String(by));
          rotateHudBadgeRectRef.current.setAttribute('width', String(badgeW));
          rotateHudBadgeRectRef.current.setAttribute('height', String(badgeH));
          rotateHudBadgeRectRef.current.setAttribute('stroke', hudColor);
          rotateHudTextRef.current.setAttribute('x', String(bx + badgeW / 2));
          rotateHudTextRef.current.setAttribute('y', String(by + badgeH * 0.68));
          rotateHudTextRef.current.setAttribute('font-size', String(hudFont));
          rotateHudTextRef.current.setAttribute('fill', hudColor);
          rotateHudTextRef.current.textContent = label;
        }
        return;
      }

      if (st.mode === 'marquee' && marqueeRectRef.current) {
        const { svg } = clientToSvgAndCad(st.latestClientX, st.latestClientY, svgEl);
        const x = Math.min(st.startSvg.x, svg.x);
        const y = Math.min(st.startSvg.y, svg.y);
        const w = Math.abs(svg.x - st.startSvg.x);
        const h = Math.abs(svg.y - st.startSvg.y);
        marqueeRectRef.current.setAttribute('x', String(x));
        marqueeRectRef.current.setAttribute('y', String(y));
        marqueeRectRef.current.setAttribute('width', String(w));
        marqueeRectRef.current.setAttribute('height', String(h));
        marqueeRectRef.current.setAttribute('visibility', w > 2 || h > 2 ? 'visible' : 'hidden');
      }
    });
  };
  scheduleFrameRef.current = scheduleInteractionFrame;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const st = interactionRef.current;
    if (!st) return;

    if (st.mode === 'pan') {
      st.latestClientX = e.clientX;
      st.latestClientY = e.clientY;
      const dx = e.clientX - st.startClientX;
      const dy = e.clientY - st.startClientY;
      if (!st.captured && Math.hypot(dx, dy) >= 4) {
        st.captured = true;
        setIsPanning(true);
        try {
          e.currentTarget.setPointerCapture(st.pointerId);
        } catch {
          // Ignore
        }
      }
      if (st.captured) {
        scheduleInteractionFrame();
      }
      return;
    }

    st.latestClientX = e.clientX;
    st.latestClientY = e.clientY;
    if (st.mode === 'rotate-parts' || st.mode === 'drag-parts') {
      st.altKey = e.altKey;
    }
    scheduleInteractionFrame();
  };

  const handlePointerCancel = () => {
    cancelAndResetTransientPreview();
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const st = interactionRef.current;
    if (!st) return;

    if (st.mode === 'pan') {
      const captured = st.captured;
      const dx = e.clientX - st.startClientX;
      const dy = e.clientY - st.startClientY;
      const origPanX = st.origPanX;
      const origPanY = st.origPanY;
      cancelAndResetTransientPreview();
      if (captured) {
        const rect = e.currentTarget.getBoundingClientRect();
        const unitsPerPx = Math.max(
          vbW / Math.max(1, rect.width),
          vbH / Math.max(1, rect.height),
        );
        setPan({
          x: origPanX + dx * unitsPerPx,
          y: origPanY + dy * unitsPerPx,
        });
      }
      return;
    }

    const curSession = editSessionRef.current;
    const curDraft = activeDraftSheetRef.current;

    if (st.mode === 'drag-parts' && curSession && curDraft) {
      const moved = st.moved;
      const selectedUids = st.selectedUids;
      const screenDx = e.clientX - st.startClientX;
      const screenDy = e.clientY - st.startClientY;
      const cadDx = screenDx / (st.scalePx * st.zoomAtStart);
      const cadDy = -screenDy / (st.scalePx * st.zoomAtStart);
      const disableSnap = e.altKey;
      cancelAndResetTransientPreview();
      if (moved) {
        const finalEval = evaluateCamductTranslation(
          curDraft,
          selectedUids,
          cadDx,
          cadDy,
          curSession.config,
          { disableSnap },
        );
        if (finalEval.valid) {
          const res = commitCamductTranslationInSession(
            curSession,
            selectedUids,
            finalEval.dx,
            finalEval.dy,
          );
          if (res.ok) {
            setEditSession(res.session);
            setEditorNotice(null);
          } else if (res.reason) {
            showNotice('info', res.reason);
          }
        } else {
          showNotice(
            'error',
            finalEval.outOfBounds
              ? 'Vị trí thả vượt khổ tôn, đã trả phôi về vị trí gốc.'
              : 'Vị trí thả đè phôi hoặc chưa đủ khe cắt, đã trả phôi về vị trí gốc.',
          );
        }
      }
      return;
    }

    if (st.mode === 'rotate-parts' && curSession && curDraft) {
      const activated = st.activated;
      const selectedUids = st.selectedUids;
      const pivotCad = st.pivotCad;
      const startAngleDeg = st.startAngleDeg;
      const lastRawDeltaDeg = st.lastRawDeltaDeg;
      const disableSnap = e.altKey;
      cancelAndResetTransientPreview();
      if (activated) {
        const { cad } = clientToSvgAndCad(e.clientX, e.clientY, e.currentTarget);
        const curAngleDeg =
          (Math.atan2(cad.y - pivotCad.y, cad.x - pivotCad.x) * 180) / Math.PI;
        let rawDelta = curAngleDeg - startAngleDeg;
        while (rawDelta - lastRawDeltaDeg > 180) rawDelta -= 360;
        while (rawDelta - lastRawDeltaDeg < -180) rawDelta += 360;
        const finalEval = evaluateCamductRotation(
          curDraft,
          selectedUids,
          rawDelta,
          curSession.config,
          { pivot: pivotCad, disableSnap },
        );
        if (finalEval.valid) {
          if (Math.abs(finalEval.deltaDeg) >= 0.05) {
            const res = commitCamductRotationInSession(
              curSession,
              selectedUids,
              finalEval.deltaDeg,
              pivotCad,
            );
            if (res.ok) {
              setEditSession(res.session);
              setEditorNotice(null);
            } else if (res.reason) {
              showNotice('info', res.reason);
            }
          }
        } else {
          showNotice(
            'error',
            finalEval.outOfBounds
              ? 'Góc xoay vượt khổ tôn, đã trả phôi về vị trí gốc.'
              : 'Góc xoay đè phôi hoặc chưa đủ khe cắt, đã trả phôi về vị trí gốc.',
          );
        }
      }
      return;
    }

    cancelAndResetTransientPreview();

    if (st.mode === 'marquee' && curSession && curDraft) {
      const { cad } = clientToSvgAndCad(e.clientX, e.clientY, e.currentTarget);
      if (Math.hypot(cad.x - st.startCad.x, cad.y - st.startCad.y) < 3) {
        if (!st.additive) {
          setEditSession(setEditorSelection(curSession, []));
        }
      } else {
        const hits = selectPartsInMarquee(
          curDraft,
          st.startCad.x,
          st.startCad.y,
          cad.x,
          cad.y,
        );
        const merged = st.additive
          ? Array.from(new Set([...st.baseSelected, ...hits]))
          : hits;
        setEditSession(setEditorSelection(curSession, merged));
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    const nextZ = Math.max(0.4, Math.min(12, zoom * factor));
    const rect = e.currentTarget.getBoundingClientRect();
    const unitsPerPx = Math.max(
      vbW / Math.max(1, rect.width),
      vbH / Math.max(1, rect.height),
    );
    const cx = (e.clientX - (rect.left + rect.width / 2)) * unitsPerPx;
    const cy = (e.clientY - (rect.top + rect.height / 2)) * unitsPerPx;
    const ratio = nextZ / zoom;
    setZoom(nextZ);
    setPan({
      x: cx - (cx - pan.x) * ratio,
      y: cy - (cy - pan.y) * ratio,
    });
  };

  const totalUsedSheets = displayNesting.sheets.length;
  const nonEmptySheetCount = useMemo(
    () =>
      displayNesting.sheets.filter((sh) => !(sh.isStagingSheet && sh.placements.length === 0))
        .length,
    [displayNesting.sheets],
  );
  const avgUtilAll = useMemo(() => {
    const activeSheets = displayNesting.sheets.filter(
      (sh) => !(sh.isStagingSheet && sh.placements.length === 0),
    );
    if (activeSheets.length === 0) return 0;
    const sumUsed = activeSheets.reduce((s, sh) => s + sh.usedAreaMm2, 0);
    const sumTot = activeSheets.reduce((s, sh) => s + sh.totalAreaMm2, 0);
    return sumTot > 0 ? Number(((sumUsed / sumTot) * 100).toFixed(1)) : 0;
  }, [displayNesting.sheets]);

  const displaySheetWidth = activeSheet?.sheetWidth ?? config.sheetWidth;
  const displaySheetLength = activeSheet?.sheetLength ?? config.sheetLength;

  const handleUpdateSheetSize = (nextW: number, nextL: number) => {
    const safeW = Math.max(200, nextW);
    const safeL = Math.max(500, nextL);
    const nextOverridesByThk: SheetSizeOverridesByThicknessMap = {
      ...(config.sheetSizeOverridesByThickness ?? {}),
    };
    const affectedThkKeys: string[] = [];
    if (activeSheet) {
      const k = makeThicknessSizeKey(activeSheet.thickness);
      nextOverridesByThk[k] = {
        sheetWidth: safeW,
        sheetLength: safeL,
      };
      affectedThkKeys.push(k);
    } else if (nesting.groupSummaries.length === 1) {
      const k = makeThicknessSizeKey(nesting.groupSummaries[0].thickness);
      nextOverridesByThk[k] = {
        sheetWidth: safeW,
        sheetLength: safeL,
      };
      affectedThkKeys.push(k);
    } else if (Object.keys(nextOverridesByThk).length > 0) {
      for (const key of Object.keys(nextOverridesByThk)) {
        nextOverridesByThk[key] = { sheetWidth: safeW, sheetLength: safeL };
        affectedThkKeys.push(key);
      }
    } else if (uniqueThicknessList.length === 1) {
      const k = makeThicknessSizeKey(uniqueThicknessList[0]);
      nextOverridesByThk[k] = {
        sheetWidth: safeW,
        sheetLength: safeL,
      };
      affectedThkKeys.push(k);
    }
    const hasSizeOverrides = Object.keys(nextOverridesByThk).length > 0;

    let nextManualLayouts = config.manualSheetLayouts;
    if (nextManualLayouts && affectedThkKeys.length > 0) {
      const copy = { ...nextManualLayouts };
      for (const k of affectedThkKeys) delete copy[k];
      nextManualLayouts = Object.keys(copy).length > 0 ? copy : undefined;
    }

    if (safeL >= 6000) {
      const prevFlatW =
        config.sheetLength < 6000 ? config.sheetWidth : config.flatSheetWidth;
      const prevFlatL =
        config.sheetLength < 6000 ? config.sheetLength : config.flatSheetLength;
      onChangeConfig({
        ...config,
        sheetWidth: safeW,
        sheetLength: safeL,
        coilSheetWidth: safeW,
        ...(prevFlatW ? { flatSheetWidth: prevFlatW } : {}),
        ...(prevFlatL ? { flatSheetLength: prevFlatL } : {}),
        sheetSizeOverridesByThickness: hasSizeOverrides ? nextOverridesByThk : undefined,
        manualSheetLayouts: nextManualLayouts,
      });
    } else {
      const prevCoilW =
        config.sheetLength >= 6000 ? config.sheetWidth : config.coilSheetWidth;
      onChangeConfig({
        ...config,
        sheetWidth: safeW,
        sheetLength: safeL,
        flatSheetWidth: safeW,
        flatSheetLength: safeL,
        ...(prevCoilW ? { coilSheetWidth: prevCoilW } : {}),
        sheetSizeOverridesByThickness: hasSizeOverrides ? nextOverridesByThk : undefined,
        manualSheetLayouts: nextManualLayouts,
      });
    }
  };

  return (
    <div
      ref={rootContainerRef}
      className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#0B0E14] text-slate-100"
    >
      {/* Thanh 1: Khổ tôn & Chiến lược cắt — tự động ẩn khi bật Chỉnh sửa 2D để mở rộng tối đa khung vẽ */}
      {!isEditing2D && (
      <div className="flex shrink-0 flex-nowrap items-center justify-start gap-2 overflow-x-auto border-b border-slate-800 bg-[#111720] px-3 py-1.5 text-xs">
        <div className="flex shrink-0 items-center gap-2">
          {/* Preset khổ tôn */}
          <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-700/90 bg-[#0B0E14] p-0.5">
            {sheetPresets.map((preset) => {
              const active =
                Math.abs(displaySheetWidth - preset.sheetWidth) < 0.5 &&
                Math.abs(displaySheetLength - preset.sheetLength) < 0.5;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleUpdateSheetSize(preset.sheetWidth, preset.sheetLength)}
                  className={`whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium tabular-nums transition-colors ${
                    active
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Nhập tự do Rộng × Dài — luôn đồng bộ theo khổ thực của tấm đang mở */}
          <div className="flex shrink-0 items-center gap-1 text-[11px] text-slate-300">
            <span>Khổ:</span>
            <NumericDraftInput
              value={displaySheetWidth}
              min={200}
              max={4000}
              ariaLabel="Bề rộng khổ tôn"
              onCommit={(v) => v !== null && handleUpdateSheetSize(v, displaySheetLength)}
              className="w-16 rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-1 text-center font-medium tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
            <span className="text-slate-500">×</span>
            <NumericDraftInput
              value={displaySheetLength}
              min={500}
              max={15000}
              ariaLabel="Chiều dài khổ tôn"
              onCommit={(v) => v !== null && handleUpdateSheetSize(displaySheetWidth, v)}
              className="w-20 rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-1 text-center font-medium tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
          </div>

          {/* Khe hở giữa các phôi (mép tôn tự khóa 0 mm theo máy cắt Bodor tự dò mép) */}
          <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-slate-300">
            <span>Khe:</span>
            <NumericDraftInput
              value={config.gap}
              min={0}
              max={50}
              ariaLabel="Khe hở giữa các phôi"
              onCommit={(v) => v !== null && onChangeConfig({ ...config, gap: Math.max(0, v) })}
              className="w-11 rounded border border-slate-700 bg-[#0B0E14] px-1 py-1 text-center font-semibold tabular-nums text-white focus:border-sky-400 focus:outline-none"
            />
            <span className="text-slate-400">mm</span>
          </div>

          <span className="h-4 w-px shrink-0 bg-slate-700/90" aria-hidden="true" />

          {/* Công tắc Cắt trùng đường & Tách tôn thừa nằm liền ngay sau ô Khe */}
          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, coEdge: !config.coEdge })}
            title="Xếp sát 0 mm cho thanh thẳng và tự khử trùng đoạn biên chung để máy laser chỉ cắt 1 lần"
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              config.coEdge
                ? 'border-emerald-500/70 bg-emerald-950/60 text-emerald-200'
                : 'border-slate-700 bg-slate-800/90 text-slate-300 hover:bg-slate-700 hover:text-white'
            }`}
          >
            <Scissors className="h-3 w-3" aria-hidden="true" />
            <span>Cắt Trùng Đường (0 mm)</span>
          </button>

          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, remnantCutEnabled: !remnantEnabled })}
            title="Tự động tạo đường cắt thẳng vuông góc tách mảng tôn thừa đạt chuẩn tái sử dụng (không cắt đè 4 mép ngoài tấm tôn)"
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              remnantEnabled
                ? 'border-teal-400/75 bg-teal-950/60 text-teal-200 shadow-xs'
                : 'border-slate-700 bg-slate-800/90 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
            }`}
          >
            <Crop className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tách tôn thừa: {remnantEnabled ? 'BẬT' : 'TẮT'}</span>
          </button>
        </div>
      </div>
      )}

      {/* Khu vực chính 3 cột: Trái = Danh sách tấm | Giữa = Tấm tôn Nesting | Phải = Phạm vi Trải tấm & Xuất file */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Cột dọc bên trái: Danh sách tấm kiểu Rebuild CNC (rộng 232px, thu gọn 40px) */}
        {isSheetListCollapsed ? (
          <aside
            aria-label="Danh sách tấm đang thu gọn"
            className="flex h-full min-h-0 w-10 shrink-0 flex-col items-center justify-between overflow-hidden border-r border-slate-800 bg-[#131922] py-2 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setIsSheetListCollapsed(false)}
              aria-expanded={false}
              aria-label="Mở danh sách tấm"
              title="Mở danh sách tấm"
              className="rounded-md border border-slate-700 bg-[#0E131B] p-1.5 text-slate-200 transition-colors hover:border-sky-500/60 hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                disabled={effectiveSheetIdx <= 0}
                onClick={() => selectSheetIndex(Math.max(0, effectiveSheetIdx - 1))}
                aria-label="Tấm trước"
                title="Tấm trước (Mũi tên lên hoặc trái)"
                className="rounded border border-slate-700 bg-[#0E131B] p-1 text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-35"
              >
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <div
                aria-live="polite"
                className="flex flex-col items-center leading-tight text-slate-300 tabular-nums"
              >
                <span className="font-bold text-sky-300">
                  {totalUsedSheets > 0 ? effectiveSheetIdx + 1 : 0}
                </span>
                <span className="text-[9.5px] text-slate-500">của</span>
                <span className="font-semibold text-slate-300">{totalUsedSheets}</span>
              </div>
              <button
                type="button"
                disabled={effectiveSheetIdx >= totalUsedSheets - 1}
                onClick={() => selectSheetIndex(Math.min(totalUsedSheets - 1, effectiveSheetIdx + 1))}
                aria-label="Tấm sau"
                title="Tấm sau (Mũi tên xuống hoặc phải)"
                className="rounded border border-slate-700 bg-[#0E131B] p-1 text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-35"
              >
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <Layers className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          </aside>
        ) : (
          <aside
            aria-label="Danh sách tấm"
            className="flex h-full min-h-0 w-[232px] shrink-0 flex-col overflow-hidden border-r border-slate-800 bg-[#131922] text-xs"
          >
            {/* Đầu cột: Tiêu đề + Nút thu gọn + Tóm tắt theo từng nhóm độ dày */}
            <div className="shrink-0 space-y-2 border-b border-slate-800 bg-[#0E131B] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 text-[11.5px] font-semibold text-slate-100">
                  <Layers className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
                  <span className="truncate">Danh sách tấm</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSheetListCollapsed(true)}
                  aria-expanded={true}
                  aria-label="Thu gọn danh sách tấm"
                  title="Thu gọn danh sách tấm"
                  className="shrink-0 rounded border border-slate-700/90 bg-[#131922] p-1 text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              {displayNesting.groupSummaries.length > 0 && (
                <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
                  {displayNesting.groupSummaries.map((grp) => {
                    const grpW = grp.sheetWidth ?? config.sheetWidth;
                    const grpL = grp.sheetLength ?? config.sheetLength;
                    const isCoilGrp = Boolean(grp.isCoilMode);
                    const totalCoilM = ((grp.totalCoilLengthMm ?? 0) / 1000).toFixed(2);
                    return (
                      <div
                        key={`thk-${grp.thickness}`}
                        className={`rounded-md border px-2 py-1.5 text-[10.5px] leading-snug ${
                          isCoilGrp
                            ? 'border-amber-500/45 bg-amber-950/35 text-amber-100'
                            : 'border-slate-700/80 bg-[#0B0E14] text-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 font-semibold">
                          <span className="truncate">
                            {isCoilGrp ? 'Tôn cuộn' : 'Tôn tấm'} · Dày {formatCleanNumber(grp.thickness)} mm
                          </span>
                          <span className="shrink-0 tabular-nums text-white">
                            {grp.sheetCount} tấm
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] opacity-90 tabular-nums">
                          <span className="truncate">
                            {formatCleanNumber(grpW)}×{formatCleanNumber(grpL)} mm
                          </span>
                          <span className="shrink-0 font-medium">
                            {isCoilGrp
                              ? `Tổng ${totalCoilM} m · ${grp.avgUtilizationPct}%`
                              : `Hiệu suất ${grp.avgUtilizationPct}%`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Thân cột: Thẻ dọc gọn từng tấm kiểu Rebuild CNC */}
            <div
              role="listbox"
              aria-label="Danh sách tấm tôn"
              className="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5 scroll-py-2"
            >
              {displayNesting.sheets.length === 0 ? (
                <div className="rounded-md border border-slate-800 bg-[#0E131B] p-2.5 text-center text-[11px] text-slate-400">
                  Chưa có tấm tôn nào.
                </div>
              ) : (
                displayNesting.sheets.map((sh, idx) => {
                  const active = idx === effectiveSheetIdx;
                  const shMode = sh.effectiveRotationMode ?? globalRotationMode;
                  const shCoilCut =
                    sh.isCoilMode && sh.effectiveCutLengthMm && sh.effectiveCutLengthMm > 0
                      ? sh.effectiveCutLengthMm
                      : null;
                  const prevSheet = idx > 0 ? displayNesting.sheets[idx - 1] : null;
                  const showGroupDivider =
                    displayNesting.groupSummaries.length > 1 &&
                    (!prevSheet || Math.abs(prevSheet.thickness - sh.thickness) > 1e-6);
                  const utilColorClass =
                    sh.utilizationPct >= 85
                      ? 'text-emerald-300'
                      : sh.utilizationPct >= 65
                        ? 'text-amber-200'
                        : 'text-slate-300';

                  const shGapCount = gapSummariesBySheet[idx]?.gapPartCount ?? 0;
                  const isStaging = Boolean(sh.isStagingSheet);
                  const isStagingWithParts = isStaging && sh.placements.length > 0;

                  return (
                    <React.Fragment key={`${sh.thickness}-${sh.sheetIndex}-${isStaging ? 'st' : 'std'}`}>
                      {showGroupDivider && (
                        <div className="px-1.5 pb-0.5 pt-1.5 text-[10px] font-semibold tracking-wide text-slate-400">
                          {sh.isCoilMode ? 'Tôn cuộn' : 'Tôn tấm'} · Dày {formatCleanNumber(sh.thickness)} mm
                        </div>
                      )}
                      <button
                        ref={(el) => {
                          sheetCardRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => selectSheetIndex(idx)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (isEditing2D) return;
                          setSheetContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            mode: 'sheet',
                            sheetIdx: idx,
                          });
                        }}
                        title={
                          isStaging
                            ? isStagingWithParts
                              ? `Tấm chờ đang chứa ${sh.placements.length} chi tiết, sẽ giữ thành tấm chính thức khi bấm Lưu chỉnh sửa`
                              : 'Tấm chờ trống cuối nhóm độ dày, tự xóa gọn khi bấm Lưu chỉnh sửa nếu còn 0 phôi'
                            : sh.isManualEdited
                              ? `Tấm #${sh.sheetIndex} đang khóa bố trí tay từ Chỉnh sửa 2D (chuột phải để mở tùy chọn)`
                              : sh.hasOrientationOverride
                                ? `Tấm #${sh.sheetIndex} đang xoay riêng (${ROTATION_SHORT_LABEL[shMode]}) — chuột phải để đổi`
                                : `Tấm #${sh.sheetIndex} · ${sh.isCoilMode ? 'Tôn cuộn' : 'Tôn tấm'} · Chuột phải để xoay riêng hoặc mở Chỉnh sửa 2D`
                        }
                        className={`w-full rounded-md border px-2 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                          isStaging
                            ? active
                              ? 'border-dashed border-violet-400/95 border-l-2 border-l-violet-400 bg-violet-500/15 text-white shadow-xs'
                              : 'border-dashed border-violet-500/50 bg-violet-950/20 text-slate-200 hover:border-violet-400/80 hover:bg-violet-950/35 hover:text-white'
                            : active
                              ? sh.isManualEdited
                                ? 'border-emerald-400/90 border-l-2 border-l-emerald-400 bg-emerald-500/15 text-white shadow-xs'
                                : sh.hasOrientationOverride
                                  ? 'border-amber-400/90 border-l-2 border-l-amber-400 bg-amber-500/15 text-white shadow-xs'
                                  : 'border-sky-400/80 border-l-2 border-l-sky-400 bg-sky-500/15 text-white shadow-xs'
                              : sh.isManualEdited
                                ? 'border-emerald-500/50 bg-emerald-950/25 text-slate-200 hover:border-emerald-400/80 hover:bg-emerald-950/40 hover:text-white'
                                : sh.hasOrientationOverride
                                  ? 'border-amber-500/55 bg-amber-950/25 text-slate-200 hover:border-amber-400/80 hover:bg-amber-950/40 hover:text-white'
                                  : 'border-slate-800 bg-[#0E131B] text-slate-300 hover:border-slate-700 hover:bg-slate-800/75 hover:text-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {isStaging ? (
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${isStagingWithParts ? 'bg-emerald-400' : 'bg-violet-400'}`}
                                aria-hidden="true"
                              />
                            ) : sh.isManualEdited ? (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                                aria-hidden="true"
                              />
                            ) : (
                              sh.hasOrientationOverride && (
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                                  aria-hidden="true"
                                />
                              )
                            )}
                            <span className="shrink-0 whitespace-nowrap text-[11.5px] font-semibold">
                              {isStaging ? 'Tấm chờ' : `Tấm #${sh.sheetIndex}`}
                            </span>
                            {isStaging ? (
                              <span
                                className={`shrink-0 whitespace-nowrap rounded px-1 py-0.5 text-[9.5px] font-semibold leading-none ring-1 ${
                                  isStagingWithParts
                                    ? 'bg-emerald-500/25 text-emerald-200 ring-emerald-400/55'
                                    : 'bg-violet-500/25 text-violet-200 ring-violet-400/55'
                                }`}
                              >
                                {isStagingWithParts ? 'Sẽ lưu' : 'Trống'}
                              </span>
                            ) : sh.isManualEdited ? (
                              <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/25 px-1 py-0.5 text-[9.5px] font-semibold leading-none text-emerald-200 ring-1 ring-emerald-400/55">
                                Sửa tay
                              </span>
                            ) : (
                              sh.hasOrientationOverride && (
                                <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/25 px-1 py-0.5 text-[9.5px] font-semibold leading-none text-amber-200 ring-1 ring-amber-400/55">
                                  Xoay riêng
                                </span>
                              )
                            )}
                          </div>
                          <span className={`shrink-0 text-[11px] font-semibold tabular-nums ${utilColorClass}`}>
                            {sh.utilizationPct}%
                          </span>
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-1.5 text-[10px] tabular-nums">
                          <span className="min-w-0 truncate text-slate-300">
                            {shCoilCut
                              ? `Cắt thực ${formatCleanNumber(shCoilCut)} mm`
                              : `${sh.placements.length} chi tiết`}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {shGapCount > 0 && (
                              <span
                                title={`${isStaging ? 'Tấm chờ' : `Tấm #${sh.sheetIndex}`} có ${shGapCount} thanh đứng gắn Gap giữ phôi 0.8 mm`}
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-rose-500/25 px-1 py-0.5 text-[9.5px] font-semibold leading-none text-[#fb7185] ring-1 ring-rose-400/55"
                              >
                                Gap {shGapCount}
                              </span>
                            )}
                            {isStaging ? (
                              <span className="shrink-0 whitespace-nowrap rounded bg-violet-500/20 px-1.5 py-0.2 font-medium text-violet-200 ring-1 ring-violet-400/45">
                                {formatCleanNumber(sh.sheetWidth)}×{formatCleanNumber(sh.sheetLength)}
                              </span>
                            ) : sh.isManualEdited ? (
                              <span className="shrink-0 whitespace-nowrap rounded bg-emerald-500/20 px-1.5 py-0.2 font-medium text-emerald-200 ring-1 ring-emerald-400/45">
                                Bố trí tay
                              </span>
                            ) : sh.hasOrientationOverride ? (
                              <span className="shrink-0 whitespace-nowrap rounded bg-amber-500/20 px-1.5 py-0.2 font-medium text-amber-200 ring-1 ring-amber-400/45">
                                {ROTATION_SHORT_LABEL[shMode]}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </button>
                    </React.Fragment>
                  );
                })
              )}
            </div>

            {/* Chân cột: Bộ đếm N của M + gợi ý 4 phím mũi tên */}
            <div className="flex min-h-[30px] shrink-0 items-center justify-between gap-2 border-t border-slate-800 bg-[#0E131B] px-2.5 py-1.5 text-[11px] leading-normal text-slate-300">
              <span aria-live="polite" className="min-w-0 whitespace-nowrap font-semibold text-slate-100 tabular-nums">
                {totalUsedSheets > 0 ? `${effectiveSheetIdx + 1} của ${totalUsedSheets}` : '0 của 0'}
              </span>
              <span className="shrink-0 whitespace-nowrap text-[10px] text-slate-400">
                {isEditing2D && selectedEditUids.length > 0 ? '↑ ↓ ← → đẩy 1 mm' : '↑ ↓ ← → đổi tấm'}
              </span>
            </div>
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#0D1117]">
          {/* Cảnh báo đỏ phôi vượt khổ tôn + nút 1-click Tự chia chiều L */}
          {nesting.oversizeAlerts.length > 0 && (
            <div className="shrink-0 border-b border-red-800/80 bg-red-950/85 px-3 py-2 text-xs text-red-100">
              <div className="flex items-center gap-2 font-semibold text-red-200">
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
                <span>
                  Phát hiện {nesting.oversizeAlerts.length} mục vượt khổ tôn ({formatCleanNumber(displaySheetWidth)} ×{' '}
                  {formatCleanNumber(displaySheetLength)} mm):
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {nesting.oversizeAlerts.map((alert) => {
                  const isRect = alert.flangeType !== 'vanh-v-tron';
                  return (
                    <div
                      key={alert.itemId}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-red-700/80 bg-red-900/50 px-2.5 py-1.5"
                    >
                      <span>
                        <strong>{alert.itemNo ? `Mục ${alert.itemNo}` : alert.partLabel}</strong>: dài{' '}
                        <strong className="text-white">{formatCleanNumber(alert.barLength)} mm</strong> &gt; dài hữu dụng{' '}
                        {formatCleanNumber(alert.usableSheetLength)} mm
                      </span>
                      {isRect ? (
                        <button
                          type="button"
                          onClick={() => onAutoSplitOversize(alert)}
                          className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 shadow-xs hover:bg-amber-400"
                        >
                          <SplitSquareHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                          Tự chia chiều L theo khổ tôn (Chia {alert.recommendedSplits})
                        </button>
                      ) : (
                        <span className="text-[11px] text-amber-200">
                          → Tăng số mảnh chia Lego (2, 3 hoặc 4 mảnh) ở mục này
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Thanh 2 trên bản vẽ: chế độ Xem siêu gọn 1 dòng (tùy chọn xoay nằm ở menu chuột phải từng tấm), hoặc 1 tầng gọn duy nhất (<= 44 px) khi mở Chỉnh sửa 2D */}
          {!isEditing2D ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-b border-slate-800 bg-[#0E131B] px-3 py-1.5 text-[11px]">
              {/* Trái: Bộ chuyển tấm trước sau + nút Chỉnh sửa 2D + trạng thái đặc biệt */}
              <div className="flex shrink-0 items-center gap-1.5">
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={effectiveSheetIdx <= 0}
                    onClick={() => selectSheetIndex(Math.max(0, effectiveSheetIdx - 1))}
                    aria-label="Tấm trước"
                    title="Tấm trước (Mũi tên lên hoặc trái)"
                    className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-700 hover:text-white disabled:opacity-35"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Trước</span>
                  </button>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-slate-700/80 bg-[#0B0E14] px-2 py-0.5 font-semibold text-slate-100 tabular-nums">
                    {activeSheet ? (
                      <>
                        <span className="text-sky-300">Tấm #{activeSheet.sheetIndex}</span>
                        <span className="text-slate-500">·</span>
                        <span className="font-normal text-slate-300">
                          {effectiveSheetIdx + 1} của {totalUsedSheets}
                        </span>
                      </>
                    ) : (
                      <span className="font-normal text-slate-400">0 của 0</span>
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={effectiveSheetIdx >= totalUsedSheets - 1}
                    onClick={() => selectSheetIndex(Math.min(totalUsedSheets - 1, effectiveSheetIdx + 1))}
                    aria-label="Tấm sau"
                    title="Tấm sau (Mũi tên xuống hoặc phải)"
                    className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-700 hover:text-white disabled:opacity-35"
                  >
                    <span>Sau</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <span className="h-4 w-px shrink-0 bg-slate-700/90" aria-hidden="true" />

                <button
                  type="button"
                  disabled={totalUsedSheets === 0}
                  onClick={() => handleEnterEdit2D(effectiveSheetIdx)}
                  title="Mở Chỉnh sửa 2D kéo thả bóng mờ và xoay mượt bằng chuột phải"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-emerald-500/75 bg-emerald-600/20 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200 transition-colors hover:bg-emerald-600/35 hover:text-white disabled:opacity-35"
                >
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                  <span>Chỉnh sửa 2D</span>
                </button>

                {activeSheet && activeHasOverride && !activeSheet.isManualEdited && (
                  <span
                    title={`Tấm #${activeSheet.sheetIndex} đang xoay riêng (${ROTATION_SHORT_LABEL[activeRotationMode]}) — chuột phải tấm để đổi hoặc về mặc định chung`}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-200"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                    <span>Xoay riêng · {ROTATION_SHORT_LABEL[activeRotationMode]}</span>
                  </span>
                )}

                {activeSheet?.isManualEdited && (
                  <>
                    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-emerald-500/50 bg-emerald-950/60 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-200">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                      <span>Đã sửa tay</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleUnlockManualSheetForIdx(effectiveSheetIdx)}
                      title="Gỡ khóa bố trí tay cho tấm đang xem để xếp lại tự động"
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800/90 px-2 py-0.5 text-[10.5px] font-medium text-slate-200 transition-colors hover:bg-slate-700 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>Về xếp tự động</span>
                    </button>
                  </>
                )}
              </div>

              {/* Phải: Gợi ý chuột phải + Thu phóng Vừa khung */}
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="hidden text-[10.5px] text-slate-400 lg:inline">
                  Chuột phải tấm để xoay và tùy chọn
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(12, z * 1.25))}
                    className="rounded border border-slate-700 bg-slate-800/90 p-1 text-slate-200 transition-colors hover:bg-slate-700"
                    title="Phóng to"
                    aria-label="Phóng to"
                  >
                    <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.4, z * 0.8))}
                    className="rounded border border-slate-700 bg-slate-800/90 p-1 text-slate-200 transition-colors hover:bg-slate-700"
                    title="Thu nhỏ"
                    aria-label="Thu nhỏ"
                  >
                    <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setZoom(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-sky-500/60 bg-sky-600 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-sky-500"
                    title="Vừa khung nhìn"
                  >
                    <Maximize2 className="h-3 w-3" aria-hidden="true" />
                    <span>Vừa khung</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Chế độ Chỉnh sửa 2D: đúng 1 tầng gọn duy nhất (<= 44 px) để mở rộng tối đa khung vẽ */
            <div className="flex h-10 max-h-[44px] shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-emerald-500/40 bg-[#0E151D] px-3 text-[11px]">
              <div className="flex min-w-0 shrink-0 items-center gap-1.5">
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={effectiveSheetIdx <= 0}
                    onClick={() => selectSheetIndex(Math.max(0, effectiveSheetIdx - 1))}
                    aria-label="Tấm trước"
                    className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 font-medium text-slate-200 transition-colors hover:bg-slate-700 hover:text-white disabled:opacity-35"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Trước</span>
                  </button>
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-slate-700/80 bg-[#0B0E14] px-2 py-0.5 font-semibold text-slate-100 tabular-nums">
                    {activeSheet ? (
                      <>
                        <span className={activeSheet.isStagingSheet ? 'text-violet-300' : 'text-emerald-300'}>
                          {activeSheet.isStagingSheet ? 'Tấm chờ' : `Tấm #${activeSheet.sheetIndex}`}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="font-normal text-slate-300">
                          {effectiveSheetIdx + 1} của {totalUsedSheets}
                        </span>
                      </>
                    ) : (
                      <span className="font-normal text-slate-400">0 của 0</span>
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={effectiveSheetIdx >= totalUsedSheets - 1}
                    onClick={() => selectSheetIndex(Math.min(totalUsedSheets - 1, effectiveSheetIdx + 1))}
                    aria-label="Tấm sau"
                    className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 font-medium text-slate-200 transition-colors hover:bg-slate-700 hover:text-white disabled:opacity-35"
                  >
                    <span>Sau</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-emerald-400/60 bg-emerald-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-200">
                  <Pencil className="h-3 w-3" aria-hidden="true" />
                  <span>Đang chỉnh sửa 2D</span>
                </span>

                {editorNotice && (
                  <span
                    role="status"
                    className={`max-w-[300px] truncate whitespace-nowrap text-[10.5px] font-semibold ${
                      editorNotice.kind === 'error' ? 'text-rose-300' : 'text-emerald-300'
                    }`}
                  >
                    {editorNotice.text}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={editSession.undoStack.length === 0}
                  onClick={() => {
                    cancelAndResetTransientPreview();
                    setEditSession((prev) => (prev ? undoEditSession(prev) : null));
                  }}
                  title="Hoàn tác bước trước (Ctrl+Z)"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800/90 px-2 py-0.5 font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-35"
                >
                  <Undo2 className="h-3 w-3" aria-hidden="true" />
                  <span>Hoàn tác</span>
                </button>
                <button
                  type="button"
                  disabled={editSession.redoStack.length === 0}
                  onClick={() => {
                    cancelAndResetTransientPreview();
                    setEditSession((prev) => (prev ? redoEditSession(prev) : null));
                  }}
                  title="Làm lại bước vừa hoàn tác (Ctrl+Y)"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800/90 px-2 py-0.5 font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-35"
                >
                  <Redo2 className="h-3 w-3" aria-hidden="true" />
                  <span>Làm lại</span>
                </button>
                <button
                  type="button"
                  disabled={editSession.current === editSession.original}
                  onClick={() => {
                    cancelAndResetTransientPreview();
                    setEditSession((prev) => (prev ? restoreOriginalEditSession(prev) : null));
                  }}
                  title="Trả toàn bộ bản nháp về đúng vị trí ban đầu lúc mới mở Chỉnh sửa 2D"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800/90 px-2 py-0.5 font-medium text-amber-200 transition-colors hover:bg-slate-700 disabled:opacity-35"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Khôi phục gốc</span>
                </button>

                <span className="h-4 w-px shrink-0 bg-slate-700/90" aria-hidden="true" />

                <button
                  type="button"
                  onClick={handleCancelEdit2D}
                  title="Hủy bản nháp hiện tại"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  <span>Hủy</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit2D}
                  title="Lưu khóa bố trí tay độc lập cho các tấm đã sửa và tự xóa Tấm chờ rỗng (Ctrl+S)"
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded bg-emerald-600 px-2.5 py-0.5 font-semibold text-white shadow-xs transition-colors hover:bg-emerald-500"
                >
                  <Save className="h-3 w-3" aria-hidden="true" />
                  <span>Lưu chỉnh sửa</span>
                </button>

                <span className="h-4 w-px shrink-0 bg-slate-700/90" aria-hidden="true" />

                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-sky-500/60 bg-sky-600 px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-sky-500"
                  title="Vừa khung nhìn"
                >
                  <Maximize2 className="h-3 w-3" aria-hidden="true" />
                  <span>Vừa khung</span>
                </button>
              </div>
            </div>
          )}

      {/* Vùng vẽ tấm tôn tương tác */}
      <div
        className="relative flex-1 overflow-hidden"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (suppressNextContextMenuRef.current) {
            suppressNextContextMenuRef.current = false;
            return;
          }
          if (!activeSheet) return;
          setSheetContextMenu({
            x: e.clientX,
            y: e.clientY,
            mode: isEditing2D ? 'edit-canvas' : 'sheet',
            sheetIdx: effectiveSheetIdx,
          });
        }}
      >
        {/* Nhóm thao tác phôi chỉ hiện gọn khi đã chọn phôi trong Chỉnh sửa 2D */}
        {isEditing2D && selectedEditUids.length > 0 && (
          <div
            role="toolbar"
            aria-label="Thao tác phôi đang chọn"
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute left-1/2 top-2.5 z-30 flex -translate-x-1/2 flex-nowrap items-center gap-1.5 rounded-lg border border-sky-500/50 bg-[#0E151F]/95 px-2.5 py-1 text-[11px] text-slate-100 shadow-2xl backdrop-blur-md"
          >
            <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded border border-sky-400/70 bg-sky-500/20 px-1.5 py-0.5 text-[10.5px] font-semibold text-sky-200 tabular-nums">
              Đã chọn {selectedEditUids.length} phôi
            </span>

            <button
              type="button"
              onClick={() => handleRotateSelection(90)}
              title="Xoay 90° quanh tâm nhóm đang chọn (phím R)"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 font-medium text-slate-100 transition-colors hover:bg-slate-700"
            >
              <RotateCw className="h-3 w-3 text-sky-300" aria-hidden="true" />
              <span>Xoay 90°</span>
            </button>
            <button
              type="button"
              onClick={() => handleRotateSelection(180)}
              title="Xoay 180° quanh tâm nhóm đang chọn"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 font-medium text-slate-100 transition-colors hover:bg-slate-700"
            >
              <RotateCcw className="h-3 w-3 text-sky-300" aria-hidden="true" />
              <span>Xoay 180°</span>
            </button>

            <div className="inline-flex shrink-0 items-center gap-0.5 rounded border border-slate-700 bg-[#0B0E14] px-1 py-0.5">
              <span className="px-0.5 text-[10px] font-medium text-slate-400 tabular-nums">
                Đẩy 1 mm
              </span>
              <button
                type="button"
                onClick={() => handleNudgeSelection(-1, 0)}
                aria-label="Đẩy trái 1 mm"
                title="Đẩy trái 1 mm (Mũi tên trái)"
                className="inline-flex h-5 w-5 items-center justify-center rounded border border-slate-700/80 bg-slate-800/90 text-slate-100 transition-colors hover:bg-slate-700"
              >
                <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleNudgeSelection(0, 1)}
                aria-label="Đẩy lên 1 mm"
                title="Đẩy lên 1 mm (Mũi tên lên)"
                className="inline-flex h-5 w-5 items-center justify-center rounded border border-slate-700/80 bg-slate-800/90 text-slate-100 transition-colors hover:bg-slate-700"
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleNudgeSelection(0, -1)}
                aria-label="Đẩy xuống 1 mm"
                title="Đẩy xuống 1 mm (Mũi tên xuống)"
                className="inline-flex h-5 w-5 items-center justify-center rounded border border-slate-700/80 bg-slate-800/90 text-slate-100 transition-colors hover:bg-slate-700"
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => handleNudgeSelection(1, 0)}
                aria-label="Đẩy phải 1 mm"
                title="Đẩy phải 1 mm (Mũi tên phải)"
                className="inline-flex h-5 w-5 items-center justify-center rounded border border-slate-700/80 bg-slate-800/90 text-slate-100 transition-colors hover:bg-slate-700"
              >
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>

            {!activeDraftSheet?.isStagingSheet && (
              <button
                type="button"
                onClick={handlePushSelectionToStaging}
                title="Đẩy các phôi đang chọn sang Tấm chờ cuối nhóm độ dày để tự kéo thả và xoay như tấm thật"
                className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-violet-400/75 bg-violet-500/20 px-1.5 py-0.5 font-semibold text-violet-100 transition-colors hover:bg-violet-500/35"
              >
                <ArrowRightToLine className="h-3 w-3" aria-hidden="true" />
                <span>Đẩy sang tấm chờ</span>
              </button>
            )}

            {sameThicknessTransferTargets.length > 0 && (
              <select
                aria-label="Chuyển phôi sang tấm cùng độ dày"
                value=""
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === '') return;
                  handleTransferSelectionToSheet(Number(raw));
                }}
                className="max-w-[126px] rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200 focus:border-sky-400 focus:outline-none"
              >
                <option value="">
                  {activeDraftSheet?.isStagingSheet ? 'Chuyển về tấm...' : 'Chuyển tấm...'}
                </option>
                {sameThicknessTransferTargets.map(({ sh, idx }) => (
                  <option key={sh.draftId} value={idx}>
                    {sh.isStagingSheet
                      ? `Tấm chờ (${sh.parts.length} phôi)`
                      : `Tấm #${sh.sheetIndex} (${sh.parts.length} phôi)`}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setEditSession((prev) => (prev ? setEditorSelection(prev, []) : null))}
              className="whitespace-nowrap rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              Bỏ chọn
            </button>
          </div>
        )}

        {!activeSheet ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-slate-400">
            <p className="text-sm font-medium text-slate-200">Chưa có phôi nào vừa khổ tôn hiện tại</p>
            <p className="mt-1 text-xs">
              Hãy tăng khổ tôn hoặc bấm nút &ldquo;Tự chia chiều L theo khổ tôn&rdquo; ở cảnh báo phía trên.
            </p>
          </div>
        ) : (
          <svg
            ref={svgRef}
            className={`h-full w-full select-none ${
              isEditing2D && !isSpaceHeld
                ? 'cursor-default'
                : 'cursor-grab active:cursor-grabbing'
            }`}
            viewBox={`0 0 ${vbW} ${vbH}`}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onWheel={handleWheel}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (suppressNextContextMenuRef.current) {
                suppressNextContextMenuRef.current = false;
                return;
              }
              setSheetContextMenu({
                x: e.clientX,
                y: e.clientY,
                mode: isEditing2D ? 'edit-canvas' : 'sheet',
                sheetIdx: effectiveSheetIdx,
              });
            }}
          >
            <g
              ref={viewportGroupRef}
              style={isPanning ? { transition: 'none' } : undefined}
              transform={`translate(${vbW / 2 + pan.x}, ${vbH / 2 + pan.y}) scale(${zoom}) translate(${-vbW / 2}, ${-vbH / 2})`}
            >
              {/* 1. Layer SHEET: khung khổ tôn (chỉ tham khảo, KHÔNG ghi vào file cắt) */}
              <rect
                x={padX}
                y={padY}
                width={sheetL}
                height={sheetW}
                fill="#111827"
                stroke={
                  activeSheet.isStagingSheet
                    ? '#a78bfa'
                    : isEditing2D
                      ? '#34d399'
                      : '#22c55e'
                }
                strokeWidth={2}
                strokeDasharray={activeSheet.isStagingSheet ? '14 8' : undefined}
                vectorEffect="non-scaling-stroke"
              />

              {/* Gợi ý giữa tấm khi mở Tấm chờ trống */}
              {activeSheet.isStagingSheet && activeSheet.placements.length === 0 && (
                <text
                  x={padX + sheetL / 2}
                  y={padY + sheetW / 2}
                  fill="#a78bfa"
                  fontSize={Math.max(24, Math.min(44, vbW * 0.014))}
                  fontWeight={600}
                  textAnchor="middle"
                  className="pointer-events-none select-none"
                >
                  Tấm chờ trống · Chọn phôi ở tấm khác và bấm Đẩy sang tấm chờ
                </text>
              )}

              {/* Vùng Phần cuộn chưa cắt [X_end .. sheetL] (chỉ Tôn cuộn, không tính là tôn thừa) */}
              {activeSheet.isCoilMode &&
                activeSheet.effectiveCutLengthMm &&
                activeSheet.effectiveCutLengthMm < sheetL - 1 &&
                (() => {
                  const xCut = activeSheet.effectiveCutLengthMm;
                  const uncutW = sheetL - xCut;
                  const topLeft = mapPt(xCut, sheetW);
                  const center = mapPt(xCut + uncutW / 2, sheetW / 2);
                  const lbl = `Phần cuộn chưa cắt (${formatCleanNumber(uncutW)} mm)`;
                  const fz = Math.max(
                    16,
                    Math.min(36, (uncutW * 0.8) / Math.max(10, lbl.length * 0.56), sheetW * 0.14),
                  );
                  return (
                    <g className="pointer-events-none select-none">
                      <rect
                        x={topLeft.x}
                        y={topLeft.y}
                        width={uncutW}
                        height={sheetW}
                        fill="rgba(148, 163, 184, 0.08)"
                      />
                      {uncutW >= 220 && (
                        <text
                          x={center.x}
                          y={center.y + fz * 0.35}
                          fill="#94a3b8"
                          fontSize={fz}
                          fontWeight={600}
                          textAnchor="middle"
                        >
                          {lbl}
                        </text>
                      )}
                    </g>
                  );
                })()}

              {/* Kích thước phủ bì khổ tôn và chiều dài cắt thực Tôn cuộn */}
              <text
                x={padX + sheetL / 2}
                y={padY - dimFont * 0.6}
                fill={
                  activeSheet.isStagingSheet
                    ? '#c4b5fd'
                    : activeSheet.isCoilMode
                      ? '#fcd34d'
                      : '#4ade80'
                }
                fontSize={dimFont}
                fontWeight={700}
                textAnchor="middle"
              >
                {activeSheet.isStagingSheet
                  ? 'Tấm chờ'
                  : `Tấm #${activeSheet.sheetIndex} của ${displayNesting.sheets.length}`}{' '}
                · {activeSheet.isCoilMode ? 'Tôn cuộn' : 'Tôn tấm'} dày{' '}
                {formatCleanNumber(activeSheet.thickness)} mm · {formatCleanNumber(sheetW)} ×{' '}
                {formatCleanNumber(sheetL)} mm
                {activeSheet.isCoilMode && activeSheet.effectiveCutLengthMm
                  ? ` · Cắt thực ${formatCleanNumber(activeSheet.effectiveCutLengthMm)} mm (${activeSheet.utilizationPct}%)`
                  : ''}{' '}
                ·{' '}
                {activeSheet.isStagingSheet
                  ? activeSheet.placements.length > 0
                    ? 'Sẽ giữ thành tấm chính khi lưu'
                    : 'Tự xóa khi lưu nếu trống'
                  : activeSheet.isManualEdited
                    ? 'Bố trí tay 2D'
                    : `Xoay: ${ROTATION_SHORT_LABEL[activeRotationMode]}${activeHasOverride ? ' (Riêng)' : ''}`}
              </text>
              {activeSheet.isCoilMode && activeSheet.effectiveCutLengthMm && (
                <text
                  x={padX + activeSheet.effectiveCutLengthMm / 2}
                  y={padY + sheetW + dimFont * 1.15}
                  fill="#fbbf24"
                  fontSize={dimFont * 0.88}
                  fontWeight={700}
                  textAnchor="middle"
                >
                  Cắt thực: {formatCleanNumber(activeSheet.effectiveCutLengthMm)} mm (Hiệu suất vùng cắt:{' '}
                  {activeSheet.utilizationPct}%)
                </text>
              )}
              <text
                x={padX - dimFont * 0.55}
                y={padY + sheetW / 2}
                fill="#4ade80"
                fontSize={dimFont * 0.9}
                fontWeight={700}
                textAnchor="middle"
                transform={`rotate(-90 ${padX - dimFont * 0.55} ${padY + sheetW / 2})`}
              >
                {formatCleanNumber(sheetW)}
              </text>

              {/* 2a. Bóng mờ nhạt tại vị trí gốc khi kéo hoặc xoay 60 FPS kiểu CAMduct (bật qua ref) */}
              <g
                ref={ghostOriginGroupRef}
                visibility="hidden"
                className="pointer-events-none select-none"
              >
                {isEditing2D &&
                  selectedEditUids.length > 0 &&
                  activeSheet.placements
                    .filter((pl) => selectedEditUids.includes(pl.uid))
                    .map((pl) => (
                      <g key={`ghost-${pl.uid}`}>
                        {pl.contours.map((poly, ci) => (
                          <path
                            key={`gc-${ci}`}
                            d={polylineToSvgPath(poly, mapPt)}
                            fill="rgba(148, 163, 184, 0.08)"
                            stroke="#94a3b8"
                            strokeOpacity={0.55}
                            strokeWidth={1.3}
                            strokeDasharray="6 4"
                            vectorEffect="non-scaling-stroke"
                          />
                        ))}
                      </g>
                    ))}
              </g>

              {/* 2. Các phôi cắt CNC trên tấm tôn */}
              {activeSheet.placements.map((pl) => {
                const isSelected = isEditing2D && selectedEditUids.includes(pl.uid);
                const isHovered = hoveredPart?.uid === pl.uid;
                const lblPt = mapPt(pl.pdfLabelPos.x, pl.pdfLabelPos.y);
                const clearR =
                  pl.pdfLabelClearRadius ?? Math.min(pl.placedWidth, pl.placedHeight) * 0.35;
                const maxByRadius = (clearR * 1.45) / Math.max(1, pl.pdfLabel.length * 0.52);
                const lblFont = Math.max(8, Math.min(30, maxByRadius));
                const baseFill = isSelected
                  ? 'rgba(56, 189, 248, 0.32)'
                  : isHovered
                    ? 'rgba(56, 189, 248, 0.24)'
                    : 'rgba(56, 189, 248, 0.10)';
                const baseStroke = isSelected ? '#38bdf8' : isHovered ? '#7dd3fc' : '#f8fafc';
                const baseSw = isSelected ? 2.4 : isHovered ? 2.0 : 1.3;
                return (
                  <g
                    key={pl.uid}
                    ref={(el) => {
                      partGroupRefs.current[pl.uid] = el;
                    }}
                    className={isEditing2D && !isSpaceHeld ? 'cursor-move' : undefined}
                    onPointerDown={(e) => handlePartPointerDown(e, pl.uid)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (suppressNextContextMenuRef.current) {
                        suppressNextContextMenuRef.current = false;
                        return;
                      }
                      if (isEditing2D) {
                        if (editSession && !editSession.current.selectedUids.includes(pl.uid)) {
                          setEditSession(setEditorSelection(editSession, [pl.uid]));
                        }
                        setSheetContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          mode: 'edit-part',
                          sheetIdx: effectiveSheetIdx,
                        });
                      } else {
                        setSheetContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          mode: 'sheet',
                          sheetIdx: effectiveSheetIdx,
                        });
                      }
                    }}
                    onMouseEnter={() => setHoveredPart(pl)}
                    onMouseLeave={() => setHoveredPart((cur) => (cur?.uid === pl.uid ? null : cur))}
                  >
                    {/* Biên cắt CUT */}
                    {pl.contours.map((poly, ci) => (
                      <path
                        key={`c-${ci}`}
                        data-contour="1"
                        data-base-fill={baseFill}
                        data-base-stroke={baseStroke}
                        data-base-sw={String(baseSw)}
                        d={polylineToSvgPath(poly, mapPt)}
                        fill={baseFill}
                        stroke={baseStroke}
                        strokeWidth={baseSw}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}

                    {/* Lỗ cắt CUT */}
                    {pl.holes.map((hole, hi) => (
                      <path
                        key={`h-${hi}`}
                        d={polylineToSvgPath(hole, mapPt)}
                        fill="#0f172a"
                        stroke={hole.kind === 'hole-rivet' ? '#34d399' : '#e2e8f0'}
                        strokeWidth={1.05}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}

                    {/* Số mục hiển thị PDF (nằm trong vùng trống an toàn nhất né lỗ đột & nét phôi) */}
                    {pl.pdfLabel && (
                      <text
                        x={lblPt.x}
                        y={lblPt.y + lblFont * 0.35}
                        fill="#fb923c"
                        stroke="#0f172a"
                        strokeWidth={Math.max(2, lblFont * 0.22)}
                        paintOrder="stroke"
                        fontSize={lblFont}
                        fontWeight={800}
                        textAnchor="middle"
                        className="pointer-events-none select-none"
                      >
                        {pl.pdfLabel}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* 2a. Chấm đỏ nhỏ gọn đánh dấu vị trí Gap giữ phôi 0.8 mm cho thanh hẹp đặt đứng trục Y (đồng bộ 100% với .CNC) */}
              {showGapMarkers && activeGapSummary.gapMarkers.length > 0 && (() => {
                const dotR = Math.max(3.5, Math.min(11, Math.max(vbW, vbH) * 0.0028));
                return (
                  <g className="pointer-events-none select-none">
                    {activeGapSummary.gapMarkers.map((gm, gi) => {
                      const pt = mapPt(gm.x, gm.y);
                      return (
                        <g key={`nest-gap-${gi}`}>
                          <title>
                            {`Gap giữ phôi ${formatCleanNumber(gm.gapMm, 1)} mm · X ${formatCleanNumber(gm.x, 1)} · Y ${formatCleanNumber(gm.y, 1)} mm`}
                          </title>
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={dotR}
                            fill="#ef4444"
                            stroke="#0B0E14"
                            strokeWidth={1.1}
                            vectorEffect="non-scaling-stroke"
                          />
                        </g>
                      );
                    })}
                  </g>
                );
              })()}

              {/* 2b. Khung chọn cụm 60 FPS (chỉ hiện trong Chỉnh sửa 2D) */}
              {isEditing2D && selectionGroupBBox && (() => {
                const topLeft = mapPt(selectionGroupBBox.minX, selectionGroupBBox.maxY);
                const boxW = Math.max(1, selectionGroupBBox.maxX - selectionGroupBBox.minX);
                const boxH = Math.max(1, selectionGroupBBox.maxY - selectionGroupBBox.minY);
                return (
                  <g ref={selectionOverlayRef} className="pointer-events-none">
                    <rect
                      ref={selectionBoxRectRef}
                      x={topLeft.x}
                      y={topLeft.y}
                      width={boxW}
                      height={boxH}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={1.8}
                      strokeDasharray="8 5"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })()}

              {/* 2c. HUD hiển thị góc xoay và tâm xoay trực tiếp cạnh phôi (cập nhật 60 FPS qua ref khi giữ chuột phải xoay) */}
              <g
                ref={rotateHudGroupRef}
                visibility="hidden"
                className="pointer-events-none select-none"
              >
                <line
                  ref={rotateHudLineRef}
                  x1={0}
                  y1={0}
                  x2={0}
                  y2={0}
                  stroke="#38bdf8"
                  strokeWidth={1.5}
                  strokeDasharray="6 4"
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  ref={rotateHudPivotRef}
                  cx={0}
                  cy={0}
                  r={Math.max(5, Math.min(12, vbW * 0.0035))}
                  fill="#38bdf8"
                  stroke="#0B0E14"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
                <rect
                  ref={rotateHudBadgeRectRef}
                  x={0}
                  y={0}
                  width={120}
                  height={40}
                  rx={8}
                  fill="#0B0E14"
                  fillOpacity={0.94}
                  stroke="#38bdf8"
                  strokeWidth={1.6}
                  vectorEffect="non-scaling-stroke"
                />
                <text
                  ref={rotateHudTextRef}
                  x={0}
                  y={0}
                  fill="#38bdf8"
                  fontSize={28}
                  fontWeight={700}
                  textAnchor="middle"
                />
              </g>

              {/* 2d. Khung quét chọn nhiều phôi (cập nhật trực tiếp qua ref ở 60 FPS) */}
              <rect
                ref={marqueeRectRef}
                x={0}
                y={0}
                width={0}
                height={0}
                visibility="hidden"
                fill="rgba(56, 189, 248, 0.14)"
                stroke="#38bdf8"
                strokeWidth={1.4}
                strokeDasharray="6 4"
                vectorEffect="non-scaling-stroke"
                className="pointer-events-none"
              />

              {/* 3a. Các mảng tôn thừa thực đạt ngưỡng tái sử dụng */}
              {activeSheet.remnantPlan?.enabled && activeSheet.remnantPlan.remnants.length > 0 && (
                <g className="pointer-events-none select-none">
                  {activeSheet.remnantPlan.remnants.map((rem) => {
                    const topLeft = mapPt(rem.x, rem.y + rem.height);
                    const center = mapPt(rem.x + rem.width / 2, rem.y + rem.height / 2);
                    const lbl = `Tôn thừa: ${formatCleanNumber(rem.width)} × ${formatCleanNumber(rem.height)}`;
                    const maxFontByW = (rem.width * 0.85) / Math.max(8, lbl.length * 0.58);
                    const maxFontByH = rem.height * 0.28;
                    const remFont = Math.max(14, Math.min(38, maxFontByW, maxFontByH));
                    return (
                      <g key={rem.id}>
                        <rect
                          x={topLeft.x}
                          y={topLeft.y}
                          width={rem.width}
                          height={rem.height}
                          fill="rgba(20, 184, 166, 0.11)"
                          stroke="#2dd4bf"
                          strokeWidth={1.1}
                          strokeDasharray="10 6"
                          vectorEffect="non-scaling-stroke"
                        />
                        <text
                          x={center.x}
                          y={center.y + remFont * 0.35}
                          fill="#5eead4"
                          stroke="#0f172a"
                          strokeWidth={Math.max(2.5, remFont * 0.18)}
                          paintOrder="stroke"
                          fontSize={remFont}
                          fontWeight={700}
                          textAnchor="middle"
                        >
                          {lbl}
                        </text>
                      </g>
                    );
                  })}
                </g>
              )}

              {/* 3b. Các đường cắt khoanh tách tôn thừa & đường cắt đứt Tôn cuộn tại X_end */}
              {activeSheet.remnantPlan && activeSheet.remnantPlan.cutLines.length > 0 && (
                <g className="pointer-events-none select-none">
                  {activeSheet.remnantPlan.cutLines.map((rc) => {
                    const p1 = mapPt(rc.x1, rc.y1);
                    const p2 = mapPt(rc.x2, rc.y2);
                    return (
                      <line
                        key={rc.id}
                        x1={p1.x}
                        y1={p1.y}
                        x2={p2.x}
                        y2={p2.y}
                        stroke={rc.kind === 'main-y' ? '#fbbf24' : '#2dd4bf'}
                        strokeWidth={rc.kind === 'main-y' ? 2.2 : 1.7}
                        strokeDasharray="12 6"
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })}
                </g>
              )}
            </g>
          </svg>
        )}

        {/* Thông tin phôi đang trỏ chuột */}
        {hoveredPart && (
          <div className="pointer-events-none absolute right-3 top-3 rounded-lg border border-sky-500/60 bg-slate-900/95 px-3 py-2 text-xs text-slate-100 shadow-xl">
            <div className="font-semibold text-sky-300">
              {hoveredPart.sourceLsx ? `LSX ${hoveredPart.sourceLsx} · ` : ''}
              {hoveredPart.sourceItemNo ? `Mục ${hoveredPart.sourceItemNo} · ` : ''}
              {hoveredPart.partLabel}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-300 tabular-nums">
              KT: {formatCleanNumber(hoveredPart.placedWidth)} × {formatCleanNumber(hoveredPart.placedHeight)} mm · Góc{' '}
              {formatCleanNumber(hoveredPart.rotationDeg, 1)}° · Nhãn PDF: {hoveredPart.pdfLabel}
            </div>
          </div>
        )}

        {/* Thanh trạng thái đáy — 100% tiếng Việt xưởng sạch */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-2.5 rounded-md border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-[11px] text-slate-300">
          {isEditing2D ? (
            <>
              <span className="font-medium text-emerald-300">Kéo trái di chuyển (viền xanh hợp lệ, viền đỏ đè phôi)</span>
              <span className="text-slate-600">·</span>
              <span className="font-medium text-sky-300">
                Giữ chuột phải xoay hít 45° (giữ phím Alt tự do)
              </span>
              <span className="text-slate-600">·</span>
              <span className="text-slate-200">Chuột phải trên phôi mở thao tác nhanh</span>
              <span className="text-slate-600">·</span>
              <span className="text-slate-200">Mũi tên đẩy 1 mm</span>
              <span className="text-slate-600">·</span>
              <span className="text-slate-400">Phím Esc hủy kéo hoặc bỏ chọn</span>
            </>
          ) : (
            <>
              <span className="text-emerald-400">Khung khổ tôn (chỉ tham khảo)</span>
              <span className="text-slate-600">·</span>
              <span className="text-white">Đường cắt và lỗ</span>
              <span className="text-slate-600">·</span>
              <span className="text-orange-300">Số cam: nhãn in PDF</span>
              {activeSheet?.isCoilMode && activeSheet.effectiveCutLengthMm && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="font-semibold text-amber-300">
                    Cắt thực: {formatCleanNumber(activeSheet.effectiveCutLengthMm)} mm (
                    {activeSheet.utilizationPct}%)
                  </span>
                </>
              )}
              {activeSheet?.remnantPlan?.enabled && activeSheet.remnantPlan.remnants.length > 0 && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="text-teal-300">
                    Tôn thừa: {activeSheet.remnantPlan.remnants.length} mảng (
                    {(activeSheet.remnantPlan.totalRemnantAreaMm2 / 1_000_000).toFixed(2)} m²)
                  </span>
                </>
              )}
              {activeGapSummary.gapPartCount > 0 && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="font-semibold text-rose-300">
                    Gap giữ phôi: {activeGapSummary.gapPartCount} thanh
                  </span>
                </>
              )}
              <span className="text-slate-600">|</span>
              <span>
                Tổng {lsx.trim() ? `LSX ${lsx.trim()}` : 'tất cả'}:{' '}
                <strong className="text-white">
                  {nonEmptySheetCount} tấm · {displayNesting.totalPartsPlaced} chi tiết · TB {avgUtilAll}%
                </strong>
              </span>
              {config.coEdge && (
                <>
                  <span className="text-slate-600">|</span>
                  <span className="font-semibold text-emerald-300">Cắt Trùng Đường: giữ neo, đứt trục Y</span>
                </>
              )}
            </>
          )}
        </div>
      </div>
        </div>

        {/* Cột dọc cố định bên phải: tự động ẩn hoàn toàn khi vào Chỉnh sửa 2D để mở rộng tối đa khung vẽ */}
        {!isEditing2D && (
          <aside className="flex w-[280px] shrink-0 flex-col border-l border-slate-800 bg-[#131922] text-xs">
            {/* Chọn chế độ 1 mục hoặc Hàng loạt */}
            <div className="shrink-0 border-b border-slate-800 bg-[#0E131B] p-2.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
                <Filter className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span>Phạm vi Trải tấm</span>
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-700/90 bg-[#0B0E14] p-0.5">
                <button
                  type="button"
                  onClick={() => onChangeScope('single')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    scope === 'single'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  1 mục hiện tại
                </button>
                <button
                  type="button"
                  onClick={() => onChangeScope('batch')}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    scope === 'batch'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  Hàng loạt ({batchItems.length})
                </button>
              </div>
            </div>

            {/* Nội dung cuộn dọc: Bộ lọc + Danh sách mục */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {scope === 'batch' ? (
                <>
                  {batchItems.length > 0 && (
                    <div className="shrink-0 space-y-1.5 border-b border-slate-800 bg-[#0E131B]/80 p-2.5 text-[11px]">
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Đã chọn xếp tấm</span>
                        <span className="font-semibold text-emerald-300 tabular-nums">
                          {selectedBatchIds.length} trong {batchItems.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={filterLsx}
                          onChange={(e) => setFilterLsx(e.target.value)}
                          aria-label="Lọc theo LSX"
                          className="rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-1 text-[11px] font-medium text-slate-200 focus:border-sky-400 focus:outline-none"
                        >
                          <option value="ALL">Tất cả LSX</option>
                          {uniqueLsxList.map((code) => (
                            <option key={code} value={code}>
                              LSX {code}
                            </option>
                          ))}
                          <option value="__EMPTY__">(Không LSX)</option>
                        </select>
                        <select
                          value={filterThickness}
                          onChange={(e) => setFilterThickness(e.target.value)}
                          aria-label="Lọc theo Độ Dày"
                          className="rounded border border-slate-700 bg-[#0B0E14] px-1.5 py-1 text-[11px] font-medium text-slate-200 focus:border-sky-400 focus:outline-none"
                        >
                          <option value="ALL">Mọi Độ Dày</option>
                          {uniqueThicknessList.map((thk) => (
                            <option key={thk} value={String(thk)}>
                              {formatCleanNumber(thk)} mm
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const next = new Set(selectedBatchIds);
                            filteredBatchItems.forEach((it) => next.add(it.id));
                            onChangeSelectedBatchIds(Array.from(next));
                          }}
                          className="rounded border border-sky-500/50 bg-sky-500/15 px-2 py-1 text-[10.5px] font-medium text-sky-200 transition-colors hover:bg-sky-500/25"
                        >
                          Chọn lọc ({filteredBatchItems.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const removeSet = new Set(filteredBatchItems.map((it) => it.id));
                            onChangeSelectedBatchIds(
                              selectedBatchIds.filter((id) => !removeSet.has(id)),
                            );
                          }}
                          className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10.5px] font-medium text-slate-200 transition-colors hover:bg-slate-700"
                        >
                          Bỏ chọn
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
                    {batchItems.length === 0 ? (
                      <div className="rounded-lg border border-amber-500/40 bg-amber-950/35 p-2.5 text-[11px] leading-relaxed text-amber-200">
                        Vẽ Hàng Loạt đang trống — hãy chọn thông số ở cột trái và bấm{' '}
                        <strong>&ldquo;Lưu vẽ hàng loạt&rdquo;</strong>, hoặc nhập Excel tại Vẽ Hàng Loạt.
                      </div>
                    ) : filteredBatchItems.length === 0 ? (
                      <div className="p-2 text-center text-[11px] text-slate-400">
                        Không có mục nào khớp bộ lọc LSX và Độ Dày hiện tại.
                      </div>
                    ) : (
                      filteredBatchItems.map((it) => {
                        const checked = selectedBatchIds.includes(it.id);
                        const code = (it.meta.lsx ?? defaultLsx).trim();
                        const productLbl = getProductDisplayLabel(it.flangeType, it.params);
                        const dimText =
                          'L' in it.params && 'W' in it.params
                            ? `${formatCleanNumber(it.params.L)}×${formatCleanNumber(it.params.W)}`
                            : 'L' in it.params
                              ? `L=${formatCleanNumber(it.params.L)}`
                              : 'dIn' in it.params
                                ? `Ø${formatCleanNumber(it.params.dIn)}`
                                : `L1=${formatCleanNumber(it.params.L1)}`;
                        return (
                          <label
                            key={it.id}
                            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-[11px] transition-colors ${
                              checked
                                ? 'border-emerald-500/55 bg-emerald-950/35 text-emerald-100'
                                : 'border-slate-800 bg-[#0E131B] text-slate-400 hover:border-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  onChangeSelectedBatchIds([...selectedBatchIds, it.id]);
                                } else {
                                  onChangeSelectedBatchIds(
                                    selectedBatchIds.filter((id) => id !== it.id),
                                  );
                                }
                              }}
                              className="shrink-0 accent-emerald-500"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1">
                                <div className="flex min-w-0 items-center gap-1">
                                  {it.meta.itemNo && (
                                    <span className="shrink-0 rounded bg-amber-500/20 px-1 py-0.2 font-mono text-[10px] font-bold text-amber-200">
                                      {it.meta.itemNo}
                                    </span>
                                  )}
                                  <span className="truncate font-semibold text-slate-100">
                                    {productLbl}
                                  </span>
                                </div>
                                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.2 text-[10.5px] font-semibold text-emerald-300 tabular-nums">
                                  ×{it.meta.quantity}
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-300 tabular-nums">
                                {code && <span className="font-mono text-sky-300">{code}</span>}
                                <span>{dimText}</span>
                                <span className="text-slate-400">t{formatCleanNumber(it.params.thickness)}</span>
                              </div>
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>
                </>
              ) : (
                <div className="p-3 text-[11.5px] text-slate-300">
                  <p className="leading-relaxed">
                    Đang trải tấm cho <strong className="text-white">1 mục hiện tại</strong> trên Bản Vẽ.
                  </p>
                  {batchItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onChangeScope('batch')}
                      className="mt-2.5 w-full rounded-md border border-sky-500/50 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/25"
                    >
                      Chuyển sang Hàng loạt ({batchItems.length} mục)
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Cụm nút Xuất ZIP, CNC và PDF ghim đáy cột phải */}
            <div className="shrink-0 space-y-1.5 border-t border-slate-800 bg-[#0E131B] p-2.5">
              <button
                type="button"
                disabled={nonEmptySheetCount === 0}
                onClick={onDownloadAllZip}
                className="flex w-full items-center justify-center gap-1.5 rounded-md bg-sky-600 px-2.5 py-2 text-[11.5px] font-semibold text-white shadow-xs transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                title="Xem trước tất cả tấm và tải gói ZIP chứa file CNC từng tấm tôn"
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tải gói ZIP cắt CNC ({nonEmptySheetCount} tấm)</span>
              </button>
              <div className={`grid gap-1.5 ${activeSheet ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {activeSheet && (
                  <button
                    type="button"
                    onClick={() => onDownloadSheetCnc(activeSheet)}
                    className="flex items-center justify-center gap-1 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-medium text-slate-100 transition-colors hover:bg-slate-700"
                    title="Xem trước và tải file cắt CNC cho tấm đang xem"
                  >
                    <Download className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>
                      {activeSheet.isStagingSheet ? 'CNC Tấm chờ' : `CNC Tấm #${activeSheet.sheetIndex}`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={nonEmptySheetCount === 0}
                  onClick={onExportNestingPdf}
                  className="flex items-center justify-center gap-1 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-medium text-amber-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                  title="Xem trước bản vẽ Trải tấm PDF A4 Đen-Trắng và tải file"
                >
                  <FileText className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  <span>Xuất PDF</span>
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Menu chuột phải chuyên dụng từng tấm (mở từ màn vẽ tấm, thẻ tấm cột trái hoặc chuột phải tĩnh trên phôi) */}
      {(() => {
        const menuTargetSheet = sheetContextMenu
          ? (displayNesting.sheets[sheetContextMenu.sheetIdx] ?? activeSheet)
          : activeSheet;
        const menuGapCount = sheetContextMenu
          ? (gapSummariesBySheet[sheetContextMenu.sheetIdx]?.gapPartCount ?? 0)
          : activeGapSummary.gapPartCount;
        const menuTitle = menuTargetSheet
          ? menuTargetSheet.isStagingSheet
            ? 'Tấm chờ'
            : `Tấm #${menuTargetSheet.sheetIndex}`
          : 'Tấm tôn';
        const menuSubtitle = menuTargetSheet
          ? `Dày ${formatCleanNumber(menuTargetSheet.thickness)} mm · ${menuTargetSheet.placements.length} chi tiết · ${menuTargetSheet.utilizationPct}%`
          : undefined;
        return (
          <NestingSheetContextMenu
            menu={sheetContextMenu}
            containerRef={rootContainerRef}
            sheetTitle={menuTitle}
            sheetSubtitle={menuSubtitle}
            isStagingSheet={Boolean(menuTargetSheet?.isStagingSheet)}
            isManualEdited={Boolean(menuTargetSheet?.isManualEdited)}
            activeRotationMode={menuTargetSheet?.effectiveRotationMode ?? globalRotationMode}
            hasOrientationOverride={Boolean(menuTargetSheet?.hasOrientationOverride)}
            showGapMarkers={showGapMarkers}
            gapPartCount={menuGapCount}
            selectedCount={selectedEditUids.length}
            transferTargets={sameThicknessTransferTargets.map(({ sh, idx }) => ({
              idx,
              label: sh.isStagingSheet
                ? `Tấm chờ (${sh.parts.length} phôi)`
                : `Tấm #${sh.sheetIndex} (${sh.parts.length} phôi)`,
            }))}
            onSetSheetRotationMode={handleSelectSheetRotation}
            onApplyRotationToAll={handleApplyRotationToAllSheets}
            onResetRotationToGlobal={handleResetSheetRotationToGlobal}
            onEnterEdit2D={handleEnterEdit2D}
            onUnlockManualSheet={handleUnlockManualSheetForIdx}
            onToggleGapMarkers={() => setShowGapMarkers((v) => !v)}
            onFit={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            onPreviewSheetCnc={handlePreviewSheetCncForIdx}
            onRotateSelection90={() => handleRotateSelection(90)}
            onRotateSelection180={() => handleRotateSelection(180)}
            onPushSelectionToStaging={handlePushSelectionToStaging}
            onTransferSelectionToSheet={handleTransferSelectionToSheet}
            onClearSelection={() =>
              setEditSession((prev) => (prev ? setEditorSelection(prev, []) : null))
            }
            onClose={() => setSheetContextMenu(null)}
          />
        );
      })()}
    </div>
  );
};
