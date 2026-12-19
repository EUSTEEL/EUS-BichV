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
import { selectVisibleStepIndices } from '../pdfExporter';
import {
  buildRectHoleDimPlan,
  computeRectangularFlange,
  RECT_EDGE_LABELS,
  type AxisHoleDimSegment,
} from '../rectFlangeBase';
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
} from '../types';
import { HoleSpecEditor } from './HoleSpecEditor';
import { NumericDraftInput } from './NumericDraftInput';

type TargetSelection = 'pair-outer' | 'pair-inner' | RectEdgeKey;

interface EdgeHoleEditorModalProps {
  open: boolean;
  flangeType: RectFlangeId;
  params: BichVParams | BichUParams;
  globalSettings: GlobalSettings;
  initialEdge?: RectEdgeKey;
  onApply: (nextHoles: RectBoltHoleConfig) => void;
  onClose: () => void;
}

const INPUT_CLS =
  'w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs font-medium tabular-nums text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none';

const MIN_MODAL_ZOOM = 0.5;
const MAX_MODAL_ZOOM = 12;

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
  const [draftHoles, setDraftHoles] = useState<RectBoltHoleConfig>(() =>
    structuredClone(params.holes),
  );
  const [selection, setSelection] = useState<TargetSelection>(initialEdge ?? 'pair-outer');
  const [freeInputMode, setFreeInputMode] = useState<'cumulative' | 'step'>('cumulative');
  const [freeSymmetric, setFreeSymmetric] = useState(false);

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
    setSelection(initialEdge ?? 'pair-outer');
    setCam({ zoom: 1, panX: 0, panY: 0 });
    setIsPanning(false);
    dragRef.current = null;
  }, [open, params.holes, initialEdge]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const draftComputed = useMemo(
    () =>
      computeRectangularFlange(
        flangeType,
        { ...params, holes: draftHoles },
        { settings: globalSettings },
      ),
    [flangeType, params, draftHoles, globalSettings],
  );

  const drawing = draftComputed.punchDrawing as RectPunchDrawing;
  const dimPlan = useMemo(() => buildRectHoleDimPlan(drawing), [drawing]);
  const outerAxis = dimPlan.outerAxis;
  const outerEdges: [RectEdgeKey, RectEdgeKey] =
    outerAxis === 'L' ? ['top', 'bottom'] : ['left', 'right'];
  const innerEdges: [RectEdgeKey, RectEdgeKey] =
    outerAxis === 'L' ? ['left', 'right'] : ['top', 'bottom'];

  const targetEdges: RectEdgeKey[] = useMemo(() => {
    if (selection === 'pair-outer') return outerEdges;
    if (selection === 'pair-inner') return innerEdges;
    return [selection];
  }, [selection, outerEdges, innerEdges]);

  const primaryEdge: RectEdgeKey = targetEdges[0];
  const primaryIsOuter = outerEdges.includes(primaryEdge);
  const primarySpan =
    primaryEdge === 'top' || primaryEdge === 'bottom' ? drawing.outerW : drawing.outerH;
  const primaryBarStart = primaryIsOuter ? 0 : drawing.wingB;
  const primaryBarEnd = primaryIsOuter ? primarySpan : primarySpan - drawing.wingB;
  const primaryBarLen = Math.max(1, primaryBarEnd - primaryBarStart);

  const primaryOverride = draftHoles.customEdgeHoles?.[primaryEdge];
  const activeMode: EdgeHoleOverrideMode = primaryOverride?.mode ?? 'inherit';

  const edgeHoleCounts = useMemo(() => {
    const counts: Record<RectEdgeKey, number> = { top: 0, bottom: 0, left: 0, right: 0 };
    for (const h of drawing.holes) {
      if (h.edge) counts[h.edge] += 1;
    }
    return counts;
  }, [drawing.holes]);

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
    const isHoriz = edge === 'top' || edge === 'bottom';
    const isOuter = outerEdges.includes(edge);
    const list: CustomFreeHole[] = [];
    for (const h of drawing.holes) {
      if (h.edge !== edge) continue;
      const pos = isHoriz ? h.cx : h.cy;
      const edgeOffsetY =
        edge === 'top'
          ? h.cy
          : edge === 'bottom'
            ? cleanCoord(drawing.outerH - h.cy)
            : edge === 'left'
              ? h.cx
              : cleanCoord(drawing.outerW - h.cx);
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
          : createRuleFromGlobal(draftHoles, drawing.holeEdgeOffset),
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
    primaryOverride?.rule ?? createRuleFromGlobal(draftHoles, drawing.holeEdgeOffset);

  const patchRule = (patch: Partial<EdgeRuleHoleConfig>) => {
    updateTargetOverrides((prev) => {
      const base = prev?.rule
        ? structuredClone(prev.rule)
        : createRuleFromGlobal(draftHoles, drawing.holeEdgeOffset);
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
      edgeOffsetY: drawing.holeEdgeOffset,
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
    if (targetEdges.length !== 1) return;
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

  // === DỰNG SƠ ĐỒ SVG 4 CẠNH + DIM TỨC THÌ (CỘT TRÁI — FIT SÁT VIỀN + ZOOM/PAN 1:1) ===
  const svgW = 900;
  const svgH = 620;
  const padT = 56;
  const padB = dimPlan.hasAsymmetricTopBottom ? 54 : 26;
  const padL = 62;
  const padR = dimPlan.hasAsymmetricLeftRight ? 62 : 34;
  const availW = svgW - padL - padR;
  const availH = svgH - padT - padB;
  const scale = Math.min(availW / Math.max(1, drawing.outerW), availH / Math.max(1, drawing.outerH));
  const drawW = drawing.outerW * scale;
  const drawH = drawing.outerH * scale;
  const ox = padL + (availW - drawW) / 2;
  const oy = padT + (availH - drawH) / 2;
  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + y * scale;
  const insetB = drawing.wingB * scale;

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

  const renderSvgDimChainHoriz = (
    chain: typeof dimPlan.top,
    yLine: number,
    isBottom: boolean,
  ) => {
    if (!chain || !chain.hasDims) return null;
    const vis = selectVisibleStepIndices(chain.steps.length, 3);
    const fmt = (seg: AxisHoleDimSegment) =>
      formatDimValue(seg.value, getRoundDim(globalSettings));
    const ty = isBottom ? yLine + 14 : yLine - 6;
    return (
      <g className="pointer-events-none">
        {chain.startEdge && (
          <g>
            <line x1={mapX(chain.startEdge.from)} y1={yLine} x2={mapX(chain.startEdge.to)} y2={yLine} stroke="#38bdf8" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <text
              x={chain.role === 'outer' ? mapX(chain.startEdge.from) - 5 : (mapX(chain.startEdge.from) + mapX(chain.startEdge.to)) / 2}
              y={chain.role === 'outer' ? yLine + 3.5 : ty}
              textAnchor={chain.role === 'outer' ? 'end' : 'middle'}
              fontSize={11}
              fontWeight={600}
              fill="#7dd3fc"
            >
              {fmt(chain.startEdge)}
            </text>
          </g>
        )}
        {chain.endEdge && (
          <g>
            <line x1={mapX(chain.endEdge.from)} y1={yLine} x2={mapX(chain.endEdge.to)} y2={yLine} stroke="#38bdf8" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <text
              x={chain.role === 'outer' ? mapX(chain.endEdge.to) + 5 : (mapX(chain.endEdge.from) + mapX(chain.endEdge.to)) / 2}
              y={chain.role === 'outer' ? yLine + 3.5 : ty}
              textAnchor={chain.role === 'outer' ? 'start' : 'middle'}
              fontSize={11}
              fontWeight={600}
              fill="#7dd3fc"
            >
              {fmt(chain.endEdge)}
            </text>
          </g>
        )}
        {vis.map((idx) => {
          const s = chain.steps[idx];
          const x1 = mapX(s.from);
          const x2 = mapX(s.to);
          if (x2 - x1 < 14) return null;
          return (
            <g key={`${isBottom ? 'b' : 't'}-${idx}`}>
              <line x1={x1} y1={yLine} x2={x2} y2={yLine} stroke="#38bdf8" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              <text x={(x1 + x2) / 2} y={ty} textAnchor="middle" fontSize={11} fontWeight={600} fill="#e2e8f0">
                {fmt(s)}
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  const renderSvgDimChainVert = (
    chain: typeof dimPlan.left,
    xLine: number,
    isRight: boolean,
  ) => {
    if (!chain || !chain.hasDims) return null;
    const vis = selectVisibleStepIndices(chain.steps.length, 2);
    const fmt = (seg: AxisHoleDimSegment) =>
      formatDimValue(seg.value, getRoundDim(globalSettings));
    const tx = isRight ? xLine + 7 : xLine - 7;
    const anchor = isRight ? 'start' : 'end';
    return (
      <g className="pointer-events-none">
        {chain.startEdge && (
          <g>
            <line x1={xLine} y1={mapY(chain.startEdge.from)} x2={xLine} y2={mapY(chain.startEdge.to)} stroke="#38bdf8" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <text x={tx} y={(mapY(chain.startEdge.from) + mapY(chain.startEdge.to)) / 2 + 3.5} textAnchor={anchor} fontSize={11} fontWeight={600} fill="#7dd3fc">
              {fmt(chain.startEdge)}
            </text>
          </g>
        )}
        {chain.endEdge && (
          <g>
            <line x1={xLine} y1={mapY(chain.endEdge.from)} x2={xLine} y2={mapY(chain.endEdge.to)} stroke="#38bdf8" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <text x={tx} y={(mapY(chain.endEdge.from) + mapY(chain.endEdge.to)) / 2 + 3.5} textAnchor={anchor} fontSize={11} fontWeight={600} fill="#7dd3fc">
              {fmt(chain.endEdge)}
            </text>
          </g>
        )}
        {vis.map((idx) => {
          const s = chain.steps[idx];
          const y1 = mapY(s.from);
          const y2 = mapY(s.to);
          if (y2 - y1 < 14) return null;
          return (
            <g key={`${isRight ? 'r' : 'l'}-${idx}`}>
              <line x1={xLine} y1={y1} x2={xLine} y2={y2} stroke="#38bdf8" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              <text x={tx} y={(y1 + y2) / 2 + 3.5} textAnchor={anchor} fontSize={11} fontWeight={600} fill="#e2e8f0">
                {fmt(s)}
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
            <SlidersHorizontal className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">Sửa lỗ từng cạnh / Tự do</h2>
              <p className="text-[11px] text-slate-400">
                Chọn cặp cạnh hoặc từng cạnh bên trái · Chỉnh quy luật riêng hoặc tọa độ từng lỗ bên phải (đồng bộ 2D / Phôi 2D / 3D / PDF / DXF)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Đóng (ESC)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body 2 cột: Trái bản vẽ rộng ~65–70%+, Phải tùy chọn cố định gọn 390px cuộn dọc độc lập */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-800 lg:grid-cols-[minmax(0,1fr)_390px] lg:divide-x lg:divide-y-0">
          {/* === CỘT TRÁI: CHỌN CẠNH + SƠ ĐỒ 4 CẠNH + DIM TỨC THÌ === */}
          <div className="flex min-h-0 flex-col gap-2 overflow-hidden bg-[#0D1219] p-3">
            {/* Bộ chọn nhanh cặp cạnh & từng cạnh */}
            <div className="shrink-0 space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelection('pair-outer')}
                  className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                    selection === 'pair-outer'
                      ? 'border-sky-400 bg-sky-600/25 text-sky-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <div>2 Cạnh phủ</div>
                  <div className="text-[10px] text-slate-400">
                    {outerAxis === 'L' ? 'Trên & Dưới' : 'Trái & Phải'}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setSelection('pair-inner')}
                  className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition-colors ${
                    selection === 'pair-inner'
                      ? 'border-sky-400 bg-sky-600/25 text-sky-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <div>2 Cạnh lọt lòng</div>
                  <div className="text-[10px] text-slate-400">
                    {outerAxis === 'L' ? 'Trái & Phải' : 'Trên & Dưới'}
                  </div>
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
                      <span className="text-[9.5px] text-slate-400">
                        {roleLbl}·{edgeHoleCounts[e]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sơ đồ 4 cạnh + DIM tức thì có Zoom & Pan 1:1 mượt */}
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
                  title="Fit sát viền bích"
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
                  width={drawing.innerW * scale}
                  height={drawing.innerH * scale}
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

                {/* Lỗ đột thực tế */}
                {drawing.holes.map((h, i) => {
                  const highlight = h.edge ? isEdgeSelected(h.edge) : false;
                  const stroke = highlight ? '#fde047' : '#94a3b8';
                  if (h.spec.shape === 'round') {
                    return (
                      <circle
                        key={i}
                        cx={mapX(h.cx)}
                        cy={mapY(h.cy)}
                        r={Math.max(1.5, (h.spec.diameter / 2) * scale)}
                        fill="#171D25"
                        stroke={stroke}
                        strokeWidth={highlight ? 1.4 : 1}
                        vectorEffect="non-scaling-stroke"
                      />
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
                    <path
                      key={i}
                      d={polylineToSvgPath(poly, (x, y) => ({ x: mapX(x), y: mapY(y) }))}
                      fill="#171D25"
                      stroke={stroke}
                      strokeWidth={highlight ? 1.4 : 1}
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                })}

                {/* DIM tức thì 4 cạnh */}
                {renderSvgDimChainHoriz(dimPlan.top, oy - 18, false)}
                {dimPlan.bottom && renderSvgDimChainHoriz(dimPlan.bottom, oy + drawH + 18, true)}
                {renderSvgDimChainVert(dimPlan.left, ox - 18, false)}
                {dimPlan.right && renderSvgDimChainVert(dimPlan.right, ox + drawW + 18, true)}

                {/* Chú thích kích thước tổng */}
                <text x={ox + drawW / 2} y={oy - 38} textAnchor="middle" fontSize={12} fontWeight={700} fill="#f8fafc">
                  {formatCleanNumber(drawing.outerW)} × {formatCleanNumber(drawing.outerH)} mm
                </text>
              </svg>

              {/* Gợi ý thao tác gọn góc dưới trái */}
              <div className="pointer-events-none absolute bottom-2 left-2.5 rounded bg-slate-950/75 px-2 py-0.5 text-[10px] text-slate-400">
                Lăn chuột để Zoom · Kéo thả để Pan · Click cạnh để chọn · Nháy đúp để Fit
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

          {/* === CỘT PHẢI: 3 CHẾ ĐỘ SỬA LỖ (cố định gọn ~390px, cuộn dọc độc lập) === */}
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white">
                Đang chỉnh:{' '}
                <span className="text-sky-300">
                  {targetEdges.map((e) => RECT_EDGE_LABELS[e]).join(' & ')}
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
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10.5px] font-medium text-slate-200 hover:border-sky-500/60 hover:text-white"
                  title="Sao chép cấu hình cạnh này sang cạnh đối diện"
                >
                  <Copy className="h-3 w-3" />
                  Chép sang cạnh {RECT_EDGE_LABELS[getOppositeEdge(primaryEdge)]}
                </button>
              )}
            </div>

            {/* 3 Tab chế độ */}
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'inherit', lbl: 'Theo quy luật chung' },
                  { id: 'rule', lbl: 'Quy luật riêng' },
                  { id: 'free', lbl: 'Tự do hoàn toàn' },
                ] as Array<{ id: EdgeHoleOverrideMode; lbl: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchMode(tab.id)}
                  className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    activeMode === tab.id
                      ? tab.id === 'free'
                        ? 'border-amber-400 bg-amber-600 text-white'
                        : 'border-sky-400 bg-sky-600 text-white'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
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
                  Cạnh đang dùng quy luật chia lỗ chung của toàn bích.
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  Chọn <strong className="text-sky-300">Quy luật riêng</strong> để đổi riêng kiểu chia / cỡ lỗ / tim Y, hoặc chọn{' '}
                  <strong className="text-amber-300">Tự do hoàn toàn</strong> để chỉnh tọa độ từng lỗ một.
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
                            Mặc định ({formatCleanNumber(drawing.holeEdgeOffset)})
                          </button>
                        </div>
                        <NumericDraftInput
                          value={activeRule.holeEdgeOffset}
                          allowEmpty
                          min={2}
                          max={Math.max(4, drawing.wingB - 2)}
                          placeholder={formatCleanNumber(drawing.holeEdgeOffset)}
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
                      title="Hình dạng & Cỡ lỗ cạnh này"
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
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleLoadFromCurrent}
                    className="inline-flex items-center gap-1 rounded border border-sky-500/50 bg-sky-500/15 px-2 py-1 text-[10.5px] font-medium text-sky-200 hover:bg-sky-500/25"
                  >
                    <Download className="h-3 w-3" />
                    Lấy từ lỗ hiện có
                  </button>
                  <button
                    type="button"
                    onClick={handleAddFreeHole}
                    className="inline-flex items-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-1 text-[10.5px] font-medium text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <Plus className="h-3 w-3" />
                    Thêm lỗ
                  </button>
                  <button
                    type="button"
                    onClick={handleSymmetrizeFreeHoles}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10.5px] font-medium text-slate-200 hover:bg-slate-700"
                    title="Phản chiếu nửa đầu thanh sang nửa cuối qua tâm cạnh"
                  >
                    <FlipHorizontal2 className="h-3 w-3" />
                    Cân đối xứng
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0D1219] px-2.5 py-1.5 text-[11px]">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-slate-200">
                    <input
                      type="checkbox"
                      checked={freeSymmetric}
                      onChange={(e) => setFreeSymmetric(e.target.checked)}
                      className="accent-amber-400"
                    />
                    <span>Đối xứng 2 đầu</span>
                  </label>
                  <div className="inline-flex rounded border border-slate-700 bg-slate-900 p-0.5 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => setFreeInputMode('cumulative')}
                      className={`rounded px-2 py-0.5 font-medium ${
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
                      className={`rounded px-2 py-0.5 font-medium ${
                        freeInputMode === 'step'
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Bước liên tiếp (ΔX)
                    </button>
                  </div>
                </div>

                {/* Bảng chỉnh từng lỗ */}
                <div className="min-h-[160px] flex-1 overflow-y-auto rounded-lg border border-slate-800 bg-[#0D1219]">
                  {activeFreeHoles.length === 0 ? (
                    <div className="flex h-32 items-center justify-center text-xs text-slate-500">
                      Chưa có lỗ nào trên cạnh này — bấm "Lấy từ lỗ hiện có" hoặc "+ Thêm lỗ".
                    </div>
                  ) : (
                    <table className="w-full text-left text-[11px]">
                      <thead className="sticky top-0 bg-slate-950/95 text-[10px] uppercase text-slate-400">
                        <tr>
                          <th className="px-2 py-1.5">#</th>
                          <th className="px-1.5 py-1.5">
                            {freeInputMode === 'cumulative' ? 'X từ đầu thanh' : 'Bước ΔX'}
                          </th>
                          <th className="px-1.5 py-1.5">Dạng</th>
                          <th className="px-1.5 py-1.5">Kích thước (mm)</th>
                          <th className="px-1.5 py-1.5">Tim Y</th>
                          <th className="px-1.5 py-1.5 text-center">Xóa</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {activeFreeHoles.map((h, idx) => {
                          const fromStart = cleanCoord(h.pos - primaryBarStart);
                          const stepVal =
                            idx === 0
                              ? fromStart
                              : cleanCoord(h.pos - activeFreeHoles[idx - 1].pos);
                          return (
                            <tr key={h.id} className="hover:bg-slate-800/40">
                              <td className="px-2 py-1 font-mono text-[10.5px] text-slate-400">
                                {idx + 1}
                              </td>
                              <td className="w-24 px-1.5 py-1">
                                <NumericDraftInput
                                  value={freeInputMode === 'cumulative' ? fromStart : stepVal}
                                  min={1}
                                  max={primaryBarLen - 1}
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
                                  className={INPUT_CLS}
                                />
                              </td>
                              <td className="w-20 px-1.5 py-1">
                                <select
                                  value={h.spec.shape}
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
                              <td className="px-1.5 py-1">
                                {h.spec.shape === 'round' ? (
                                  <div className="flex items-center gap-1">
                                    <span className="text-[10px] text-slate-400">Ø</span>
                                    <NumericDraftInput
                                      value={h.spec.diameter}
                                      min={2}
                                      max={60}
                                      onCommit={(d) =>
                                        d !== null &&
                                        handleUpdateFreeHoleAt(idx, (cur) => ({
                                          ...cur,
                                          spec: { ...cur.spec, shape: 'round', diameter: d },
                                        }))
                                      }
                                      className={INPUT_CLS}
                                    />
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1">
                                    <NumericDraftInput
                                      value={h.spec.ovalWidth}
                                      min={2}
                                      max={40}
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
                                      className={INPUT_CLS}
                                    />
                                    <span className="text-[10px] text-slate-500">×</span>
                                    <NumericDraftInput
                                      value={h.spec.ovalLength}
                                      min={2}
                                      max={80}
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
                                      className={INPUT_CLS}
                                    />
                                  </div>
                                )}
                              </td>
                              <td className="w-16 px-1.5 py-1">
                                <NumericDraftInput
                                  value={h.edgeOffsetY ?? drawing.holeEdgeOffset}
                                  min={2}
                                  max={Math.max(4, drawing.wingB - 2)}
                                  onCommit={(y) =>
                                    y !== null &&
                                    handleUpdateFreeHoleAt(idx, (cur) => ({
                                      ...cur,
                                      edgeOffsetY: y,
                                    }))
                                  }
                                  className={INPUT_CLS}
                                />
                              </td>
                              <td className="px-1.5 py-1 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFreeHoleAt(idx)}
                                  className="rounded p-1 text-slate-400 hover:bg-red-900/50 hover:text-red-300"
                                  title="Xóa lỗ này"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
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
                  <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                    <span>
                      Mốc 0 = đầu thanh ({formatCleanNumber(primaryBarStart)} mm) · Dài thanh{' '}
                      {formatCleanNumber(primaryBarLen)} mm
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
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
            <span>
              Tổng: <strong className="text-sky-300">{draftComputed.summary.totalBoltHoles} lỗ</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span>Trên: {edgeHoleCounts.top}</span>
            <span>Dưới: {edgeHoleCounts.bottom}</span>
            <span>Trái: {edgeHoleCounts.left}</span>
            <span>Phải: {edgeHoleCounts.right}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetAllEdges}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Về quy luật chung
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-700 px-3 py-1.5 text-[11px] font-medium text-slate-300 hover:bg-slate-800"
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
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-4 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500"
            >
              <Save className="h-3.5 w-3.5" />
              Áp dụng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
