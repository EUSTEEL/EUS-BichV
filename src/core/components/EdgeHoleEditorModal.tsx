import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Download,
  FlipHorizontal2,
  Maximize2,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { cleanCoord, createOvalHolePolyline, polylineToSvgPath } from '../geometry2d';
import { formatDimValue, getRoundDim } from '../globalSettings';
import {
  formatCleanNumber,
  sanitizeCustomEdgeHoles,
} from '../holeDistribution';
import {
  buildRectHoleDimPlan,
  computeRectangularFlange,
  RECT_EDGE_LABELS,
  type AxisHoleDimChain,
} from '../rectFlangeBase';
import { computeStandaloneBar } from '../standaloneBarBase';
import type {
  BichUParams,
  BichVParams,
  CustomEdgeHoleOverride,
  CustomEdgeHolesMap,
  CustomFreeHole,
  EdgeHoleOverrideMode,
  EdgeRuleHoleConfig,
  GlobalSettings,
  HoleMode,
  HoleSpec,
  RectBoltHoleConfig,
  RectEdgeKey,
  RectFlangeId,
  RectPunchDrawing,
  StandaloneBarId,
  StandaloneBarPunchDrawing,
  ThanhVUParams,
} from '../types';
import { HoleSpecEditor } from './HoleSpecEditor';
import { NumericDraftInput } from './NumericDraftInput';

type TargetSelection = 'pair-outer' | 'pair-inner' | RectEdgeKey;

interface EdgeHoleEditorModalProps {
  open: boolean;
  flangeType: RectFlangeId | StandaloneBarId;
  params: BichVParams | BichUParams | ThanhVUParams;
  globalSettings: GlobalSettings;
  initialEdge?: RectEdgeKey;
  onApply: (nextHoles: RectBoltHoleConfig) => void;
  onClose: () => void;
}

const INPUT_CLS =
  'w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs font-medium tabular-nums text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none';

const MIN_MODAL_ZOOM = 0.5;
const MAX_MODAL_ZOOM = 12;

/**
 * Làm gọn giá trị bước lỗ hiển thị ở bảng Sửa lỗ tự do tối đa 1–2 số thập phân sạch
 * (VD: `136.333333 → 136.33`, `72.5 → 72.5`, `150.000001 → 150`, `-0 → 0`).
 */
export function formatEditorStepValue(value: number, maxDecimals = 2): number {
  if (!Number.isFinite(value)) return 0;
  const decimals = Math.max(0, Math.min(2, Math.round(maxDecimals)));
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export interface FullEdgeDimSegmentItem {
  key: string;
  kind: 'start' | 'step' | 'end';
  /** Chỉ số bước trong `chain.steps` (chỉ có khi `kind === 'step'`) */
  stepIndex?: number;
  /** Chỉ số lỗ đích tương ứng trong danh sách lỗ của cạnh (0 = lỗ đầu, i = lỗ thứ i) */
  targetHoleIndex?: number;
  fromPx: number;
  toPx: number;
  midPx: number;
  spanPx: number;
  value: number;
  label: string;
  staggerLevel: 0 | 1 | 2;
}

export interface FullEdgeDimLayout {
  ticksPx: number[];
  items: FullEdgeDimSegmentItem[];
  spanStartPx: number;
  spanEndPx: number;
}

/**
 * Dựng 100% chuỗi DIM liên tục cho 1 cạnh (không cắt khuyết khoảng giữa),
 * thu thập đủ toàn bộ mốc gióng (mép đầu, từng tim lỗ, mép cuối) và tự động so le chữ
 * theo tầng (`staggerLevel: 0 | 1 | 2`) khi các bước lỗ đứng sát nhau.
 */
export function computeFullEdgeDimLayout(args: {
  chain: AxisHoleDimChain;
  mapCoord: (v: number) => number;
  orientation: 'horiz' | 'vert';
  roundDim: boolean;
  fontSize?: number;
}): FullEdgeDimLayout {
  const { chain, mapCoord, orientation, roundDim, fontSize = 10.5 } = args;
  if (!chain.hasDims) {
    return { ticksPx: [], items: [], spanStartPx: 0, spanEndPx: 0 };
  }

  const rawItems: Array<Omit<FullEdgeDimSegmentItem, 'staggerLevel'>> = [];
  const rawTicks: number[] = [];

  const pushTick = (px: number) => {
    if (!Number.isFinite(px)) return;
    if (!rawTicks.some((t) => Math.abs(t - px) <= 0.35)) {
      rawTicks.push(px);
    }
  };

  if (chain.startEdge) {
    const f = mapCoord(chain.startEdge.from);
    const t = mapCoord(chain.startEdge.to);
    pushTick(f);
    pushTick(t);
    rawItems.push({
      key: 'start',
      kind: 'start',
      targetHoleIndex: 0,
      fromPx: f,
      toPx: t,
      midPx: (f + t) / 2,
      spanPx: Math.abs(t - f),
      value: chain.startEdge.value,
      label: formatDimValue(chain.startEdge.value, roundDim),
    });
  }

  for (let i = 0; i < chain.steps.length; i++) {
    const seg = chain.steps[i];
    const f = mapCoord(seg.from);
    const t = mapCoord(seg.to);
    pushTick(f);
    pushTick(t);
    rawItems.push({
      key: `step-${i}`,
      kind: 'step',
      stepIndex: i,
      targetHoleIndex: i + 1,
      fromPx: f,
      toPx: t,
      midPx: (f + t) / 2,
      spanPx: Math.abs(t - f),
      value: seg.value,
      label: formatDimValue(seg.value, roundDim),
    });
  }

  if (chain.endEdge) {
    const f = mapCoord(chain.endEdge.from);
    const t = mapCoord(chain.endEdge.to);
    pushTick(f);
    pushTick(t);
    rawItems.push({
      key: 'end',
      kind: 'end',
      fromPx: f,
      toPx: t,
      midPx: (f + t) / 2,
      spanPx: Math.abs(t - f),
      value: chain.endEdge.value,
      label: formatDimValue(chain.endEdge.value, roundDim),
    });
  }

  rawTicks.sort((a, b) => a - b);

  // Thuật toán tự so le chữ theo 3 tầng (0, 1, 2) để 100% nhãn đều đọc rõ, không đè chữ
  const laneOccupiedEnd = [-Infinity, -Infinity, -Infinity];
  const minGapPx = orientation === 'horiz' ? 5 : 3;

  const items: FullEdgeDimSegmentItem[] = rawItems.map((it) => {
    const labelSpan =
      orientation === 'horiz'
        ? Math.max(18, it.label.length * fontSize * 0.66 + 8)
        : fontSize + 5;
    const half = labelSpan / 2;
    const leftEdge = it.midPx - half;
    const rightEdge = it.midPx + half;

    let chosen: 0 | 1 | 2 = 0;
    let foundFree = false;
    for (const lv of [0, 1, 2] as const) {
      if (leftEdge >= laneOccupiedEnd[lv] + minGapPx) {
        chosen = lv;
        foundFree = true;
        break;
      }
    }
    if (!foundFree) {
      // Chọn tầng có điểm kết thúc sớm nhất để giãn tối đa
      let bestLv: 0 | 1 | 2 = 0;
      for (const lv of [1, 2] as const) {
        if (laneOccupiedEnd[lv] < laneOccupiedEnd[bestLv]) bestLv = lv;
      }
      chosen = bestLv;
    }
    laneOccupiedEnd[chosen] = rightEdge;
    return { ...it, staggerLevel: chosen };
  });

  return {
    ticksPx: rawTicks,
    items,
    spanStartPx: rawTicks[0] ?? 0,
    spanEndPx: rawTicks[rawTicks.length - 1] ?? 0,
  };
}

function makeHoleUid(): string {
  return `fh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function createRuleFromGlobal(
  holes: RectBoltHoleConfig,
  defaultEdgeY: number,
): EdgeRuleHoleConfig {
  return {
    enabled: holes.enabled,
    mode: holes.mode,
    customStep: holes.customStep,
    edgeMin: holes.edgeMin,
    edgeMax: holes.edgeMax,
    skipCornerHoles: holes.skipCornerHoles,
    cornerHolesOnly: holes.cornerHolesOnly,
    independentCornerHoles: holes.independentCornerHoles,
    cornerHole: { ...holes.cornerHole },
    bodyHole: { ...holes.bodyHole },
    holeEdgeOffset: defaultEdgeY,
  };
}

function getOppositeEdge(edge: RectEdgeKey): RectEdgeKey {
  switch (edge) {
    case 'top':
      return 'bottom';
    case 'bottom':
      return 'top';
    case 'left':
      return 'right';
    case 'right':
      return 'left';
  }
}

export const EdgeHoleEditorModal: React.FC<EdgeHoleEditorModalProps> = ({
  open,
  flangeType,
  params,
  globalSettings,
  initialEdge,
  onApply,
  onClose,
}) => {
  const isSingleBar = flangeType === 'thanh-v-u';
  const [draftHoles, setDraftHoles] = useState<RectBoltHoleConfig>(() =>
    structuredClone(params.holes),
  );
  const [selection, setSelection] = useState<TargetSelection>(
    isSingleBar ? 'top' : (initialEdge ?? 'pair-outer'),
  );
  const [freeInputMode, setFreeInputMode] = useState<'cumulative' | 'step'>('cumulative');
  const [freeSymmetric, setFreeSymmetric] = useState(false);
  const [activeFreeHoleIdx, setActiveFreeHoleIdx] = useState<number | null>(null);

  // Camera Zoom & Pan 1:1 cho khung bản vẽ bên trái (đặt toàn bộ Hook trước if (!open) return null)
  const [cam, setCam] = useState<{ zoom: number; panX: number; panY: number }>({
    zoom: 1,
    panX: 0,
    panY: 0,
  });
  const [isPanning, setIsPanning] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  } | null>(null);

  const resetFitView = useCallback(() => {
    setCam({ zoom: 1, panX: 0, panY: 0 });
  }, []);

  const zoomByFactor = useCallback((factor: number) => {
    setCam((prev) => ({
      ...prev,
      zoom: Math.min(MAX_MODAL_ZOOM, Math.max(MIN_MODAL_ZOOM, Number((prev.zoom * factor).toFixed(3)))),
    }));
  }, []);

  useEffect(() => {
    if (!open) return;
    setDraftHoles(structuredClone(params.holes));
    setSelection(isSingleBar ? 'top' : (initialEdge ?? 'pair-outer'));
    setActiveFreeHoleIdx(null);
    setCam({ zoom: 1, panX: 0, panY: 0 });
    setIsPanning(false);
    dragRef.current = null;
  }, [open, params.holes, initialEdge, isSingleBar]);

  useEffect(() => {
    setActiveFreeHoleIdx(null);
  }, [selection]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const draftComputed = useMemo(() => {
    if (flangeType === 'thanh-v-u') {
      return computeStandaloneBar(
        { ...(params as ThanhVUParams), holes: draftHoles },
        { settings: globalSettings },
      );
    }
    return computeRectangularFlange(
      flangeType,
      { ...(params as BichVParams | BichUParams), holes: draftHoles },
      { settings: globalSettings },
    );
  }, [flangeType, params, draftHoles, globalSettings]);

  const rectDrawing = !isSingleBar
    ? (draftComputed.punchDrawing as RectPunchDrawing)
    : null;
  const barDrawing = isSingleBar
    ? (draftComputed.punchDrawing as StandaloneBarPunchDrawing)
    : null;

  const dimPlan = useMemo(
    () => (rectDrawing ? buildRectHoleDimPlan(rectDrawing) : null),
    [rectDrawing],
  );
  const barDimChain = useMemo<AxisHoleDimChain | null>(() => {
    if (!barDrawing || !barDrawing.holesEnabled || barDrawing.holeXs.length === 0) {
      return null;
    }
    const xs = barDrawing.holeXs;
    const startVal = xs[0];
    const endVal = barDrawing.L - xs[xs.length - 1];
    const steps: AxisHoleDimChain['steps'] = [];
    for (let i = 0; i < xs.length - 1; i++) {
      steps.push({
        from: xs[i],
        to: xs[i + 1],
        value: cleanCoord(xs[i + 1] - xs[i]),
        kind: 'step',
        fromAnchor: 'hole',
        toAnchor: 'hole',
      });
    }
    return {
      axis: 'L',
      role: 'outer',
      holePositions: xs,
      startEdge:
        startVal > 0.2
          ? {
              from: 0,
              to: xs[0],
              value: cleanCoord(startVal),
              kind: 'start-edge',
              fromAnchor: 'outer-edge',
              toAnchor: 'hole',
            }
          : null,
      endEdge:
        endVal > 0.2
          ? {
              from: xs[xs.length - 1],
              to: barDrawing.L,
              value: cleanCoord(endVal),
              kind: 'end-edge',
              fromAnchor: 'hole',
              toAnchor: 'outer-edge',
            }
          : null,
      steps,
      hasDims: true,
    };
  }, [barDrawing]);

  const outerAxis = dimPlan?.outerAxis ?? 'L';
  const outerEdges: [RectEdgeKey, RectEdgeKey] =
    outerAxis === 'L' ? ['top', 'bottom'] : ['left', 'right'];
  const innerEdges: [RectEdgeKey, RectEdgeKey] =
    outerAxis === 'L' ? ['left', 'right'] : ['top', 'bottom'];

  const targetEdges: RectEdgeKey[] = useMemo(() => {
    if (isSingleBar) return ['top'];
    if (selection === 'pair-outer') return outerEdges;
    if (selection === 'pair-inner') return innerEdges;
    return [selection];
  }, [isSingleBar, selection, outerEdges, innerEdges]);

  const primaryEdge: RectEdgeKey = targetEdges[0];
  const primaryIsOuter = isSingleBar ? true : outerEdges.includes(primaryEdge);
  const primarySpan = isSingleBar
    ? (barDrawing?.L ?? 1000)
    : primaryEdge === 'top' || primaryEdge === 'bottom'
      ? (rectDrawing?.outerW ?? 1000)
      : (rectDrawing?.outerH ?? 500);
  const activeWingB = isSingleBar
    ? (barDrawing?.wingB ?? 40)
    : (rectDrawing?.wingB ?? 40);
  const activeHoleEdgeOffset = isSingleBar
    ? (barDrawing?.holeEdgeOffset ?? 20)
    : (rectDrawing?.holeEdgeOffset ?? 20);
  const primaryBarStart = primaryIsOuter ? 0 : activeWingB;
  const primaryBarEnd = primaryIsOuter ? primarySpan : primarySpan - activeWingB;
  const primaryBarLen = Math.max(1, primaryBarEnd - primaryBarStart);

  const primaryOverride = draftHoles.customEdgeHoles?.[primaryEdge];
  const activeMode: EdgeHoleOverrideMode = primaryOverride?.mode ?? 'inherit';

  const edgeHoleCounts = useMemo(() => {
    const counts: Record<RectEdgeKey, number> = { top: 0, bottom: 0, left: 0, right: 0 };
    if (barDrawing) {
      counts.top = barDrawing.holes.length;
      return counts;
    }
    if (rectDrawing) {
      for (const h of rectDrawing.holes) {
        if (h.edge) counts[h.edge] += 1;
      }
    }
    return counts;
  }, [barDrawing, rectDrawing]);

  if (!open) return null;

  const updateTargetOverrides = (
    updater: (prev: CustomEdgeHoleOverride | undefined, edge: RectEdgeKey) => CustomEdgeHoleOverride | undefined,
  ) => {
    setDraftHoles((prev) => {
      const nextMap: CustomEdgeHolesMap = { ...(prev.customEdgeHoles ?? {}) };
      for (const edge of targetEdges) {
        const res = updater(nextMap[edge], edge);
        if (!res || res.mode === 'inherit') {
          delete nextMap[edge];
        } else {
          nextMap[edge] = res;
        }
      }
      return {
        ...prev,
        enabled: true,
        cornerHolesOnly: false,
        customEdgeHoles: sanitizeCustomEdgeHoles(nextMap),
      };
    });
  };

  const captureCurrentHolesForEdge = (edge: RectEdgeKey): CustomFreeHole[] => {
    if (barDrawing) {
      return barDrawing.holes
        .map((h) => ({
          id: makeHoleUid(),
          pos: cleanCoord(h.cx),
          role: (h.role === 'corner' ? 'corner' : 'body') as 'corner' | 'body',
          spec: { ...h.spec },
          edgeOffsetY: cleanCoord(h.cy - barDrawing.lipG),
        }))
        .sort((a, b) => a.pos - b.pos);
    }
    if (!rectDrawing) return [];
    const isHoriz = edge === 'top' || edge === 'bottom';
    const isOuter = outerEdges.includes(edge);
    const list: CustomFreeHole[] = [];
    for (const h of rectDrawing.holes) {
      if (h.edge !== edge) continue;
      const pos = isHoriz ? h.cx : h.cy;
      const edgeOffsetY =
        edge === 'top'
          ? h.cy
          : edge === 'bottom'
            ? cleanCoord(rectDrawing.outerH - h.cy)
            : edge === 'left'
              ? h.cx
              : cleanCoord(rectDrawing.outerW - h.cx);
      list.push({
        id: makeHoleUid(),
        pos: cleanCoord(pos),
        role: isOuter && h.role === 'corner' ? 'corner' : 'body',
        spec: { ...h.spec },
        edgeOffsetY: cleanCoord(edgeOffsetY),
      });
    }
    return list.sort((a, b) => a.pos - b.pos);
  };

  const switchMode = (nextMode: EdgeHoleOverrideMode) => {
    if (nextMode === 'inherit') {
      updateTargetOverrides(() => undefined);
      return;
    }
    if (nextMode === 'rule') {
      updateTargetOverrides((prev) => ({
        mode: 'rule',
        rule: prev?.rule
          ? structuredClone(prev.rule)
          : createRuleFromGlobal(draftHoles, activeHoleEdgeOffset),
      }));
      return;
    }
    // Chế độ Tự do hoàn toàn: nếu chưa có danh sách freeHoles thì tự lấy từ lỗ hiện có
    updateTargetOverrides((prev, edge) => ({
      mode: 'free',
      freeHoles:
        prev?.freeHoles && prev.freeHoles.length > 0
          ? structuredClone(prev.freeHoles)
          : captureCurrentHolesForEdge(edge),
    }));
  };

  const activeRule: EdgeRuleHoleConfig =
    primaryOverride?.rule ?? createRuleFromGlobal(draftHoles, activeHoleEdgeOffset);

  const patchRule = (patch: Partial<EdgeRuleHoleConfig>) => {
    updateTargetOverrides((prev) => {
      const base = prev?.rule
        ? structuredClone(prev.rule)
        : createRuleFromGlobal(draftHoles, activeHoleEdgeOffset);
      return {
        mode: 'rule',
        rule: { ...base, ...patch },
      };
    });
  };

  const activeFreeHoles: CustomFreeHole[] = [...(primaryOverride?.freeHoles ?? [])].sort(
    (a, b) => a.pos - b.pos,
  );

  const setFreeHoles = (nextList: CustomFreeHole[]) => {
    const sorted = [...nextList].sort((a, b) => a.pos - b.pos);
    updateTargetOverrides(() => ({
      mode: 'free',
      freeHoles: sorted.map((h) => ({ ...h, spec: { ...h.spec } })),
    }));
  };

  const handleLoadFromCurrent = () => {
    const captured = captureCurrentHolesForEdge(primaryEdge);
    setFreeHoles(captured);
  };

  const handleSymmetrizeFreeHoles = () => {
    const mid = primarySpan / 2;
    const leftHalf = activeFreeHoles.filter((h) => h.pos <= mid + 0.25);
    const out: CustomFreeHole[] = [];
    for (const h of leftHalf) {
      out.push({ ...h, spec: { ...h.spec } });
      const mirrorPos = cleanCoord(primarySpan - h.pos);
      if (Math.abs(mirrorPos - h.pos) > 0.5) {
        out.push({
          ...h,
          id: makeHoleUid(),
          pos: mirrorPos,
          spec: { ...h.spec },
        });
      }
    }
    setFreeHoles(out);
  };

  const handleAddFreeHole = () => {
    const sorted = activeFreeHoles;
    let newPos = cleanCoord(primarySpan / 2);
    if (sorted.length > 0) {
      const pts = [primaryBarStart, ...sorted.map((h) => h.pos), primaryBarEnd];
      let bestGap = -1;
      let bestMid = newPos;
      for (let i = 0; i < pts.length - 1; i++) {
        const g = pts[i + 1] - pts[i];
        if (g > bestGap) {
          bestGap = g;
          bestMid = (pts[i] + pts[i + 1]) / 2;
        }
      }
      newPos = cleanCoord(bestMid);
    }
    const baseSpec: HoleSpec = { ...draftHoles.bodyHole };
    const added: CustomFreeHole = {
      id: makeHoleUid(),
      pos: newPos,
      role: 'body',
      spec: baseSpec,
      edgeOffsetY: activeHoleEdgeOffset,
    };
    const next = [...sorted, added];
    if (freeSymmetric) {
      const mirrorPos = cleanCoord(primarySpan - newPos);
      if (Math.abs(mirrorPos - newPos) > 1 && !next.some((h) => Math.abs(h.pos - mirrorPos) < 1)) {
        next.push({
          ...added,
          id: makeHoleUid(),
          pos: mirrorPos,
          spec: { ...baseSpec },
        });
      }
    }
    setFreeHoles(next);
  };

  const handleUpdateFreeHoleAt = (
    idx: number,
    updater: (h: CustomFreeHole) => CustomFreeHole,
    syncMirrorPos = false,
  ) => {
    const sorted = activeFreeHoles;
    const oldItem = sorted[idx];
    if (!oldItem) return;
    const updatedItem = updater(oldItem);
    const next = sorted.map((h, i) => (i === idx ? updatedItem : h));

    if (freeSymmetric) {
      const mirrorOld = primarySpan - oldItem.pos;
      const mirrorIdx = sorted.findIndex(
        (h, i) => i !== idx && Math.abs(h.pos - mirrorOld) < 0.6,
      );
      if (mirrorIdx >= 0) {
        next[mirrorIdx] = {
          ...next[mirrorIdx],
          pos: syncMirrorPos ? cleanCoord(primarySpan - updatedItem.pos) : next[mirrorIdx].pos,
          spec: { ...updatedItem.spec },
          edgeOffsetY: updatedItem.edgeOffsetY,
        };
      }
    }
    setFreeHoles(next);
  };

  const handleStepChangeAt = (idx: number, newStepVal: number) => {
    const sorted = activeFreeHoles;
    const prevAnchor = idx === 0 ? primaryBarStart : sorted[idx - 1].pos;
    const nextPos = cleanCoord(
      Math.max(primaryBarStart + 2, Math.min(primaryBarEnd - 2, prevAnchor + newStepVal)),
    );
    const delta = nextPos - sorted[idx].pos;
    const next = sorted.map((h, i) =>
      i < idx
        ? h
        : {
            ...h,
            pos: cleanCoord(Math.max(primaryBarStart + 2, Math.min(primaryBarEnd - 2, h.pos + delta))),
          },
    );
    setFreeHoles(next);
  };

  const handleDeleteFreeHoleAt = (idx: number) => {
    const sorted = activeFreeHoles;
    const target = sorted[idx];
    if (!target) return;
    const mirrorOld = primarySpan - target.pos;
    const next = sorted.filter((h, i) => {
      if (i === idx) return false;
      if (freeSymmetric && Math.abs(h.pos - mirrorOld) < 0.6) return false;
      return true;
    });
    setFreeHoles(next);
  };

  const handleCopyToOppositeEdge = () => {
    if (isSingleBar || targetEdges.length !== 1) return;
    const opp = getOppositeEdge(primaryEdge);
    setDraftHoles((prev) => {
      const nextMap: CustomEdgeHolesMap = { ...(prev.customEdgeHoles ?? {}) };
      const src = nextMap[primaryEdge];
      if (!src || src.mode === 'inherit') {
        delete nextMap[opp];
      } else {
        nextMap[opp] = structuredClone(src);
      }
      return {
        ...prev,
        customEdgeHoles: sanitizeCustomEdgeHoles(nextMap),
      };
    });
  };

  const handleResetAllEdges = () => {
    setDraftHoles((prev) => ({
      ...prev,
      customEdgeHoles: undefined,
    }));
  };

  // === DỰNG SƠ ĐỒ SVG 4 CẠNH / 1 THANH + DIM TỨC THÌ (CỘT TRÁI — FIT SÁT VIỀN + ZOOM/PAN 1:1) ===
  const svgW = 900;
  const svgH = 620;
  const padT = isSingleBar ? 110 : 84;
  const padB = isSingleBar ? 110 : dimPlan?.hasAsymmetricTopBottom ? 78 : 34;
  const padL = isSingleBar ? 82 : 96;
  const padR = isSingleBar ? 82 : dimPlan?.hasAsymmetricLeftRight ? 96 : 42;
  const availW = svgW - padL - padR;
  const availH = svgH - padT - padB;
  const worldW = isSingleBar ? (barDrawing?.L ?? 1000) : (rectDrawing?.outerW ?? 1000);
  const worldH = isSingleBar ? (barDrawing?.blankHeight ?? 80) : (rectDrawing?.outerH ?? 500);
  const scale = Math.min(availW / Math.max(1, worldW), availH / Math.max(1, worldH));
  const drawW = worldW * scale;
  const drawH = worldH * scale;
  const ox = padL + (availW - drawW) / 2;
  const oy = padT + (availH - drawH) / 2;
  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + y * scale;
  const mapBarY = (y: number) => oy + drawH - y * scale;
  const insetB = activeWingB * scale;

  const vbW = svgW / cam.zoom;
  const vbH = svgH / cam.zoom;
  const vbX = (svgW - vbW) / 2 - cam.panX;
  const vbY = (svgH - vbH) / 2 - cam.panY;

  const handleSvgWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault();
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setCam((prev) => {
      const nextZoom = Math.min(
        MAX_MODAL_ZOOM,
        Math.max(MIN_MODAL_ZOOM, Number((prev.zoom * factor).toFixed(4))),
      );
      if (Math.abs(nextZoom - prev.zoom) < 1e-6) return prev;
      const prevVbW = svgW / prev.zoom;
      const prevVbH = svgH / prev.zoom;
      const unitsPerPx = Math.max(
        prevVbW / Math.max(1, rect.width),
        prevVbH / Math.max(1, rect.height),
      );
      // Tọa độ con trỏ tương đối so với tâm khung SVG (tính bằng đơn vị SVG trước zoom)
      const cxSvg = (e.clientX - (rect.left + rect.width / 2)) * unitsPerPx;
      const cySvg = (e.clientY - (rect.top + rect.height / 2)) * unitsPerPx;
      const worldX = svgW / 2 - prev.panX + cxSvg;
      const worldY = svgH / 2 - prev.panY + cySvg;

      const nextUnitsPerPx = unitsPerPx * (prev.zoom / nextZoom);
      const nextCxSvg = (e.clientX - (rect.left + rect.width / 2)) * nextUnitsPerPx;
      const nextCySvg = (e.clientY - (rect.top + rect.height / 2)) * nextUnitsPerPx;
      return {
        zoom: nextZoom,
        panX: svgW / 2 + nextCxSvg - worldX,
        panY: svgH / 2 + nextCySvg - worldY,
      };
    });
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: cam.panX,
      startPanY: cam.panY,
      moved: false,
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dxPx = e.clientX - drag.startX;
    const dyPx = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dxPx, dyPx) < 4) return;
      drag.moved = true;
      setIsPanning(true);
      try {
        svgRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Bỏ qua nếu môi trường test không hỗ trợ pointer capture
      }
    }
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const rect = svgEl.getBoundingClientRect();
    const unitsPerPx = Math.max(vbW / Math.max(1, rect.width), vbH / Math.max(1, rect.height));
    setCam((prev) => ({
      ...prev,
      panX: drag.startPanX + dxPx * unitsPerPx,
      panY: drag.startPanY + dyPx * unitsPerPx,
    }));
  };

  const handleSvgPointerUpOrCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.moved) {
      try {
        svgRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    dragRef.current = null;
    setIsPanning(false);
  };

  const isEdgeSelected = (e: RectEdgeKey) => targetEdges.includes(e);
  const getEdgeStatusColor = (e: RectEdgeKey): string => {
    const m = draftHoles.customEdgeHoles?.[e]?.mode ?? 'inherit';
    if (m === 'free') return 'bg-amber-400';
    if (m === 'rule') return 'bg-sky-400';
    return 'bg-slate-600';
  };

  const roundDimEnabled = getRoundDim(globalSettings);
  const highlightedFreePos =
    activeMode === 'free' && activeFreeHoleIdx !== null
      ? activeFreeHoles[activeFreeHoleIdx]?.pos ?? null
      : null;

  const isHighlightedSegment = (
    edgeKey: RectEdgeKey,
    item: FullEdgeDimSegmentItem,
  ): boolean => {
    if (activeMode !== 'free' || activeFreeHoleIdx === null) return false;
    if (!isEdgeSelected(edgeKey)) return false;
    return item.targetHoleIndex === activeFreeHoleIdx;
  };

  const renderCadTick = (cx: number, cy: number, color: string, bold = false) => {
    const d = bold ? 4.2 : 3.2;
    return (
      <line
        x1={cx - d}
        y1={cy + d}
        x2={cx + d}
        y2={cy - d}
        stroke={color}
        strokeWidth={bold ? 1.8 : 1.15}
        vectorEffect="non-scaling-stroke"
      />
    );
  };

  const renderSvgDimChainHoriz = (
    edgeKey: 'top' | 'bottom',
    chain: AxisHoleDimChain | null,
    yLine: number,
    yOrigin: number,
    isBottom: boolean,
  ) => {
    if (!chain || !chain.hasDims) return null;
    const layout = computeFullEdgeDimLayout({
      chain,
      mapCoord: mapX,
      orientation: 'horiz',
      roundDim: roundDimEnabled,
      fontSize: 10.5,
    });
    if (layout.items.length === 0) return null;

    const selected = isEdgeSelected(edgeKey);
    const baseLineColor = selected ? '#38bdf8' : '#64748b';
    const baseExtColor = selected ? '#38bdf8' : '#475569';
    const dir = isBottom ? 1 : -1;
    const extStartY = yOrigin + dir * 2.5;
    const extEndY = yLine + dir * 5;

    const highlightedItem = layout.items.find((it) => isHighlightedSegment(edgeKey, it)) ?? null;

    return (
      <g className="pointer-events-none" opacity={selected ? 1 : 0.72}>
        {/* Đường gióng thẳng xuống mép & từng tim lỗ */}
        {layout.ticksPx.map((tx, ti) => {
          const isHlTick =
            highlightedItem !== null &&
            (Math.abs(tx - highlightedItem.fromPx) <= 0.6 ||
              Math.abs(tx - highlightedItem.toPx) <= 0.6);
          return (
            <line
              key={`eh-${edgeKey}-${ti}`}
              x1={tx}
              y1={extStartY}
              x2={tx}
              y2={extEndY}
              stroke={isHlTick ? '#fbbf24' : baseExtColor}
              strokeOpacity={isHlTick ? 0.95 : 0.6}
              strokeWidth={isHlTick ? 1.25 : 0.8}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}

        {/* Đường kích thước liên tục 100% suốt chuỗi */}
        <line
          x1={layout.spanStartPx}
          y1={yLine}
          x2={layout.spanEndPx}
          y2={yLine}
          stroke={baseLineColor}
          strokeWidth={1.05}
          vectorEffect="non-scaling-stroke"
        />

        {/* Đoạn tô sáng nổi bật nhịp đang chỉnh */}
        {highlightedItem && (
          <line
            x1={highlightedItem.fromPx}
            y1={yLine}
            x2={highlightedItem.toPx}
            y2={yLine}
            stroke="#fbbf24"
            strokeWidth={2.2}
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* Gạch chéo mốc chuẩn CAD 45° tại 100% mốc */}
        {layout.ticksPx.map((tx, ti) => {
          const isHlTick =
            highlightedItem !== null &&
            (Math.abs(tx - highlightedItem.fromPx) <= 0.6 ||
              Math.abs(tx - highlightedItem.toPx) <= 0.6);
          return (
            <g key={`th-${edgeKey}-${ti}`}>
              {renderCadTick(tx, yLine, isHlTick ? '#fbbf24' : baseLineColor, isHlTick)}
            </g>
          );
        })}

        {/* 100% nhãn bước lỗ, tự so le theo staggerLevel để không đè chữ */}
        {layout.items.map((it) => {
          const isHl = isHighlightedSegment(edgeKey, it);
          const staggerOffset = it.staggerLevel * 14;
          const textY = isBottom
            ? yLine + 13 + staggerOffset
            : yLine - 6 - staggerOffset;
          const boxW = Math.max(18, it.label.length * 6.6 + 6);
          const boxH = 12.5;
          const fillText = isHl
            ? '#fef08a'
            : it.kind === 'step'
              ? selected
                ? '#f1f5f9'
                : '#cbd5e1'
              : '#7dd3fc';
          return (
            <g key={`lh-${edgeKey}-${it.key}`}>
              {it.staggerLevel > 0 && (
                <line
                  x1={it.midPx}
                  y1={yLine}
                  x2={it.midPx}
                  y2={isBottom ? textY - 9.5 : textY + 2}
                  stroke={isHl ? '#fbbf24' : baseExtColor}
                  strokeOpacity={0.55}
                  strokeWidth={0.75}
                  strokeDasharray="2 2"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              <rect
                x={it.midPx - boxW / 2}
                y={textY - 9.5}
                width={boxW}
                height={boxH}
                rx={2.5}
                fill={isHl ? '#451a03' : '#171D25'}
                fillOpacity={isHl ? 0.96 : 0.88}
                stroke={isHl ? '#fbbf24' : 'none'}
                strokeWidth={isHl ? 1 : 0}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={it.midPx}
                y={textY}
                textAnchor="middle"
                fontSize={10.5}
                fontWeight={isHl ? 700 : 600}
                fill={fillText}
              >
                {it.label}
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  const renderSvgDimChainVert = (
    edgeKey: 'left' | 'right',
    chain: AxisHoleDimChain | null,
    xLine: number,
    xOrigin: number,
    isRight: boolean,
  ) => {
    if (!chain || !chain.hasDims) return null;
    const layout = computeFullEdgeDimLayout({
      chain,
      mapCoord: mapY,
      orientation: 'vert',
      roundDim: roundDimEnabled,
      fontSize: 10.5,
    });
    if (layout.items.length === 0) return null;

    const selected = isEdgeSelected(edgeKey);
    const baseLineColor = selected ? '#38bdf8' : '#64748b';
    const baseExtColor = selected ? '#38bdf8' : '#475569';
    const dir = isRight ? 1 : -1;
    const extStartX = xOrigin + dir * 2.5;
    const extEndX = xLine + dir * 5;
    const anchor = isRight ? 'start' : 'end';

    const highlightedItem = layout.items.find((it) => isHighlightedSegment(edgeKey, it)) ?? null;

    return (
      <g className="pointer-events-none" opacity={selected ? 1 : 0.72}>
        {/* Đường gióng ngang sang mép & từng tim lỗ */}
        {layout.ticksPx.map((ty, ti) => {
          const isHlTick =
            highlightedItem !== null &&
            (Math.abs(ty - highlightedItem.fromPx) <= 0.6 ||
              Math.abs(ty - highlightedItem.toPx) <= 0.6);
          return (
            <line
              key={`ev-${edgeKey}-${ti}`}
              x1={extStartX}
              y1={ty}
              x2={extEndX}
              y2={ty}
              stroke={isHlTick ? '#fbbf24' : baseExtColor}
              strokeOpacity={isHlTick ? 0.95 : 0.6}
              strokeWidth={isHlTick ? 1.25 : 0.8}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}

        {/* Đường kích thước dọc liên tục 100% suốt chuỗi */}
        <line
          x1={xLine}
          y1={layout.spanStartPx}
          x2={xLine}
          y2={layout.spanEndPx}
          stroke={baseLineColor}
          strokeWidth={1.05}
          vectorEffect="non-scaling-stroke"
        />

        {/* Đoạn tô sáng nổi bật nhịp đang chỉnh */}
        {highlightedItem && (
          <line
            x1={xLine}
            y1={highlightedItem.fromPx}
            x2={xLine}
            y2={highlightedItem.toPx}
            stroke="#fbbf24"
            strokeWidth={2.2}
            vectorEffect="non-scaling-stroke"
          />
        )}

        {/* Gạch chéo mốc chuẩn CAD 45° tại 100% mốc */}
        {layout.ticksPx.map((ty, ti) => {
          const isHlTick =
            highlightedItem !== null &&
            (Math.abs(ty - highlightedItem.fromPx) <= 0.6 ||
              Math.abs(ty - highlightedItem.toPx) <= 0.6);
          return (
            <g key={`tv-${edgeKey}-${ti}`}>
              {renderCadTick(xLine, ty, isHlTick ? '#fbbf24' : baseLineColor, isHlTick)}
            </g>
          );
        })}

        {/* 100% nhãn bước lỗ cạnh dọc, tự so le ngang theo staggerLevel */}
        {layout.items.map((it) => {
          const isHl = isHighlightedSegment(edgeKey, it);
          const staggerOffset = it.staggerLevel * 30;
          const tx = isRight ? xLine + 7 + staggerOffset : xLine - 7 - staggerOffset;
          const boxW = Math.max(18, it.label.length * 6.6 + 6);
          const boxH = 12.5;
          const boxX = isRight ? tx - 3 : tx - boxW + 3;
          const fillText = isHl
            ? '#fef08a'
            : it.kind === 'step'
              ? selected
                ? '#f1f5f9'
                : '#cbd5e1'
              : '#7dd3fc';
          return (
            <g key={`lv-${edgeKey}-${it.key}`}>
              {it.staggerLevel > 0 && (
                <line
                  x1={xLine}
                  y1={it.midPx}
                  x2={isRight ? boxX : boxX + boxW}
                  y2={it.midPx}
                  stroke={isHl ? '#fbbf24' : baseExtColor}
                  strokeOpacity={0.55}
                  strokeWidth={0.75}
                  strokeDasharray="2 2"
                  vectorEffect="non-scaling-stroke"
                />
              )}
              <rect
                x={boxX}
                y={it.midPx - boxH / 2}
                width={boxW}
                height={boxH}
                rx={2.5}
                fill={isHl ? '#451a03' : '#171D25'}
                fillOpacity={isHl ? 0.96 : 0.88}
                stroke={isHl ? '#fbbf24' : 'none'}
                strokeWidth={isHl ? 1 : 0}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={tx}
                y={it.midPx + 3.5}
                textAnchor={anchor}
                fontSize={10.5}
                fontWeight={isHl ? 700 : 600}
                fill={fillText}
              >
                {it.label}
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  const lastFreePos = activeFreeHoles.length > 0 ? activeFreeHoles[activeFreeHoles.length - 1].pos : null;
  const tailRemain = lastFreePos !== null ? cleanCoord(primaryBarEnd - lastFreePos) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex h-[96vh] w-[98vw] max-w-none flex-col overflow-hidden rounded-xl border border-slate-700 bg-[#111720] text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-800 bg-[#0B0F16] px-4 py-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                {isSingleBar ? 'Sửa lỗ tự do trên thanh' : 'Sửa lỗ từng cạnh và tự do'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {isSingleBar
                  ? 'Chỉnh tọa độ từng lỗ (X, bước ΔX, tim Y, cỡ lỗ) trực tiếp trên thanh · Đồng bộ 2D, Phôi 2D, 3D, PDF và cắt CNC'
                  : 'Chọn cạnh ở cột phải hoặc bấm trực tiếp trên sơ đồ · Chỉnh quy luật riêng hoặc tọa độ từng lỗ (đồng bộ 2D, Phôi 2D, 3D, PDF và cắt CNC)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
            title="Đóng (ESC)"
            aria-label="Đóng hộp thoại sửa lỗ"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body 2 cột: Trái bản vẽ rộng toàn khung, Phải 540px sát bảng tọa độ đọc rõ 100% chữ số */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-800 lg:grid-cols-[minmax(0,1fr)_540px] lg:divide-x lg:divide-y-0">
          {/* === CỘT TRÁI: SƠ ĐỒ 4 CẠNH HOẶC 1 THANH + DIM TỨC THÌ (KHÓA CỨNG SVG) === */}
          <div className="flex min-h-0 flex-col gap-2 overflow-hidden bg-[#0D1219] p-3">
            {isSingleBar && barDrawing && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/40 bg-sky-950/35 px-3 py-1.5 text-[11px]">
                <span className="font-semibold text-sky-200">
                  {barDrawing.barShape === 'u'
                    ? `Thanh U ${formatCleanNumber(barDrawing.wingA)}×${formatCleanNumber(barDrawing.wingB)}×${formatCleanNumber(barDrawing.lipG)}`
                    : `Thanh V ${formatCleanNumber(barDrawing.wingA)}×${formatCleanNumber(barDrawing.wingB)}`}
                  {' · '}L = {formatCleanNumber(barDrawing.L)} mm
                </span>
                <span className="text-slate-300">
                  Hiện có <strong className="text-amber-300">{barDrawing.holes.length} lỗ</strong> trên cánh B
                </span>
              </div>
            )}

            {/* Sơ đồ 4 cạnh / 1 thanh + DIM tức thì có Zoom & Pan 1:1 mượt */}
            <div className="relative min-h-[260px] flex-1 overflow-hidden rounded-lg border border-slate-800 bg-[#171D25]">
              {/* Cụm nút điều khiển Zoom (- / % / + / Fit) */}
              <div className="absolute right-2.5 top-2.5 z-10 flex items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-950/85 p-1 shadow-lg backdrop-blur-xs">
                <button
                  type="button"
                  onClick={() => zoomByFactor(1 / 1.25)}
                  title="Thu nhỏ (-)"
                  className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[40px] text-center text-[10.5px] font-semibold tabular-nums text-slate-200">
                  {Math.round(cam.zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => zoomByFactor(1.25)}
                  title="Phóng to (+)"
                  className="rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <div className="mx-0.5 h-3.5 w-px bg-slate-700" />
                <button
                  type="button"
                  onClick={resetFitView}
                  title="Fit sát viền"
                  className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10.5px] font-medium text-sky-300 hover:bg-slate-800 hover:text-sky-200"
                >
                  <Maximize2 className="h-3 w-3" />
                  <span>Fit</span>
                </button>
              </div>

              <svg
                ref={svgRef}
                viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
                preserveAspectRatio="xMidYMid meet"
                onWheel={handleSvgWheel}
                onPointerDown={handleSvgPointerDown}
                onPointerMove={handleSvgPointerMove}
                onPointerUp={handleSvgPointerUpOrCancel}
                onPointerCancel={handleSvgPointerUpOrCancel}
                onDoubleClick={resetFitView}
                className={`h-full w-full select-none touch-none ${
                  isPanning ? 'cursor-grabbing' : 'cursor-grab'
                }`}
              >
                {isSingleBar && barDrawing ? (
                  <>
                    {/* Biên phôi thực tế của Thanh V / Thanh U */}
                    <path
                      d={polylineToSvgPath(barDrawing.flatContour, (x, y) => ({
                        x: mapX(x),
                        y: mapBarY(y),
                      }))}
                      fill="rgba(56,189,248,0.08)"
                      stroke="#e2e8f0"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                    {/* Đường chấn */}
                    {barDrawing.bendGuides.map((g, gi) => (
                      <line
                        key={`bg-${gi}`}
                        x1={mapX(g.x1)}
                        y1={mapBarY(g.y1)}
                        x2={mapX(g.x2)}
                        y2={mapBarY(g.y2)}
                        stroke="#f59e0b"
                        strokeWidth={1}
                        strokeDasharray="6 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                    {/* Lỗ bulong trên cánh B */}
                    {barDrawing.holes.map((h, i) => {
                      const isActiveHole =
                        highlightedFreePos !== null &&
                        Math.abs(h.cx - highlightedFreePos) <= 0.3;
                      const stroke = isActiveHole ? '#fbbf24' : '#fde047';
                      const hx = mapX(h.cx);
                      const hy = mapBarY(h.cy);
                      if (h.spec.shape === 'round') {
                        const r = Math.max(1.5, (h.spec.diameter / 2) * scale);
                        return (
                          <g key={i}>
                            {isActiveHole && (
                              <circle
                                cx={hx}
                                cy={hy}
                                r={r + 4.5}
                                fill="rgba(251, 191, 36, 0.22)"
                                stroke="#fbbf24"
                                strokeWidth={1.5}
                                vectorEffect="non-scaling-stroke"
                              />
                            )}
                            <circle
                              cx={hx}
                              cy={hy}
                              r={r}
                              fill="#171D25"
                              stroke={stroke}
                              strokeWidth={isActiveHole ? 2 : 1.4}
                              vectorEffect="non-scaling-stroke"
                            />
                          </g>
                        );
                      }
                      const poly = createOvalHolePolyline(
                        h.cx,
                        h.cy,
                        h.spec.ovalWidth,
                        h.spec.ovalLength,
                        h.rotationRad,
                        'hole-body',
                      );
                      return (
                        <g key={i}>
                          {isActiveHole && (
                            <circle
                              cx={hx}
                              cy={hy}
                              r={Math.max(6, (h.spec.ovalLength / 2) * scale + 4)}
                              fill="rgba(251, 191, 36, 0.22)"
                              stroke="#fbbf24"
                              strokeWidth={1.5}
                              vectorEffect="non-scaling-stroke"
                            />
                          )}
                          <path
                            d={polylineToSvgPath(poly, (x, y) => ({
                              x: mapX(x),
                              y: mapBarY(y),
                            }))}
                            fill="#171D25"
                            stroke={stroke}
                            strokeWidth={isActiveHole ? 2 : 1.4}
                            vectorEffect="non-scaling-stroke"
                          />
                        </g>
                      );
                    })}
                    {/* Chuỗi DIM liên tục phía trên thanh */}
                    {renderSvgDimChainHoriz('top', barDimChain, oy - 24, oy, false)}
                    <text
                      x={ox + drawW / 2}
                      y={oy + drawH + 30}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={700}
                      fill="#f8fafc"
                    >
                      L = {formatCleanNumber(barDrawing.L)} mm · Khổ phẳng {formatCleanNumber(barDrawing.blankHeight)} mm
                    </text>
                  </>
                ) : (
                  rectDrawing &&
                  dimPlan && (
                    <>
                      {/* Khung ngoài & khung trong */}
                      <rect
                        x={ox}
                        y={oy}
                        width={drawW}
                        height={drawH}
                        fill="rgba(56,189,248,0.05)"
                        stroke="#e2e8f0"
                        strokeWidth={1.4}
                        vectorEffect="non-scaling-stroke"
                      />
                      <rect
                        x={ox + insetB}
                        y={oy + insetB}
                        width={rectDrawing.innerW * scale}
                        height={rectDrawing.innerH * scale}
                        fill="#171D25"
                        stroke="#38bdf8"
                        strokeWidth={1}
                        vectorEffect="non-scaling-stroke"
                      />

                      {/* 4 vùng cạnh tương tác + highlight cạnh đang chọn */}
                      {(
                        [
                          {
                            edge: 'top' as RectEdgeKey,
                            x: ox + (outerAxis === 'W' ? insetB : 0),
                            y: oy,
                            w: outerAxis === 'W' ? drawW - 2 * insetB : drawW,
                            h: insetB,
                          },
                          {
                            edge: 'bottom' as RectEdgeKey,
                            x: ox + (outerAxis === 'W' ? insetB : 0),
                            y: oy + drawH - insetB,
                            w: outerAxis === 'W' ? drawW - 2 * insetB : drawW,
                            h: insetB,
                          },
                          {
                            edge: 'left' as RectEdgeKey,
                            x: ox,
                            y: oy + (outerAxis === 'L' ? insetB : 0),
                            w: insetB,
                            h: outerAxis === 'L' ? drawH - 2 * insetB : drawH,
                          },
                          {
                            edge: 'right' as RectEdgeKey,
                            x: ox + drawW - insetB,
                            y: oy + (outerAxis === 'L' ? insetB : 0),
                            w: insetB,
                            h: outerAxis === 'L' ? drawH - 2 * insetB : drawH,
                          },
                        ]
                      ).map((r) => {
                        const sel = isEdgeSelected(r.edge);
                        return (
                          <rect
                            key={r.edge}
                            x={r.x}
                            y={r.y}
                            width={Math.max(2, r.w)}
                            height={Math.max(2, r.h)}
                            fill={sel ? 'rgba(56, 189, 248, 0.22)' : 'transparent'}
                            stroke={sel ? '#38bdf8' : 'none'}
                            strokeWidth={sel ? 1.5 : 0}
                            vectorEffect="non-scaling-stroke"
                            className="cursor-pointer transition-colors hover:fill-sky-400/15"
                            onClick={(e) => {
                              if (dragRef.current?.moved) return;
                              e.stopPropagation();
                              setSelection(r.edge);
                            }}
                          />
                        );
                      })}

                      {/* 4 đường ghép thanh */}
                      {outerAxis === 'L' ? (
                        <g stroke="#94a3b8" strokeWidth={1}>
                          <line x1={ox} y1={oy + insetB} x2={ox + insetB} y2={oy + insetB} vectorEffect="non-scaling-stroke" />
                          <line x1={ox + drawW - insetB} y1={oy + insetB} x2={ox + drawW} y2={oy + insetB} vectorEffect="non-scaling-stroke" />
                          <line x1={ox} y1={oy + drawH - insetB} x2={ox + insetB} y2={oy + drawH - insetB} vectorEffect="non-scaling-stroke" />
                          <line x1={ox + drawW - insetB} y1={oy + drawH - insetB} x2={ox + drawW} y2={oy + drawH - insetB} vectorEffect="non-scaling-stroke" />
                        </g>
                      ) : (
                        <g stroke="#94a3b8" strokeWidth={1}>
                          <line x1={ox + insetB} y1={oy} x2={ox + insetB} y2={oy + insetB} vectorEffect="non-scaling-stroke" />
                          <line x1={ox + drawW - insetB} y1={oy} x2={ox + drawW - insetB} y2={oy + insetB} vectorEffect="non-scaling-stroke" />
                          <line x1={ox + insetB} y1={oy + drawH - insetB} x2={ox + insetB} y2={oy + drawH} vectorEffect="non-scaling-stroke" />
                          <line x1={ox + drawW - insetB} y1={oy + drawH - insetB} x2={ox + drawW - insetB} y2={oy + drawH} vectorEffect="non-scaling-stroke" />
                        </g>
                      )}

                      {/* Lỗ đột thực tế + tô sáng lỗ đang chỉnh ở chế độ Tự do */}
                      {rectDrawing.holes.map((h, i) => {
                        const highlight = h.edge ? isEdgeSelected(h.edge) : false;
                        const holeAxisCoord =
                          h.edge === 'top' || h.edge === 'bottom' ? h.cx : h.cy;
                        const isActiveHole =
                          highlight &&
                          highlightedFreePos !== null &&
                          Math.abs(holeAxisCoord - highlightedFreePos) <= 0.3;
                        const stroke = isActiveHole ? '#fbbf24' : highlight ? '#fde047' : '#94a3b8';
                        const hx = mapX(h.cx);
                        const hy = mapY(h.cy);
                        if (h.spec.shape === 'round') {
                          const r = Math.max(1.5, (h.spec.diameter / 2) * scale);
                          return (
                            <g key={i}>
                              {isActiveHole && (
                                <circle
                                  cx={hx}
                                  cy={hy}
                                  r={r + 4.5}
                                  fill="rgba(251, 191, 36, 0.22)"
                                  stroke="#fbbf24"
                                  strokeWidth={1.5}
                                  vectorEffect="non-scaling-stroke"
                                />
                              )}
                              <circle
                                cx={hx}
                                cy={hy}
                                r={r}
                                fill="#171D25"
                                stroke={stroke}
                                strokeWidth={isActiveHole ? 2 : highlight ? 1.4 : 1}
                                vectorEffect="non-scaling-stroke"
                              />
                            </g>
                          );
                        }
                        const poly = createOvalHolePolyline(
                          h.cx,
                          h.cy,
                          h.spec.ovalWidth,
                          h.spec.ovalLength,
                          h.rotationRad,
                          'hole-body',
                        );
                        return (
                          <g key={i}>
                            {isActiveHole && (
                              <circle
                                cx={hx}
                                cy={hy}
                                r={Math.max(6, (h.spec.ovalLength / 2) * scale + 4)}
                                fill="rgba(251, 191, 36, 0.22)"
                                stroke="#fbbf24"
                                strokeWidth={1.5}
                                vectorEffect="non-scaling-stroke"
                              />
                            )}
                            <path
                              d={polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
                              fill="#171D25"
                              stroke={stroke}
                              strokeWidth={isActiveHole ? 2 : highlight ? 1.4 : 1}
                              vectorEffect="non-scaling-stroke"
                            />
                          </g>
                        );
                      })}

                      {/* DIM tức thì 4 cạnh — đủ 100% bước lỗ + đường gióng + gạch chéo CAD + tự so le */}
                      {renderSvgDimChainHoriz('top', dimPlan.top, oy - 22, oy, false)}
                      {dimPlan.bottom &&
                        renderSvgDimChainHoriz('bottom', dimPlan.bottom, oy + drawH + 22, oy + drawH, true)}
                      {renderSvgDimChainVert('left', dimPlan.left, ox - 22, ox, false)}
                      {dimPlan.right &&
                        renderSvgDimChainVert('right', dimPlan.right, ox + drawW + 22, ox + drawW, true)}

                      {/* Chú thích kích thước tổng */}
                      <text x={ox + drawW / 2} y={oy - 58} textAnchor="middle" fontSize={12} fontWeight={700} fill="#f8fafc">
                        {formatCleanNumber(rectDrawing.outerW)} × {formatCleanNumber(rectDrawing.outerH)} mm
                      </text>
                    </>
                  )
                )}
              </svg>

              {/* Gợi ý thao tác gọn góc dưới trái */}
              <div className="pointer-events-none absolute bottom-2 left-2.5 rounded bg-slate-950/75 px-2 py-0.5 text-[10px] text-slate-400">
                {isSingleBar
                  ? 'Lăn chuột để Zoom · Kéo thả để Pan · Nháy đúp để Fit'
                  : 'Lăn chuột để Zoom · Kéo thả để Pan · Click cạnh để chọn · Nháy đúp để Fit'}
              </div>
            </div>

            {/* Cảnh báo tức thì */}
            {draftComputed.messages.length > 0 && (
              <div className="max-h-24 shrink-0 space-y-1 overflow-y-auto">
                {draftComputed.messages.map((m, i) => (
                  <div
                    key={i}
                    className={`flex items-start gap-1.5 rounded border px-2 py-1 text-[10.5px] font-medium ${
                      m.severity === 'error'
                        ? 'border-red-500/80 bg-red-950/80 text-red-100'
                        : m.severity === 'warning'
                          ? 'border-amber-500/70 bg-amber-950/75 text-amber-100'
                          : 'border-sky-500/50 bg-sky-950/60 text-sky-200'
                    }`}
                  >
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>{m.message}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* === CỘT PHẢI: CHỌN CẠNH + CHẾ ĐỘ SỬA LỖ + BẢNG TỌA ĐỘ (540px RỘNG RÕ SỐ) === */}
          <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto bg-[#111720] p-3.5">
            {/* Bộ chọn nhanh cặp cạnh & từng cạnh — đặt ngay đầu cột phải sát bảng tọa độ (tự ẩn khi chế độ 1 thanh) */}
            {!isSingleBar ? (
              <div className="shrink-0 space-y-1.5 rounded-lg border border-slate-800 bg-[#0D1219] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-white">
                    Đang chỉnh:{' '}
                    <span className="text-sky-300">
                      {targetEdges.map((e) => RECT_EDGE_LABELS[e]).join(' và ')}
                    </span>{' '}
                    <span className="text-[11px] font-normal text-slate-400">
                      ({primaryIsOuter ? 'Cạnh phủ' : 'Cạnh lọt lòng'} · dài{' '}
                      {formatCleanNumber(primaryBarLen)} mm)
                    </span>
                  </div>
                  {targetEdges.length === 1 && (
                    <button
                      type="button"
                      onClick={handleCopyToOppositeEdge}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10.5px] font-medium text-slate-200 transition-colors hover:border-sky-500/60 hover:text-white"
                      title="Sao chép cấu hình cạnh này sang cạnh đối diện"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      Chép sang {RECT_EDGE_LABELS[getOppositeEdge(primaryEdge)]}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelection('pair-outer')}
                    className={`rounded-md border px-2.5 py-1.5 text-center text-[11px] font-medium transition-colors ${
                      selection === 'pair-outer'
                        ? 'border-sky-400 bg-sky-600/25 text-sky-100'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span>2 Cạnh phủ</span>{' '}
                    <span className="text-[10.5px] text-slate-400">
                      ({outerAxis === 'L' ? 'Trên · Dưới' : 'Trái · Phải'})
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelection('pair-inner')}
                    className={`rounded-md border px-2.5 py-1.5 text-center text-[11px] font-medium transition-colors ${
                      selection === 'pair-inner'
                        ? 'border-sky-400 bg-sky-600/25 text-sky-100'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span>2 Cạnh lọt lòng</span>{' '}
                    <span className="text-[10.5px] text-slate-400">
                      ({outerAxis === 'L' ? 'Trái · Phải' : 'Trên · Dưới'})
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {(['top', 'bottom', 'left', 'right'] as RectEdgeKey[]).map((e) => {
                    const active = selection === e;
                    const roleLbl = outerEdges.includes(e) ? 'Phủ' : 'Lọt';
                    return (
                      <button
                        key={e}
                        type="button"
                        onClick={() => setSelection(e)}
                        className={`flex items-center justify-between rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                            : isEdgeSelected(e)
                              ? 'border-sky-500/60 bg-sky-950/50 text-sky-200'
                              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span className={`h-2 w-2 rounded-full ${getEdgeStatusColor(e)}`} />
                          {RECT_EDGE_LABELS[e]}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {roleLbl}·{edgeHoleCounts[e]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="text-xs font-semibold text-white">
                Đang chỉnh: <span className="text-sky-300">Cánh đột lỗ B</span>{' '}
                <span className="text-[11px] font-normal text-slate-400">
                  (dài {formatCleanNumber(primaryBarLen)} mm)
                </span>
              </div>
            )}

            {/* Tab chế độ — nằm gọn 1 dòng trên 540px */}
            <div className={`grid shrink-0 gap-1.5 ${isSingleBar ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {(
                isSingleBar
                  ? [
                      { id: 'inherit', lbl: 'Quy luật chung' },
                      { id: 'free', lbl: 'Tự do hoàn toàn' },
                    ]
                  : [
                      { id: 'inherit', lbl: 'Quy luật chung' },
                      { id: 'rule', lbl: 'Quy luật riêng' },
                      { id: 'free', lbl: 'Tự do hoàn toàn' },
                    ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchMode(tab.id as EdgeHoleOverrideMode)}
                  className={`whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition-colors ${
                    activeMode === tab.id
                      ? tab.id === 'free'
                        ? 'border-amber-400 bg-amber-600 text-white'
                        : 'border-sky-400 bg-sky-600 text-white'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {tab.lbl}
                </button>
              ))}
            </div>

            {/* CHẾ ĐỘ 1: THEO QUY LUẬT CHUNG */}
            {activeMode === 'inherit' && (
              <div className="rounded-lg border border-slate-800 bg-[#0D1219] p-3 text-xs text-slate-300">
                <p className="font-medium text-slate-200">
                  {isSingleBar
                    ? 'Thanh đang dùng quy luật chia lỗ chung.'
                    : 'Cạnh đang dùng quy luật chia lỗ chung của toàn bích.'}
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {isSingleBar ? (
                    <>
                      Chọn <strong className="text-amber-300">Tự do hoàn toàn</strong> để chỉnh tọa độ X, bước lỗ ΔX, tim Y và cỡ riêng cho từng lỗ trên thanh.
                    </>
                  ) : (
                    <>
                      Chọn <strong className="text-sky-300">Quy luật riêng</strong> để đổi riêng kiểu chia, cỡ lỗ hoặc tim Y, hoặc chọn{' '}
                      <strong className="text-amber-300">Tự do hoàn toàn</strong> để chỉnh tọa độ từng lỗ một.
                    </>
                  )}
                </p>
              </div>
            )}

            {/* CHẾ ĐỘ 2: QUY LUẬT RIÊNG */}
            {activeMode === 'rule' && (
              <div className="space-y-2.5">
                <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-700 bg-[#0D1219] px-3 py-1.5 text-xs font-medium text-slate-200">
                  <span>Đột lỗ trên cạnh này</span>
                  <input
                    type="checkbox"
                    checked={activeRule.enabled}
                    onChange={(e) => patchRule({ enabled: e.target.checked })}
                    className="accent-sky-400"
                  />
                </label>

                {activeRule.enabled && (
                  <>
                    <div>
                      <span className="mb-1 block text-[10.5px] font-medium text-slate-400">
                        Kiểu chia lỗ riêng
                      </span>
                      <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                        {(
                          [
                            { id: 'standard', lbl: 'Tiêu chuẩn' },
                            { id: 'custom', lbl: 'Theo yêu cầu' },
                            { id: 'center-out', lbl: 'Từ tâm ra biên' },
                            { id: 'center-one', lbl: '1 lỗ giữa' },
                          ] as Array<{ id: HoleMode; lbl: string }>
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => patchRule({ mode: m.id, cornerHolesOnly: false })}
                            className={`rounded border px-1.5 py-1 text-[10.5px] font-medium ${
                              activeRule.mode === m.id && !activeRule.cornerHolesOnly
                                ? 'border-sky-400 bg-sky-600 text-white'
                                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                            }`}
                          >
                            {m.lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    {(activeRule.mode === 'custom' || activeRule.mode === 'center-out') &&
                      !activeRule.cornerHolesOnly && (
                        <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/20 p-2">
                          <div>
                            <label className="mb-0.5 block text-[10px] text-slate-400">
                              Bước P (mm)
                            </label>
                            <NumericDraftInput
                              value={activeRule.customStep}
                              allowEmpty
                              min={15}
                              max={600}
                              placeholder="VD: 150"
                              onLiveValid={(v) => patchRule({ customStep: v })}
                              onCommit={(v) => patchRule({ customStep: v })}
                              className={INPUT_CLS}
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] text-slate-400">
                              Mép Min
                            </label>
                            <NumericDraftInput
                              value={activeRule.edgeMin}
                              allowEmpty
                              min={0}
                              max={300}
                              placeholder="VD: 50"
                              onLiveValid={(v) => patchRule({ edgeMin: v })}
                              onCommit={(v) => patchRule({ edgeMin: v })}
                              className={INPUT_CLS}
                            />
                          </div>
                          <div>
                            <label className="mb-0.5 block text-[10px] text-slate-400">
                              Mép Max
                            </label>
                            <NumericDraftInput
                              value={activeRule.edgeMax}
                              allowEmpty
                              min={0}
                              max={500}
                              placeholder="VD: 150"
                              onLiveValid={(v) => patchRule({ edgeMax: v })}
                              onCommit={(v) => patchRule({ edgeMax: v })}
                              className={INPUT_CLS}
                            />
                          </div>
                        </div>
                      )}

                    {/* Tim lỗ Y riêng & cờ góc (cho Cạnh phủ) */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="rounded-lg border border-slate-700 bg-[#0D1219] p-2">
                        <div className="mb-1 flex items-center justify-between">
                          <span className="text-[10.5px] font-medium text-slate-400">
                            Tim lỗ Y cách mép (mm)
                          </span>
                          <button
                            type="button"
                            onClick={() => patchRule({ holeEdgeOffset: null })}
                            className="text-[10px] text-sky-400 hover:underline"
                          >
                            Mặc định ({formatCleanNumber(activeHoleEdgeOffset)})
                          </button>
                        </div>
                        <NumericDraftInput
                          value={activeRule.holeEdgeOffset}
                          allowEmpty
                          min={2}
                          max={Math.max(4, activeWingB - 2)}
                          placeholder={formatCleanNumber(activeHoleEdgeOffset)}
                          onLiveValid={(v) => patchRule({ holeEdgeOffset: v })}
                          onCommit={(v) => patchRule({ holeEdgeOffset: v })}
                          className={INPUT_CLS}
                        />
                      </div>

                      {primaryIsOuter && (
                        <div className="flex flex-col justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#0D1219] p-2">
                          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-200">
                            <input
                              type="checkbox"
                              checked={activeRule.skipCornerHoles}
                              onChange={(e) =>
                                patchRule({
                                  skipCornerHoles: e.target.checked,
                                  ...(e.target.checked ? { cornerHolesOnly: false } : {}),
                                })
                              }
                              className="accent-sky-400"
                            />
                            <span>Bỏ 2 lỗ góc cạnh này</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-200">
                            <input
                              type="checkbox"
                              checked={Boolean(activeRule.cornerHolesOnly)}
                              onChange={(e) =>
                                patchRule({
                                  cornerHolesOnly: e.target.checked,
                                  ...(e.target.checked ? { skipCornerHoles: false } : {}),
                                })
                              }
                              className="accent-sky-400"
                            />
                            <span>Chỉ đột 2 lỗ góc</span>
                          </label>
                        </div>
                      )}
                    </div>

                    <HoleSpecEditor
                      theme="dark"
                      compact
                      title="Hình dạng và cỡ lỗ cạnh này"
                      value={activeRule.bodyHole}
                      eusStandardOval={globalSettings.holes.ovalSizes.D8}
                      quickSmallRoundSizes={[4, 5, 6]}
                      onChange={(spec) =>
                        patchRule({
                          bodyHole: spec,
                          cornerHole: activeRule.independentCornerHoles
                            ? activeRule.cornerHole
                            : { ...spec },
                        })
                      }
                    />
                  </>
                )}
              </div>
            )}

            {/* CHẾ ĐỘ 3: TỰ DO HOÀN TOÀN */}
            {activeMode === 'free' && (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleLoadFromCurrent}
                      className="inline-flex items-center gap-1 rounded border border-sky-500/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/25"
                    >
                      <Download className="h-3 w-3" aria-hidden="true" />
                      Lấy từ lỗ hiện có
                    </button>
                    <button
                      type="button"
                      onClick={handleAddFreeHole}
                      className="inline-flex items-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition-colors hover:bg-emerald-500/25"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      Thêm lỗ
                    </button>
                    <button
                      type="button"
                      onClick={handleSymmetrizeFreeHoles}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-700"
                      title="Phản chiếu nửa đầu thanh sang nửa cuối qua tâm"
                    >
                      <FlipHorizontal2 className="h-3 w-3" aria-hidden="true" />
                      Cân đối xứng
                    </button>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-200">
                    <input
                      type="checkbox"
                      checked={freeSymmetric}
                      onChange={(e) => setFreeSymmetric(e.target.checked)}
                      className="accent-amber-400"
                    />
                    <span>Đối xứng 2 đầu</span>
                  </label>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0D1219] px-2.5 py-1.5 text-[11px]">
                  <span className="text-slate-400">Kiểu nhập tọa độ:</span>
                  <div className="inline-flex rounded border border-slate-700 bg-[#0B0E14] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setFreeInputMode('cumulative')}
                      className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
                        freeInputMode === 'cumulative'
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Cộng dồn (X)
                    </button>
                    <button
                      type="button"
                      onClick={() => setFreeInputMode('step')}
                      className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
                        freeInputMode === 'step'
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Bước liên tiếp (ΔX)
                    </button>
                  </div>
                </div>

                {/* Bảng chỉnh từng lỗ — rộng rãi trên cột 540px, đọc rõ 100% 2 ô Oval 10×14 */}
                <div className="min-h-[180px] flex-1 overflow-y-auto rounded-lg border border-slate-800 bg-[#0D1219]">
                  {activeFreeHoles.length === 0 ? (
                    <div className="flex h-32 items-center justify-center text-xs text-slate-400">
                      Chưa có lỗ nào — bấm &ldquo;Lấy từ lỗ hiện có&rdquo; hoặc &ldquo;Thêm lỗ&rdquo;.
                    </div>
                  ) : (
                    <table className="w-full table-fixed text-left text-[11.5px]">
                      <thead className="sticky top-0 z-10 bg-[#0A0E14] text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        <tr>
                          <th className="w-8 px-2 py-2">#</th>
                          <th className="w-[100px] px-1.5 py-2">
                            {freeInputMode === 'cumulative' ? 'Tọa độ X' : 'Bước ΔX'}
                          </th>
                          <th className="w-[82px] px-1.5 py-2">Dạng lỗ</th>
                          <th className="px-1.5 py-2">Kích thước (mm)</th>
                          <th className="w-[68px] px-1.5 py-2">Tim Y</th>
                          <th className="w-10 px-1.5 py-2 text-center">Xóa</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {activeFreeHoles.map((h, idx) => {
                          const fromStart = formatEditorStepValue(h.pos - primaryBarStart, 2);
                          const stepVal = formatEditorStepValue(
                            idx === 0
                              ? h.pos - primaryBarStart
                              : h.pos - activeFreeHoles[idx - 1].pos,
                            2,
                          );
                          const isRowActive = activeFreeHoleIdx === idx;
                          return (
                            <tr
                              key={h.id}
                              onMouseEnter={() => setActiveFreeHoleIdx(idx)}
                              onMouseLeave={() =>
                                setActiveFreeHoleIdx((cur) => (cur === idx ? null : cur))
                              }
                              onFocusCapture={() => setActiveFreeHoleIdx(idx)}
                              className={
                                isRowActive
                                  ? 'bg-amber-500/15 transition-colors'
                                  : 'hover:bg-slate-800/40'
                              }
                            >
                              <td
                                className={`px-2 py-1.5 font-mono text-[11px] ${
                                  isRowActive ? 'font-bold text-amber-300' : 'text-slate-400'
                                }`}
                              >
                                {idx + 1}
                              </td>
                              <td className="px-1.5 py-1.5">
                                <NumericDraftInput
                                  value={freeInputMode === 'cumulative' ? fromStart : stepVal}
                                  min={1}
                                  max={primaryBarLen - 1}
                                  ariaLabel={
                                    freeInputMode === 'cumulative'
                                      ? `Tọa độ X lỗ ${idx + 1}`
                                      : `Bước ΔX lỗ ${idx + 1}`
                                  }
                                  onCommit={(v) => {
                                    if (v === null) return;
                                    if (freeInputMode === 'cumulative') {
                                      const absPos = cleanCoord(
                                        Math.max(
                                          primaryBarStart + 1,
                                          Math.min(primaryBarEnd - 1, primaryBarStart + v),
                                        ),
                                      );
                                      handleUpdateFreeHoleAt(idx, (cur) => ({ ...cur, pos: absPos }), true);
                                    } else {
                                      handleStepChangeAt(idx, v);
                                    }
                                  }}
                                  className={`${INPUT_CLS} text-right`}
                                />
                              </td>
                              <td className="px-1.5 py-1.5">
                                <select
                                  value={h.spec.shape}
                                  aria-label={`Dạng lỗ ${idx + 1}`}
                                  onChange={(e) => {
                                    const shape = e.target.value as 'oval' | 'round';
                                    handleUpdateFreeHoleAt(idx, (cur) => ({
                                      ...cur,
                                      spec: { ...cur.spec, shape },
                                    }));
                                  }}
                                  className={INPUT_CLS}
                                >
                                  <option value="oval">Oval</option>
                                  <option value="round">Tròn</option>
                                </select>
                              </td>
                              <td className="px-1.5 py-1.5">
                                {h.spec.shape === 'round' ? (
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-slate-400">Ø</span>
                                    <NumericDraftInput
                                      value={h.spec.diameter}
                                      min={2}
                                      max={60}
                                      ariaLabel={`Đường kính lỗ ${idx + 1}`}
                                      onCommit={(d) =>
                                        d !== null &&
                                        handleUpdateFreeHoleAt(idx, (cur) => ({
                                          ...cur,
                                          spec: { ...cur.spec, shape: 'round', diameter: d },
                                        }))
                                      }
                                      className={`${INPUT_CLS} text-right`}
                                    />
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1.5">
                                    <NumericDraftInput
                                      value={h.spec.ovalWidth}
                                      min={2}
                                      max={40}
                                      ariaLabel={`Rộng oval lỗ ${idx + 1}`}
                                      onCommit={(w) =>
                                        w !== null &&
                                        handleUpdateFreeHoleAt(idx, (cur) => ({
                                          ...cur,
                                          spec: {
                                            ...cur.spec,
                                            shape: 'oval',
                                            ovalWidth: w,
                                            ovalLength: Math.max(w, cur.spec.ovalLength),
                                          },
                                        }))
                                      }
                                      className={`${INPUT_CLS} min-w-[48px] text-right`}
                                    />
                                    <span className="text-[11px] text-slate-500">×</span>
                                    <NumericDraftInput
                                      value={h.spec.ovalLength}
                                      min={2}
                                      max={80}
                                      ariaLabel={`Dài oval lỗ ${idx + 1}`}
                                      onCommit={(l) =>
                                        l !== null &&
                                        handleUpdateFreeHoleAt(idx, (cur) => ({
                                          ...cur,
                                          spec: {
                                            ...cur.spec,
                                            shape: 'oval',
                                            ovalLength: Math.max(cur.spec.ovalWidth, l),
                                          },
                                        }))
                                      }
                                      className={`${INPUT_CLS} min-w-[48px] text-right`}
                                    />
                                  </div>
                                )}
                              </td>
                              <td className="px-1.5 py-1.5">
                                <NumericDraftInput
                                  value={h.edgeOffsetY ?? activeHoleEdgeOffset}
                                  min={2}
                                  max={Math.max(4, activeWingB - 2)}
                                  ariaLabel={`Tim Y lỗ ${idx + 1}`}
                                  onCommit={(y) =>
                                    y !== null &&
                                    handleUpdateFreeHoleAt(idx, (cur) => ({
                                      ...cur,
                                      edgeOffsetY: y,
                                    }))
                                  }
                                  className={`${INPUT_CLS} text-right`}
                                />
                              </td>
                              <td className="px-1.5 py-1.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFreeHoleAt(idx)}
                                  className="rounded p-1 text-slate-400 transition-colors hover:bg-red-900/50 hover:text-red-300"
                                  title="Xóa lỗ này"
                                  aria-label={`Xóa lỗ ${idx + 1}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                {tailRemain !== null && (
                  <div className="flex shrink-0 items-center justify-between gap-2 whitespace-nowrap text-[11px] text-slate-400">
                    <span>
                      Mốc 0 = đầu thanh ({formatCleanNumber(primaryBarStart)} mm) · Dài thanh{' '}
                      <strong className="text-slate-200">{formatCleanNumber(primaryBarLen)} mm</strong>
                    </span>
                    <span>
                      Dư cuối thanh:{' '}
                      <strong className="text-sky-300">{formatCleanNumber(tailRemain, 1)} mm</strong>
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-[#0B0F16] px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-slate-300">
            <span>
              Tổng: <strong className="text-sky-300">{draftComputed.summary.totalBoltHoles} lỗ</strong>
            </span>
            {!isSingleBar && (
              <>
                <span className="text-slate-600">|</span>
                <span>Trên: {edgeHoleCounts.top}</span>
                <span>Dưới: {edgeHoleCounts.bottom}</span>
                <span>Trái: {edgeHoleCounts.left}</span>
                <span>Phải: {edgeHoleCounts.right}</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetAllEdges}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11.5px] font-medium text-slate-200 transition-colors hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Về quy luật chung
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-[11.5px] font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={() => {
                onApply({
                  ...draftHoles,
                  customEdgeHoles: sanitizeCustomEdgeHoles(draftHoles.customEdgeHoles),
                });
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-1.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-sky-500"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Áp dụng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
