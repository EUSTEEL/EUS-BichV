import { jsPDF } from 'jspdf';
import { EUS_LOGO_ASPECT_RATIO, EUS_LOGO_BW_DATA_URL } from '../assets/eusLogoData';
import { ROBOTO_BOLD_BASE64, ROBOTO_REGULAR_BASE64 } from '../assets/fonts/robotoFontData';
import { buildNestingSheetCncFilename } from './fileNaming';
import { createOvalHolePolyline, samplePolylinePoints } from './geometry2d';
import { formatDimValue } from './globalSettings';
import { formatCleanNumber } from './holeDistribution';
import { resolveNestingRotationMode } from './nestingEngine';
import {
  buildModuleDimSpans,
  buildRectHoleDimPlan,
  type AxisHoleDimSegment,
} from './rectFlangeBase';
import type {
  AccessoryPunchDrawing,
  CircularPunchDrawing,
  ComputedFlangeResult,
  FlangeItemMeta,
  NestedSheet,
  NestingResult,
  PdfExportOptions,
  PlacedHole2D,
  RectPunchDrawing,
  StandaloneBarPunchDrawing,
} from './types';

const FONT_NAME = 'RobotoVN';

export function selectVisibleStepIndices(totalSteps: number, maxPerEnd = 3): number[] {
  if (totalSteps <= 0) return [];
  if (totalSteps <= 3) {
    return Array.from({ length: totalSteps }, (_, i) => i);
  }
  if (totalSteps === 4) {
    return maxPerEnd >= 2 ? [0, 2, 3] : [0, 3];
  }
  if (totalSteps <= 6) {
    const k = Math.min(2, maxPerEnd);
    const set = new Set<number>();
    for (let i = 0; i < k; i++) set.add(i);
    for (let i = totalSteps - k; i < totalSteps; i++) set.add(i);
    return Array.from(set).sort((a, b) => a - b);
  }
  const k = Math.min(3, maxPerEnd);
  const set = new Set<number>();
  for (let i = 0; i < k; i++) set.add(i);
  for (let i = totalSteps - k; i < totalSteps; i++) set.add(i);
  return Array.from(set).sort((a, b) => a - b);
}

function registerVietnameseFont(doc: jsPDF): void {
  doc.addFileToVFS('Roboto-Regular.ttf', ROBOTO_REGULAR_BASE64);
  doc.addFont('Roboto-Regular.ttf', FONT_NAME, 'normal');
  doc.addFileToVFS('Roboto-Bold.ttf', ROBOTO_BOLD_BASE64);
  doc.addFont('Roboto-Bold.ttf', FONT_NAME, 'bold');
  doc.setFont(FONT_NAME, 'normal');
}

function drawDimTick(doc: jsPDF, x: number, y: number, size = 1.3): void {
  doc.line(x - size * 0.7, y + size * 0.7, x + size * 0.7, y - size * 0.7);
}

function drawHorizontalDim(
  doc: jsPDF,
  x1: number,
  x2: number,
  yRef1: number,
  yRef2: number,
  yDim: number,
  text: string,
  fontSize: number,
  labelBelow = false,
): void {
  const dir1 = yDim < yRef1 ? -1 : 1;
  const dir2 = yDim < yRef2 ? -1 : 1;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.18);
  doc.setLineDashPattern([], 0);
  doc.line(x1, yRef1 + dir1 * 0.8, x1, yDim + dir1 * 1.4);
  doc.line(x2, yRef2 + dir2 * 0.8, x2, yDim + dir2 * 1.4);
  doc.line(x1, yDim, x2, yDim);
  drawDimTick(doc, x1, yDim, 1.1);
  drawDimTick(doc, x2, yDim, 1.1);

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(fontSize);
  doc.setTextColor(0, 0, 0);
  doc.text(text, (x1 + x2) / 2, labelBelow ? yDim + fontSize * 0.36 + 0.8 : yDim - 1.1, {
    align: 'center',
  });
}

function drawVerticalDim(
  doc: jsPDF,
  y1: number,
  y2: number,
  xRef1: number,
  xRef2: number,
  xDim: number,
  text: string,
  fontSize: number,
  labelSide: 'left' | 'right' = 'left',
): void {
  const dir1 = xDim < xRef1 ? -1 : 1;
  const dir2 = xDim < xRef2 ? -1 : 1;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.18);
  doc.setLineDashPattern([], 0);
  doc.line(xRef1 + dir1 * 0.8, y1, xDim + dir1 * 1.4, y1);
  doc.line(xRef2 + dir2 * 0.8, y2, xDim + dir2 * 1.4, y2);
  doc.line(xDim, y1, xDim, y2);
  drawDimTick(doc, xDim, y1, 1.1);
  drawDimTick(doc, xDim, y2, 1.1);

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(fontSize);
  doc.setTextColor(0, 0, 0);
  const my = (y1 + y2) / 2 + fontSize * 0.12;
  if (labelSide === 'left') {
    doc.text(text, xDim - 1.6, my, { align: 'right' });
  } else {
    doc.text(text, xDim + 1.6, my, { align: 'left' });
  }
}

function drawPdfHole(
  doc: jsPDF,
  hole: PlacedHole2D,
  toPaperX: (x: number) => number,
  toPaperY: (y: number) => number,
  scale: number,
): void {
  const px = toPaperX(hole.cx);
  const py = toPaperY(hole.cy);

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.22);
  doc.setLineDashPattern([], 0);

  if (hole.spec.shape === 'round') {
    const r = Math.max(0.05, (hole.spec.diameter / 2) * scale);
    doc.circle(px, py, r, 'S');
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.1);
    const cr = r + Math.max(0.4, r * 0.35);
    doc.line(px - cr, py, px + cr, py);
    doc.line(px, py - cr, px, py + cr);
  } else {
    const ovalPoly = createOvalHolePolyline(
      hole.cx,
      hole.cy,
      hole.spec.ovalWidth,
      hole.spec.ovalLength,
      hole.rotationRad,
      'hole-body',
    );
    const pts = samplePolylinePoints(ovalPoly, 12);
    if (pts.length >= 3) {
      const start = pts[0];
      const deltas: Array<[number, number]> = [];
      for (let i = 1; i < pts.length; i++) {
        deltas.push([
          toPaperX(pts[i].x) - toPaperX(pts[i - 1].x),
          toPaperY(pts[i].y) - toPaperY(pts[i - 1].y),
        ]);
      }
      doc.lines(deltas, toPaperX(start.x), toPaperY(start.y), [1, 1], 'S', true);
    }
    const rPaper = (hole.spec.ovalWidth / 2) * scale;
    const cr = rPaper + Math.max(0.4, rPaper * 0.35);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.1);
    doc.line(px - cr, py, px + cr, py);
    doc.line(px, py - cr, px, py + cr);
  }
}

function drawRectFlangeInSlot(
  doc: jsPDF,
  drawing: RectPunchDrawing,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  options: PdfExportOptions,
  compact: boolean,
): void {
  const hasModules = Boolean(drawing.moduleCutXs && drawing.moduleCutXs.length > 0);
  const hasModulesW = Boolean(
    drawing.moduleCutYs &&
      drawing.moduleCutYs.length > 0 &&
      drawing.moduleLengthsW &&
      drawing.moduleLengthsW.length > 0,
  );
  const dimPlan = buildRectHoleDimPlan(drawing);
  const hasBottomHoleDim = Boolean(
    drawing.holesEnabled && dimPlan.hasAsymmetricTopBottom && dimPlan.bottom?.hasDims,
  );
  const hasRightHoleDim = Boolean(
    drawing.holesEnabled && dimPlan.hasAsymmetricLeftRight && dimPlan.right?.hasDims,
  );

  const padTop = compact ? 15 : 22;
  const padLeft = compact ? 16 : 22;
  const padRight =
    (hasModulesW ? (compact ? 22 : 28) : compact ? 14 : 18) +
    (hasRightHoleDim ? (compact ? 9 : 12) : 0);
  const padBottom =
    (hasModules ? (compact ? 11 : 16) : compact ? 7 : 10) +
    (hasBottomHoleDim ? (compact ? 9 : 13) : 0);

  const availW = Math.max(20, boxW - padLeft - padRight);
  const availH = Math.max(20, boxH - padTop - padBottom);
  const scale = Math.min(availW / Math.max(1, drawing.outerW), availH / Math.max(1, drawing.outerH));

  const drawW = drawing.outerW * scale;
  const drawH = drawing.outerH * scale;
  const ox = boxX + padLeft + (availW - drawW) / 2;
  const oy = boxY + padTop + (availH - drawH) / 2;

  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + y * scale;

  const dimFontMain = compact ? 7.5 : 9;
  const dimFontStep = compact ? 6.2 : 7.5;

  // 1. Nét phủ bì đen 100%
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.45);
  doc.setLineDashPattern([], 0);
  doc.rect(ox, oy, drawW, drawH, 'S');

  // 2. Nét lọt lòng & 4 đường ghép thanh tại 4 góc theo Cạnh phủ ('L' | 'W')
  const insetB = drawing.wingB * scale;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.3);
  doc.rect(ox + insetB, oy + insetB, drawing.innerW * scale, drawing.innerH * scale, 'S');

  const outerAxis = drawing.outerBarAxis ?? 'L';
  if (outerAxis === 'L') {
    doc.line(ox, oy + insetB, ox + insetB, oy + insetB);
    doc.line(ox + drawW - insetB, oy + insetB, ox + drawW, oy + insetB);
    doc.line(ox, oy + drawH - insetB, ox + insetB, oy + drawH - insetB);
    doc.line(ox + drawW - insetB, oy + drawH - insetB, ox + drawW, oy + drawH - insetB);
  } else {
    doc.line(ox + insetB, oy, ox + insetB, oy + insetB);
    doc.line(ox + drawW - insetB, oy, ox + drawW - insetB, oy + insetB);
    doc.line(ox + insetB, oy + drawH - insetB, ox + insetB, oy + drawH);
    doc.line(ox + drawW - insetB, oy + drawH - insetB, ox + drawW - insetB, oy + drawH);
  }

  // 3. Đường cắt chia Module chiều L (nét đứt đen + Dim từng đoạn đúng mốc phủ bì / lọt lòng)
  if (hasModules && drawing.moduleCutXs && drawing.moduleLengths) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.28);
    doc.setLineDashPattern([2.5, 1.5], 0);
    for (const cutX of drawing.moduleCutXs) {
      const px = mapX(cutX);
      doc.line(px, oy - 1.5, px, oy + drawH + 1.5);
    }
    doc.setLineDashPattern([], 0);

    const modDimY =
      oy + drawH + (hasBottomHoleDim ? (compact ? 12.5 : 16.5) : compact ? 5.2 : 7.5);
    const modSpansL = buildModuleDimSpans({
      role: outerAxis === 'L' ? 'outer' : 'inner',
      outerSpan: drawing.outerW,
      wingB: drawing.wingB,
      cuts: drawing.moduleCutXs,
      lengths: drawing.moduleLengths,
    });
    for (const span of modSpansL) {
      const x1 = mapX(span.from);
      const x2 = mapX(span.to);
      drawHorizontalDim(
        doc,
        x1,
        x2,
        oy + drawH,
        oy + drawH,
        modDimY,
        formatCleanNumber(span.length, 1),
        dimFontStep,
        true,
      );
    }
  }

  // 3b. Đường cắt chia Module chiều W (V Tự Chọn chia W — đúng mốc phủ bì / lọt lòng)
  if (hasModulesW && drawing.moduleCutYs && drawing.moduleLengthsW) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.28);
    doc.setLineDashPattern([2.5, 1.5], 0);
    for (const cutY of drawing.moduleCutYs) {
      const py = mapY(cutY);
      doc.line(ox - 1.5, py, ox + drawW + 1.5, py);
    }
    doc.setLineDashPattern([], 0);

    const modDimX =
      ox + drawW + (hasRightHoleDim ? (compact ? 13 : 17.5) : compact ? 6 : 8.5);
    const modSpansW = buildModuleDimSpans({
      role: outerAxis === 'W' ? 'outer' : 'inner',
      outerSpan: drawing.outerH,
      wingB: drawing.wingB,
      cuts: drawing.moduleCutYs,
      lengths: drawing.moduleLengthsW,
    });
    for (const span of modSpansW) {
      const y1 = mapY(span.from);
      const y2 = mapY(span.to);
      drawVerticalDim(
        doc,
        y1,
        y2,
        ox + drawW,
        ox + drawW,
        modDimX,
        formatCleanNumber(span.length, 1),
        dimFontStep,
        'right',
      );
    }
  }

  // 4. Đường tim lỗ & hình dạng lỗ thực 1:1 mm
  if (drawing.holesEnabled && drawing.holes.length > 0) {
    const insetHole = drawing.holeEdgeOffset * scale;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.14);
    doc.setLineDashPattern([2.5, 1.2, 0.5, 1.2], 0);
    doc.rect(
      ox + insetHole,
      oy + insetHole,
      Math.max(0, drawW - 2 * insetHole),
      Math.max(0, drawH - 2 * insetHole),
      'S',
    );
    doc.setLineDashPattern([], 0);

    for (const h of drawing.holes) {
      drawPdfHole(doc, h, mapX, mapY, scale);
    }
  }

  // 5. 4 Dim tổng
  const stepDimY = oy - (compact ? 5.5 : 8);
  const topTotalDimY =
    drawing.holesEnabled && dimPlan.top.hasDims
      ? oy - (compact ? 11.5 : 16.5)
      : oy - (compact ? 6.5 : 9.5);

  drawHorizontalDim(
    doc,
    ox,
    ox + drawW,
    oy,
    oy,
    topTotalDimY,
    formatDimValue(drawing.outerW, options.roundSymmetricInteger),
    dimFontMain,
  );

  const rightTotalDimX =
    ox +
    drawW +
    (hasModulesW ? (compact ? 14 : 18.5) : compact ? 6.5 : 9) +
    (hasRightHoleDim ? (compact ? 7.5 : 10) : 0);
  drawVerticalDim(
    doc,
    oy,
    oy + drawH,
    ox + drawW,
    ox + drawW,
    rightTotalDimX,
    formatDimValue(drawing.outerH, options.roundSymmetricInteger),
    dimFontMain,
    'right',
  );

  const innerHorizY = oy + drawH - insetB - Math.max(5, drawH * 0.16);
  drawHorizontalDim(
    doc,
    ox + insetB,
    ox + drawW - insetB,
    oy + drawH - insetB,
    oy + drawH - insetB,
    innerHorizY,
    formatDimValue(drawing.innerW, options.roundSymmetricInteger),
    dimFontMain,
  );

  const innerVertX = ox + insetB + Math.max(7, drawW * 0.14);
  drawVerticalDim(
    doc,
    oy + insetB,
    oy + drawH - insetB,
    ox + insetB,
    ox + insetB,
    innerVertX,
    formatDimValue(drawing.innerH, options.roundSymmetricInteger),
    dimFontMain,
    'right',
  );

  // 6. Dim lỗ động theo Cạnh phủ / Cạnh lọt lòng (tự thêm Dưới & Phải khi bất đối xứng)
  if (drawing.holesEnabled) {
    const formatEdgeDimLabel = (seg: AxisHoleDimSegment): string =>
      formatDimValue(seg.value, options.roundSymmetricInteger);

    const drawHorizOuterEdgeDim = (
      seg: AxisHoleDimSegment,
      side: 'left' | 'right',
      yEdge: number,
      yHoleRef: number,
      yLine: number,
    ) => {
      const x1 = mapX(seg.from);
      const x2 = mapX(seg.to);
      const yRef1 = seg.fromAnchor === 'hole' ? yHoleRef : yEdge;
      const yRef2 = seg.toAnchor === 'hole' ? yHoleRef : yEdge;
      const dir1 = yLine < yRef1 ? -1 : 1;
      const dir2 = yLine < yRef2 ? -1 : 1;
      const tail = compact ? 1.8 : 2.3;

      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.18);
      doc.setLineDashPattern([], 0);
      doc.line(x1, yRef1 + dir1 * 0.8, x1, yLine + dir1 * 1.4);
      doc.line(x2, yRef2 + dir2 * 0.8, x2, yLine + dir2 * 1.4);
      if (side === 'left') {
        doc.line(x1 - tail, yLine, x2, yLine);
      } else {
        doc.line(x1, yLine, x2 + tail, yLine);
      }
      drawDimTick(doc, x1, yLine, 1.1);
      drawDimTick(doc, x2, yLine, 1.1);

      doc.setFont(FONT_NAME, 'bold');
      doc.setFontSize(dimFontStep);
      doc.setTextColor(0, 0, 0);
      const label = formatEdgeDimLabel(seg);
      const ty = yLine + dimFontStep * 0.12;
      if (side === 'left') {
        doc.text(label, x1 - tail - 0.8, ty, { align: 'right' });
      } else {
        doc.text(label, x2 + tail + 0.8, ty, { align: 'left' });
      }
    };

    // 6a. Dãy DIM trục ngang L (trên đỉnh)
    if (dimPlan.top.startEdge) {
      if (dimPlan.top.role === 'outer') {
        drawHorizOuterEdgeDim(dimPlan.top.startEdge, 'left', oy, mapY(drawing.holeEdgeOffset), stepDimY);
      } else {
        const seg = dimPlan.top.startEdge;
        drawHorizontalDim(
          doc,
          mapX(seg.from),
          mapX(seg.to),
          oy,
          mapY(drawing.holeEdgeOffset),
          stepDimY,
          formatEdgeDimLabel(seg),
          dimFontStep,
        );
      }
    }
    if (dimPlan.top.endEdge) {
      if (dimPlan.top.role === 'outer') {
        drawHorizOuterEdgeDim(dimPlan.top.endEdge, 'right', oy, mapY(drawing.holeEdgeOffset), stepDimY);
      } else {
        const seg = dimPlan.top.endEdge;
        drawHorizontalDim(
          doc,
          mapX(seg.from),
          mapX(seg.to),
          mapY(drawing.holeEdgeOffset),
          oy,
          stepDimY,
          formatEdgeDimLabel(seg),
          dimFontStep,
        );
      }
    }

    const visibleTop = selectVisibleStepIndices(dimPlan.top.steps.length, 3);
    for (const idx of visibleTop) {
      const seg = dimPlan.top.steps[idx];
      const x1 = mapX(seg.from);
      const x2 = mapX(seg.to);
      if (x2 - x1 < 4) continue;
      const label = formatDimValue(seg.value, options.roundSymmetricInteger);
      drawHorizontalDim(
        doc,
        x1,
        x2,
        mapY(drawing.holeEdgeOffset),
        mapY(drawing.holeEdgeOffset),
        stepDimY,
        label,
        dimFontStep,
      );
    }

    // 6a-2. Dãy DIM cạnh Dưới (chỉ hiện khi Trên ≠ Dưới)
    if (hasBottomHoleDim && dimPlan.bottom) {
      const botStepY = oy + drawH + (compact ? 5.5 : 8);
      const botHoleY = mapY(drawing.outerH - drawing.holeEdgeOffset);
      if (dimPlan.bottom.startEdge) {
        if (dimPlan.bottom.role === 'outer') {
          drawHorizOuterEdgeDim(dimPlan.bottom.startEdge, 'left', oy + drawH, botHoleY, botStepY);
        } else {
          const seg = dimPlan.bottom.startEdge;
          drawHorizontalDim(
            doc,
            mapX(seg.from),
            mapX(seg.to),
            oy + drawH,
            botHoleY,
            botStepY,
            formatEdgeDimLabel(seg),
            dimFontStep,
            true,
          );
        }
      }
      if (dimPlan.bottom.endEdge) {
        if (dimPlan.bottom.role === 'outer') {
          drawHorizOuterEdgeDim(dimPlan.bottom.endEdge, 'right', oy + drawH, botHoleY, botStepY);
        } else {
          const seg = dimPlan.bottom.endEdge;
          drawHorizontalDim(
            doc,
            mapX(seg.from),
            mapX(seg.to),
            botHoleY,
            oy + drawH,
            botStepY,
            formatEdgeDimLabel(seg),
            dimFontStep,
            true,
          );
        }
      }
      const visibleBot = selectVisibleStepIndices(dimPlan.bottom.steps.length, 3);
      for (const idx of visibleBot) {
        const seg = dimPlan.bottom.steps[idx];
        const x1 = mapX(seg.from);
        const x2 = mapX(seg.to);
        if (x2 - x1 < 4) continue;
        drawHorizontalDim(
          doc,
          x1,
          x2,
          botHoleY,
          botHoleY,
          botStepY,
          formatDimValue(seg.value, options.roundSymmetricInteger),
          dimFontStep,
          true,
        );
      }
    }

    // 6b. Dãy DIM trục đứng W (bên trái)
    const leftStepX = ox - (compact ? 6 : 8);
    if (dimPlan.left.startEdge) {
      const seg = dimPlan.left.startEdge;
      drawVerticalDim(
        doc,
        mapY(seg.from),
        mapY(seg.to),
        ox,
        mapX(drawing.holeEdgeOffset),
        leftStepX,
        formatEdgeDimLabel(seg),
        dimFontStep,
        'left',
      );
    }
    if (dimPlan.left.endEdge) {
      const seg = dimPlan.left.endEdge;
      drawVerticalDim(
        doc,
        mapY(seg.from),
        mapY(seg.to),
        mapX(drawing.holeEdgeOffset),
        ox,
        leftStepX,
        formatEdgeDimLabel(seg),
        dimFontStep,
        'left',
      );
    }

    const visibleLeft = selectVisibleStepIndices(dimPlan.left.steps.length, compact ? 2 : 3);
    for (const idx of visibleLeft) {
      const seg = dimPlan.left.steps[idx];
      const y1 = mapY(seg.from);
      const y2 = mapY(seg.to);
      if (y2 - y1 < 3.5) continue;
      const label = formatDimValue(seg.value, options.roundSymmetricInteger);
      drawVerticalDim(
        doc,
        y1,
        y2,
        mapX(drawing.holeEdgeOffset),
        mapX(drawing.holeEdgeOffset),
        leftStepX,
        label,
        dimFontStep,
        'left',
      );
    }

    // 6b-2. Dãy DIM cạnh Phải (chỉ hiện khi Trái ≠ Phải)
    if (hasRightHoleDim && dimPlan.right) {
      const rightStepX = ox + drawW + (compact ? 5.5 : 7.5);
      const rightHoleX = mapX(drawing.outerW - drawing.holeEdgeOffset);
      if (dimPlan.right.startEdge) {
        const seg = dimPlan.right.startEdge;
        drawVerticalDim(
          doc,
          mapY(seg.from),
          mapY(seg.to),
          ox + drawW,
          rightHoleX,
          rightStepX,
          formatEdgeDimLabel(seg),
          dimFontStep,
          'right',
        );
      }
      if (dimPlan.right.endEdge) {
        const seg = dimPlan.right.endEdge;
        drawVerticalDim(
          doc,
          mapY(seg.from),
          mapY(seg.to),
          rightHoleX,
          ox + drawW,
          rightStepX,
          formatEdgeDimLabel(seg),
          dimFontStep,
          'right',
        );
      }
      const visibleRight = selectVisibleStepIndices(dimPlan.right.steps.length, compact ? 2 : 3);
      for (const idx of visibleRight) {
        const seg = dimPlan.right.steps[idx];
        const y1 = mapY(seg.from);
        const y2 = mapY(seg.to);
        if (y2 - y1 < 3.5) continue;
        drawVerticalDim(
          doc,
          y1,
          y2,
          rightHoleX,
          rightHoleX,
          rightStepX,
          formatDimValue(seg.value, options.roundSymmetricInteger),
          dimFontStep,
          'right',
        );
      }
    }
  }

  if (drawing.rivetSummary && !hasModules) {
    doc.setFont(FONT_NAME, 'normal');
    doc.setFontSize(compact ? 6.3 : 7.5);
    doc.setTextColor(0, 0, 0);
    doc.text(drawing.rivetSummary, ox, boxY + boxH - 2);
  }
}

function drawCircularFlangeInSlot(
  doc: jsPDF,
  drawing: CircularPunchDrawing,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  compact: boolean,
): void {
  const padTop = compact ? 11 : 16;
  const padBottom = compact ? 10 : 14;
  const padSide = compact ? 16 : 22;

  const availW = Math.max(20, boxW - 2 * padSide);
  const availH = Math.max(20, boxH - padTop - padBottom);
  const scale = Math.min(availW, availH) / Math.max(1, drawing.dOut);

  const cx = boxX + boxW / 2;
  const cy = boxY + padTop + availH / 2;

  const mapX = (x: number) => cx + x * scale;
  const mapY = (y: number) => cy - y * scale;

  const rOut = (drawing.dOut / 2) * scale;
  const rIn = (drawing.dIn / 2) * scale;
  const rBcd = (drawing.bcd / 2) * scale;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.14);
  doc.setLineDashPattern([3, 1.5, 0.5, 1.5], 0);
  doc.line(cx - rOut - 4, cy, cx + rOut + 4, cy);
  doc.line(cx, cy - rOut - 4, cx, cy + rOut + 4);

  if (drawing.holesEnabled && drawing.holeCount > 0) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.18);
    doc.circle(cx, cy, rBcd, 'S');
  }
  doc.setLineDashPattern([], 0);

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.45);
  for (const poly of drawing.assembledContours) {
    const pts = samplePolylinePoints(poly, 24);
    if (pts.length >= 3) {
      const start = pts[0];
      const deltas: Array<[number, number]> = [];
      for (let i = 1; i < pts.length; i++) {
        deltas.push([
          mapX(pts[i].x) - mapX(pts[i - 1].x),
          mapY(pts[i].y) - mapY(pts[i - 1].y),
        ]);
      }
      doc.lines(deltas, mapX(start.x), mapY(start.y), [1, 1], 'S', true);
    }
  }

  if (drawing.holesEnabled) {
    for (const h of drawing.holes) {
      drawPdfHole(doc, h, mapX, mapY, scale);
    }
  }

  const dimFont = compact ? 7.2 : 8.8;

  drawHorizontalDim(
    doc,
    cx - rOut,
    cx + rOut,
    cy,
    cy,
    cy - rOut - (compact ? 5.5 : 8),
    `Ø${formatCleanNumber(drawing.dOut)}`,
    dimFont,
  );

  drawHorizontalDim(
    doc,
    cx - rIn,
    cx + rIn,
    cy,
    cy,
    cy + Math.min(rIn * 0.45, 8),
    `Ø${formatCleanNumber(drawing.dIn)}`,
    dimFont,
  );

  if (drawing.holesEnabled && drawing.holeCount > 0) {
    drawHorizontalDim(
      doc,
      cx - rBcd,
      cx + rBcd,
      cy,
      cy,
      cy + rOut + (compact ? 5 : 7),
      `ĐK vòng lỗ Ø${formatCleanNumber(drawing.bcd)}`,
      dimFont,
    );
  }

  doc.setFont(FONT_NAME, 'normal');
  doc.setFontSize(compact ? 6.5 : 7.8);
  doc.setTextColor(0, 0, 0);
  const segText =
    drawing.segments === 1
      ? 'Nguyên vành'
      : drawing.allSegmentsIdentical
        ? `Chia ${drawing.segments} mảnh giống nhau`
        : `Chia ${drawing.segments} mảnh`;
  const pitchNote =
    drawing.holesEnabled && drawing.holeCount > 0
      ? `${drawing.holeCount} lỗ × ${formatCleanNumber(drawing.holeStepDeg, 1)}°`
      : 'Không đột lỗ';
  doc.text(`${pitchNote}  |  ${segText}`, boxX + boxW - 2, boxY + boxH - 2, { align: 'right' });
}

function drawAccessoryInSlot(
  doc: jsPDF,
  drawing: AccessoryPunchDrawing,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  compact: boolean,
): void {
  const rivets = drawing.tailRivetHoles ?? [];
  const hasTailRivets = rivets.length > 0;
  const padX = compact ? 18 : 24;
  const padTop = compact ? 11 : 15;
  const padBottom = hasTailRivets ? (compact ? 14 : 18) : compact ? 10 : 14;
  const availH = Math.max(16, boxH - padTop - padBottom);
  const scale = Math.min(
    (boxW - 2 * padX) / Math.max(1, drawing.width),
    availH / Math.max(1, drawing.totalLength),
  );
  const drawW = drawing.width * scale;
  const drawH = drawing.totalLength * scale;
  const ox = boxX + (boxW - drawW) / 2;
  const oy = boxY + padTop + (availH - drawH) / 2;

  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + drawH - y * scale;

  // Biên phôi đen 100% trên nền trắng
  const pts = samplePolylinePoints(drawing.contour, 14);
  if (pts.length >= 3) {
    const start = pts[0];
    const deltas: Array<[number, number]> = [];
    for (let i = 1; i < pts.length; i++) {
      deltas.push([
        mapX(pts[i].x) - mapX(pts[i - 1].x),
        mapY(pts[i].y) - mapY(pts[i - 1].y),
      ]);
    }
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.45);
    doc.setLineDashPattern([], 0);
    doc.lines(deltas, mapX(start.x), mapY(start.y), [1, 1], 'FD', true);
  }

  // Đường chấn nét đứt đen
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.28);
  doc.setLineDashPattern([2.5, 1.8], 0);
  for (const by of drawing.bendYs) {
    doc.line(mapX(0), mapY(by), mapX(drawing.width), mapY(by));
  }
  doc.setLineDashPattern([], 0);

  // Lỗ treo chính 0.22 mm đen
  if (drawing.holesEnabled) {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.22);
    for (const h of drawing.holes) {
      const hpts = samplePolylinePoints(h, 12);
      if (hpts.length >= 3) {
        const start = hpts[0];
        const deltas: Array<[number, number]> = [];
        for (let i = 1; i < hpts.length; i++) {
          deltas.push([
            mapX(hpts[i].x) - mapX(hpts[i - 1].x),
            mapY(hpts[i].y) - mapY(hpts[i - 1].y),
          ]);
        }
        doc.lines(deltas, mapX(start.x), mapY(start.y), [1, 1], 'FD', true);
      }
    }
  }

  // Lỗ đinh tán trên cánh ôm thân ống (Tai Treo tùy chọn)
  if (hasTailRivets) {
    for (const rv of rivets) {
      const px = mapX(rv.cx);
      const py = mapY(rv.cy);
      const r = Math.max(0.2, (rv.diameter / 2) * scale);
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.22);
      doc.circle(px, py, r, 'FD');
      const cr = r + Math.max(0.4, r * 0.35);
      doc.setLineWidth(0.1);
      doc.line(px - cr, py, px + cr, py);
      doc.line(px, py - cr, px, py + cr);
    }
  }

  const dimFont = compact ? 7.2 : 8.5;
  drawHorizontalDim(
    doc,
    ox,
    ox + drawW,
    oy,
    oy,
    oy - (compact ? 5.5 : 7),
    `W = ${formatCleanNumber(drawing.width)}`,
    dimFont,
  );
  drawVerticalDim(
    doc,
    oy,
    oy + drawH,
    ox + drawW,
    ox + drawW,
    ox + drawW + (compact ? 11.5 : 14.5),
    formatCleanNumber(drawing.totalLength),
    dimFont,
    'right',
  );

  let accY = 0;
  const segDimX = ox - (compact ? 7 : 9);
  for (const seg of drawing.segments) {
    const y0 = mapY(accY);
    const y1 = mapY(accY + seg.length);
    drawVerticalDim(
      doc,
      y1,
      y0,
      ox,
      ox,
      segDimX,
      `${seg.label}=${formatCleanNumber(seg.length)}`,
      dimFont - 0.5,
      'left',
    );
    accY += seg.length;
  }

  if (drawing.holesEnabled && drawing.holes.length > 0) {
    drawVerticalDim(
      doc,
      oy,
      mapY(drawing.holeCenterY),
      ox + drawW,
      ox + drawW,
      ox + drawW + (compact ? 4.5 : 6),
      formatCleanNumber(drawing.kcDinh),
      dimFont - 0.5,
      'right',
    );
  }

  if (hasTailRivets && typeof drawing.tailRivetY === 'number') {
    const rivetYPos = drawing.tailRivetY;
    drawVerticalDim(
      doc,
      mapY(rivetYPos),
      oy + drawH,
      ox + drawW,
      ox + drawW,
      ox + drawW + (compact ? 4.5 : 6),
      formatCleanNumber(rivetYPos),
      dimFont - 0.8,
      'right',
    );

    const xs = Array.from(new Set(rivets.map((r) => r.cx))).sort((a, b) => a - b);
    const bounds = [0, ...xs, drawing.width];
    const botDimY = oy + drawH + (compact ? 5.2 : 7);
    for (let i = 0; i < bounds.length - 1; i++) {
      const a = bounds[i];
      const b = bounds[i + 1];
      if (b - a <= 0.2) continue;
      const yRefA = i === 0 ? oy + drawH : mapY(rivetYPos);
      const yRefB = i === bounds.length - 2 ? oy + drawH : mapY(rivetYPos);
      drawHorizontalDim(
        doc,
        mapX(a),
        mapX(b),
        yRefA,
        yRefB,
        botDimY,
        formatCleanNumber(b - a, 1),
        dimFont - 1.1,
        true,
      );
    }
  }
}

function drawStandaloneBarInSlot(
  doc: jsPDF,
  drawing: StandaloneBarPunchDrawing,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  options: PdfExportOptions,
  compact: boolean,
): void {
  const padTop = compact ? 13 : 18;
  const padBottom = drawing.holesEnabled ? (compact ? 14 : 19) : compact ? 8 : 11;
  const padLeft = compact ? 10 : 14;
  const padRight = compact ? 22 : 28;

  const availW = Math.max(24, boxW - padLeft - padRight);
  const availH = Math.max(14, boxH - padTop - padBottom);
  const scale = Math.min(availW / Math.max(1, drawing.L), availH / Math.max(1, drawing.blankHeight));

  const drawW = drawing.L * scale;
  const drawH = drawing.blankHeight * scale;
  const ox = boxX + padLeft + (availW - drawW) / 2;
  const oy = boxY + padTop + (availH - drawH) / 2;

  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + (drawing.blankHeight - y) * scale;

  const dimFontMain = compact ? 7.5 : 9;
  const dimFontStep = compact ? 6.2 : 7.4;

  // 1. Biên phôi phẳng thực tế (có vát đầu, khấu tự do, khấu điểm chấn)
  const pts = samplePolylinePoints(drawing.flatContour, 12);
  if (pts.length >= 3) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.42);
    doc.setLineDashPattern([], 0);
    const start = pts[0];
    const deltas: Array<[number, number]> = [];
    for (let i = 1; i < pts.length; i++) {
      deltas.push([
        mapX(pts[i].x) - mapX(pts[i - 1].x),
        mapY(pts[i].y) - mapY(pts[i - 1].y),
      ]);
    }
    doc.lines(deltas, mapX(start.x), mapY(start.y), [1, 1], 'S', true);
  }

  // 2. Đường chấn nét đứt
  if (drawing.bendGuides.length > 0) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.2);
    doc.setLineDashPattern([2.2, 1.4], 0);
    for (const g of drawing.bendGuides) {
      doc.line(mapX(g.x1), mapY(g.y1), mapX(g.x2), mapY(g.y2));
    }
    doc.setLineDashPattern([], 0);
  }

  // 3. Đường tim lỗ & lỗ bulong trên cánh B
  const yBoltFlat = drawing.lipG + drawing.holeEdgeOffset;
  if (drawing.holesEnabled && drawing.holes.length > 0) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.14);
    doc.setLineDashPattern([2.4, 1.1, 0.5, 1.1], 0);
    doc.line(mapX(0), mapY(yBoltFlat), mapX(drawing.L), mapY(yBoltFlat));
    doc.setLineDashPattern([], 0);

    for (const h of drawing.holes) {
      drawPdfHole(doc, h, mapX, mapY, scale);
    }
  }

  // 4. Hàng lỗ đinh tán Ø4 trên cánh ôm A (nếu có)
  if (drawing.rivetXs.length > 0) {
    const yRivet = drawing.lipG + drawing.wingB + drawing.wingA / 2;
    const rPaper = Math.max(0.12, (drawing.rivetDiameter / 2) * scale);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.18);
    doc.setLineDashPattern([], 0);
    for (const rx of drawing.rivetXs) {
      doc.circle(mapX(rx), mapY(yRivet), rPaper, 'S');
    }
  }

  // 5. DIM tổng chiều dài L (trên đỉnh)
  const topDimY = oy - (compact ? 6.5 : 9);
  drawHorizontalDim(
    doc,
    ox,
    ox + drawW,
    oy,
    oy,
    topDimY,
    formatDimValue(drawing.L, options.roundSymmetricInteger),
    dimFontMain,
  );

  // 6. DIM khổ cánh A / B / G và tổng khổ phẳng (bên phải)
  const wingDimX = ox + drawW + (compact ? 5.5 : 7.5);
  const totalDimX = ox + drawW + (compact ? 14 : 18);
  const yB0 = drawing.lipG;
  const yB1 = drawing.lipG + drawing.wingB;
  const yA1 = drawing.blankHeight;

  drawVerticalDim(
    doc,
    mapY(yA1),
    mapY(yB1),
    ox + drawW,
    ox + drawW,
    wingDimX,
    formatCleanNumber(drawing.wingA),
    dimFontStep,
    'right',
  );
  drawVerticalDim(
    doc,
    mapY(yB1),
    mapY(yB0),
    ox + drawW,
    ox + drawW,
    wingDimX,
    formatCleanNumber(drawing.wingB),
    dimFontStep,
    'right',
  );
  if (drawing.barShape === 'u' && drawing.lipG > 0) {
    drawVerticalDim(
      doc,
      mapY(yB0),
      mapY(0),
      ox + drawW,
      ox + drawW,
      wingDimX,
      formatCleanNumber(drawing.lipG),
      dimFontStep,
      'right',
    );
  }
  drawVerticalDim(
    doc,
    oy,
    oy + drawH,
    ox + drawW,
    ox + drawW,
    totalDimX,
    formatDimValue(drawing.blankHeight, options.roundSymmetricInteger),
    dimFontMain,
    'right',
  );

  // 7. Chuỗi DIM lỗ (phía dưới thanh)
  if (drawing.holesEnabled && drawing.holeXs.length > 0) {
    const botDimY = oy + drawH + (compact ? 6.0 : 8.5);
    const yHolePaper = mapY(yBoltFlat);
    const firstX = drawing.holeXs[0];
    const lastX = drawing.holeXs[drawing.holeXs.length - 1];

    if (firstX > 0.5) {
      drawHorizontalDim(
        doc,
        mapX(0),
        mapX(firstX),
        oy + drawH,
        yHolePaper,
        botDimY,
        formatDimValue(firstX, options.roundSymmetricInteger),
        dimFontStep,
        true,
      );
    }
    const visSteps = selectVisibleStepIndices(drawing.holeSteps.length, 4);
    for (const idx of visSteps) {
      const x1 = drawing.holeXs[idx];
      const x2 = drawing.holeXs[idx + 1];
      if (mapX(x2) - mapX(x1) < 4) continue;
      drawHorizontalDim(
        doc,
        mapX(x1),
        mapX(x2),
        yHolePaper,
        yHolePaper,
        botDimY,
        formatDimValue(drawing.holeSteps[idx], options.roundSymmetricInteger),
        dimFontStep,
        true,
      );
    }
    if (drawing.L - lastX > 0.5) {
      drawHorizontalDim(
        doc,
        mapX(lastX),
        mapX(drawing.L),
        yHolePaper,
        oy + drawH,
        botDimY,
        formatDimValue(drawing.L - lastX, options.roundSymmetricInteger),
        dimFontStep,
        true,
      );
    }
  }

  // 8. Chú thích vát / khấu / đinh tán gọn dưới đáy khung
  const notes = [drawing.chamferSummary, drawing.notchSummary, drawing.rivetSummary].filter(Boolean);
  if (notes.length > 0) {
    doc.setFont(FONT_NAME, 'normal');
    doc.setFontSize(compact ? 6.0 : 7.2);
    doc.setTextColor(0, 0, 0);
    doc.text(notes.join('  |  '), ox, boxY + boxH - 1.5);
  }
}

function estimateDrawingScale(
  drawing: ComputedFlangeResult['punchDrawing'],
  boxW: number,
  boxH: number,
  compact: boolean,
): number {
  if (boxW <= 24 || boxH <= 24) return 0;
  if (drawing.kind === 'rect') {
    const hasModules = Boolean(drawing.moduleCutXs && drawing.moduleCutXs.length > 0);
    const hasModulesW = Boolean(
      drawing.moduleCutYs &&
        drawing.moduleCutYs.length > 0 &&
        drawing.moduleLengthsW &&
        drawing.moduleLengthsW.length > 0,
    );
    const padTop = compact ? 15 : 22;
    const padLeft = compact ? 16 : 22;
    const padRight = hasModulesW ? (compact ? 22 : 28) : compact ? 14 : 18;
    const padBottom = hasModules ? (compact ? 11 : 16) : compact ? 7 : 10;
    const availW = boxW - padLeft - padRight;
    const availH = boxH - padTop - padBottom;
    if (availW <= 12 || availH <= 12) return 0;
    return Math.min(availW / Math.max(1, drawing.outerW), availH / Math.max(1, drawing.outerH));
  }
  if (drawing.kind === 'bar') {
    const padTop = compact ? 13 : 18;
    const padBottom = drawing.holesEnabled ? (compact ? 14 : 19) : compact ? 8 : 11;
    const padLeft = compact ? 10 : 14;
    const padRight = compact ? 22 : 28;
    const availW = boxW - padLeft - padRight;
    const availH = boxH - padTop - padBottom;
    if (availW <= 20 || availH <= 12) return 0;
    return Math.min(availW / Math.max(1, drawing.L), availH / Math.max(1, drawing.blankHeight));
  }
  if (drawing.kind === 'circular') {
    const pad = compact ? 14 : 20;
    const availW = boxW - 2 * pad;
    const availH = boxH - 2 * pad;
    if (availW <= 12 || availH <= 12) return 0;
    return Math.min(availW / Math.max(1, drawing.dOut), availH / Math.max(1, drawing.dOut));
  }
  const hasTailRivets = (drawing.tailRivetHoles?.length ?? 0) > 0;
  const padX = compact ? 18 : 24;
  const padTop = compact ? 11 : 15;
  const padBottom = hasTailRivets ? (compact ? 14 : 18) : compact ? 10 : 14;
  const availW = boxW - 2 * padX;
  const availH = boxH - padTop - padBottom;
  if (availW <= 12 || availH <= 12) return 0;
  return Math.min(availW / Math.max(1, drawing.width), availH / Math.max(1, drawing.totalLength));
}

function drawItemSlot(
  doc: jsPDF,
  lsx: string,
  meta: FlangeItemMeta,
  result: ComputedFlangeResult,
  slotX: number,
  slotY: number,
  slotW: number,
  slotH: number,
  options: PdfExportOptions,
  compact: boolean,
): void {
  // KHÔNG vẽ khung chia 2 ô hay đường kẻ dọc ngăn trang — khối chữ đặt gọn ở góc trên bên trái
  const infoMaxW = compact ? 80 : 90;
  const topBandH = compact ? 14.5 : 21.0;

  const logoH = compact ? 12.2 : 18.0;
  const logoW = logoH * EUS_LOGO_ASPECT_RATIO;
  const logoX = slotX + 1.0;
  const logoY = slotY + (topBandH - logoH) / 2;
  doc.addImage(EUS_LOGO_BW_DATA_URL, 'PNG', logoX, logoY, logoW, logoH, undefined, 'FAST');

  const effectiveLsx = (meta.lsx ?? lsx).trim();
  const allLines = result.infoLines(effectiveLsx, meta);
  const headerIds = allLines.filter((l) => l.label === 'LSX:' || l.label === 'Mục Số:');
  const bodyLines = allLines.filter((l) => l.label !== 'LSX:' && l.label !== 'Mục Số:');

  const idTextX = logoX + logoW + 3.0;
  const idMaxW = infoMaxW - (idTextX - slotX) - 1.5;
  let idY =
    slotY +
    (headerIds.length > 1 ? (compact ? 5.8 : 8.2) : topBandH / 2 + (compact ? 1.8 : 2.4));
  let maxUsedRightX = logoX + logoW + 2;

  for (const hLine of headerIds) {
    const isHero = hLine.label === 'LSX:';
    const fs = isHero ? (compact ? 12.0 : 15.6) : (compact ? 10.4 : 13.2);
    doc.setFont(FONT_NAME, 'bold');
    doc.setFontSize(fs);
    doc.setTextColor(0, 0, 0);
    const full = `${hLine.label} ${hLine.value}`;
    const fitted = doc.splitTextToSize(full, Math.max(20, idMaxW));
    const txt = fitted[0] ?? full;
    doc.text(txt, idTextX, idY);
    maxUsedRightX = Math.max(maxUsedRightX, idTextX + doc.getTextWidth(txt));
    idY += compact ? 5.4 : 7.4;
  }

  // Khối thông số chính + Ghi chú (nếu có) — chỉ chiếm đúng vùng nội dung chữ ở góc trên trái
  const noteText = (meta.note ?? '').trim();
  doc.setFont(FONT_NAME, 'normal');
  doc.setFontSize(compact ? 8.0 : 9.6);
  const noteWrapped: string[] =
    noteText.length > 0 ? doc.splitTextToSize(noteText, Math.max(24, infoMaxW - 4)) : [];

  const desiredSteps = bodyLines.map((line) => {
    const tier = line.tier ?? (line.bold ? 'primary' : 'normal');
    if (tier === 'hero') return compact ? 6.0 : 8.6;
    if (tier === 'primary') return compact ? 5.2 : 7.2;
    return compact ? 4.5 : 6.3;
  });
  const noteNeededH =
    noteWrapped.length > 0
      ? (compact ? 4.8 : 6.4) + noteWrapped.length * (compact ? 3.6 : 4.6)
      : 0;
  const totalNeededH = desiredSteps.reduce((a, b) => a + b, 0) + noteNeededH;
  const availInfoH = slotH - topBandH - (compact ? 4.5 : 6.5);
  const stepScale = totalNeededH > availInfoH && totalNeededH > 0 ? availInfoH / totalNeededH : 1;

  let textY = slotY + topBandH + (compact ? 4.2 : 6.2);
  let lastTextBottomY = slotY + topBandH;

  bodyLines.forEach((line, idx) => {
    if (textY > slotY + slotH - 2.0) return;

    const tier = line.tier ?? (line.bold ? 'primary' : 'normal');
    const fontSize =
      tier === 'hero'
        ? compact
          ? 12.0
          : 15.2
        : tier === 'primary'
          ? compact
            ? 9.2
            : 11.4
          : compact
            ? 8.0
            : 9.6;

    doc.setFont(FONT_NAME, 'bold');
    doc.setFontSize(fontSize);
    doc.setTextColor(0, 0, 0);
    const lineX = slotX + 1.2;
    doc.text(line.label, lineX, textY);

    const labelW = doc.getTextWidth(line.label) + 1.6;
    doc.setFont(FONT_NAME, tier === 'normal' && !line.bold ? 'normal' : 'bold');
    doc.setTextColor(0, 0, 0);
    const maxValW = infoMaxW - labelW - 2.5;
    const clipped = doc.splitTextToSize(line.value, Math.max(20, maxValW));
    const valTxt = clipped[0] ?? line.value;
    doc.text(valTxt, lineX + labelW, textY);

    maxUsedRightX = Math.max(maxUsedRightX, lineX + labelW + doc.getTextWidth(valTxt));
    lastTextBottomY = textY + 1.4;
    textY += desiredSteps[idx] * stepScale;
  });

  if (noteWrapped.length > 0 && textY < slotY + slotH - 3.5) {
    const noteFs = compact ? 8.0 : 9.6;
    doc.setFont(FONT_NAME, 'bold');
    doc.setFontSize(noteFs);
    doc.setTextColor(0, 0, 0);
    const lineX = slotX + 1.2;
    doc.text('Ghi chú:', lineX, textY);
    maxUsedRightX = Math.max(maxUsedRightX, lineX + doc.getTextWidth('Ghi chú:'));
    lastTextBottomY = textY + 1.4;
    textY += compact ? 3.8 : 4.8;

    doc.setFont(FONT_NAME, 'normal');
    for (const nLine of noteWrapped) {
      if (textY > slotY + slotH - 2.0) break;
      doc.text(nLine, lineX, textY);
      maxUsedRightX = Math.max(maxUsedRightX, lineX + doc.getTextWidth(nLine));
      lastTextBottomY = textY + 1.4;
      textY += compact ? 3.6 : 4.6;
    }
  }

  // So sánh Phương án A (bên phải khối chữ, tận dụng full chiều cao) vs Phương án B (bên dưới khối chữ, kéo dài gần trọn chiều ngang)
  const safeGap = compact ? 3.5 : 5.0;
  const textRight = Math.min(slotX + infoMaxW, maxUsedRightX + 2.0);
  const textBottom = Math.min(slotY + slotH, lastTextBottomY + 1.5);

  const boxA = {
    x: textRight + safeGap,
    y: slotY + 1,
    w: Math.max(0, slotX + slotW - (textRight + safeGap) - 1),
    h: Math.max(0, slotH - 2),
  };
  const boxB = {
    x: slotX + 1,
    y: textBottom + safeGap,
    w: Math.max(0, slotW - 2),
    h: Math.max(0, slotY + slotH - (textBottom + safeGap) - 1),
  };

  const scaleA = estimateDrawingScale(result.punchDrawing, boxA.w, boxA.h, compact);
  const scaleB =
    boxB.h >= (compact ? 36 : 58)
      ? estimateDrawingScale(result.punchDrawing, boxB.w, boxB.h, compact)
      : 0;

  const chosenBox = scaleB > scaleA * 1.03 ? boxB : boxA;

  if (result.punchDrawing.kind === 'rect') {
    drawRectFlangeInSlot(
      doc,
      result.punchDrawing,
      chosenBox.x,
      chosenBox.y,
      chosenBox.w,
      chosenBox.h,
      options,
      compact,
    );
  } else if (result.punchDrawing.kind === 'bar') {
    drawStandaloneBarInSlot(
      doc,
      result.punchDrawing,
      chosenBox.x,
      chosenBox.y,
      chosenBox.w,
      chosenBox.h,
      options,
      compact,
    );
  } else if (result.punchDrawing.kind === 'circular') {
    drawCircularFlangeInSlot(
      doc,
      result.punchDrawing,
      chosenBox.x,
      chosenBox.y,
      chosenBox.w,
      chosenBox.h,
      compact,
    );
  } else {
    drawAccessoryInSlot(
      doc,
      result.punchDrawing,
      chosenBox.x,
      chosenBox.y,
      chosenBox.w,
      chosenBox.h,
      compact,
    );
  }
}

export interface PdfExportItemEntry {
  lsx?: string;
  meta: FlangeItemMeta;
  result: ComputedFlangeResult;
}

/**
 * Phân trang PDF cho cả bản xem trước 2D & xuất PDF:
 * - Chế độ 1 mục / trang: mỗi mục 1 tờ A4.
 * - Chế độ 2 mục / trang: TỰ ĐỘNG NGẮT SANG TRANG A4 MỚI KHI ĐỔI SỐ LSX
 *   (tuyệt đối không ghép 2 LSX khác nhau trên cùng 1 tờ A4!).
 */
export function paginatePdfEntries<T extends { lsx?: string; meta: FlangeItemMeta }>(
  entries: T[],
  perPage: 1 | 2,
  fallbackLsx = '',
  breakOnLsxChange = true,
): T[][] {
  if (entries.length === 0) return [];
  if (perPage === 1) {
    return entries.map((e) => [e]);
  }
  const getLsx = (e: T) => (e.lsx ?? e.meta.lsx ?? fallbackLsx).trim();
  const pages: T[][] = [];
  let i = 0;
  while (i < entries.length) {
    const first = entries[i];
    const next = entries[i + 1];
    if (next && (!breakOnLsxChange || getLsx(first) === getLsx(next))) {
      pages.push([first, next]);
      i += 2;
    } else {
      pages.push([first]);
      i += 1;
    }
  }
  return pages;
}

export function buildFlangePdfDocument(
  lsx: string,
  entries: PdfExportItemEntry[],
  options: PdfExportOptions = { roundSymmetricInteger: true, itemsPerPage: 1 },
): jsPDF {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  registerVietnameseFont(doc);

  const pageW = 297;
  const pageH = 210;
  const marginX = 7;
  const marginY = 7;
  const slotW = pageW - 2 * marginX;
  const perPage = options.itemsPerPage === 2 ? 2 : 1;

  if (entries.length === 0) {
    doc.setFont(FONT_NAME, 'bold');
    doc.setFontSize(14);
    doc.text('Không có mục nào để xuất PDF.', 20, 30);
    return doc;
  }

  const pages = paginatePdfEntries(
    entries,
    perPage,
    lsx,
    options.breakPageOnLsxChange !== false,
  );
  const totalPages = pages.length;

  pages.forEach((pageEntries, p) => {
    if (p > 0) doc.addPage('a4', 'landscape');
    const pageLsx = (pageEntries[0].lsx ?? pageEntries[0].meta.lsx ?? lsx).trim();

    if (perPage === 1) {
      const entry = pageEntries[0];
      drawItemSlot(
        doc,
        pageLsx,
        entry.meta,
        entry.result,
        marginX,
        marginY,
        slotW,
        pageH - 2 * marginY - 4,
        options,
        false,
      );
    } else {
      const slotH = (pageH - 2 * marginY - 8) / 2;
      const topEntry = pageEntries[0];
      drawItemSlot(
        doc,
        pageLsx,
        topEntry.meta,
        topEntry.result,
        marginX,
        marginY,
        slotW,
        slotH,
        options,
        true,
      );

      const midY = marginY + slotH + 2;
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.22);
      doc.setLineDashPattern([3, 2], 0);
      doc.line(marginX, midY, pageW - marginX, midY);
      doc.setLineDashPattern([], 0);

      const bottomEntry = pageEntries[1];
      if (bottomEntry) {
        drawItemSlot(
          doc,
          pageLsx,
          bottomEntry.meta,
          bottomEntry.result,
          marginX,
          midY + 2,
          slotW,
          slotH,
          options,
          true,
        );
      }
    }

    doc.setFont(FONT_NAME, 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(0, 0, 0);
    doc.text(`Trang ${p + 1} / ${totalPages}`, pageW - marginX, pageH - 2.5, { align: 'right' });
  });

  return doc;
}

export function exportPdfToBlob(
  lsx: string,
  entries: PdfExportItemEntry[],
  options: PdfExportOptions,
): Blob {
  return buildFlangePdfDocument(lsx, entries, options).output('blob');
}

export function exportPdfToArrayBuffer(
  lsx: string,
  entries: PdfExportItemEntry[],
  options: PdfExportOptions,
): ArrayBuffer {
  return buildFlangePdfDocument(lsx, entries, options).output('arraybuffer');
}

// ============================================================================
// XUẤT PDF TRẢI TẤM (NESTING) KHỔ A4 NGANG — 100% ĐEN TRẮNG (#000000 / #FFFFFF)
// ============================================================================

function drawNestingSheetPage(
  doc: jsPDF,
  lsx: string,
  sheet: NestedSheet,
  nesting: NestingResult,
  pageIdx: number,
  totalPages: number,
): void {
  const pageW = 297;
  const pageH = 210;
  const mx = 5;
  const my = 5;

  // Thu thập danh sách LSX thực tế có trên tấm tôn này
  const sheetLsxSet = new Set<string>();
  for (const pl of sheet.placements) {
    if (pl.sourceLsx.trim()) sheetLsxSet.add(pl.sourceLsx.trim());
  }
  const sheetLsxs = Array.from(sheetLsxSet);
  const effectiveLsxHeader =
    sheetLsxs.length === 1
      ? `LSX ${sheetLsxs[0]} — `
      : sheetLsxs.length > 1
        ? `LSX ${sheetLsxs.join(', ')} — `
        : lsx.trim()
          ? `LSX ${lsx.trim()} — `
          : '';

  const cncFilename = buildNestingSheetCncFilename(lsx, sheet.sheetIndex);

  // 1. Tiêu đề gọn sạch kèm Logo EUS B&W — 100% Đen Trắng
  // Phân cấp nổi bật 3 thông số vận hành máy cắt: ĐỘ DÀY · KHỔ TÔN · TÊN FILE .CNC
  const hdrH = 15.2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.35);
  doc.rect(mx, my, pageW - 2 * mx, hdrH, 'FD');

  const logoH = 12.2;
  const logoW = logoH * EUS_LOGO_ASPECT_RATIO;
  doc.addImage(EUS_LOGO_BW_DATA_URL, 'PNG', mx + 2.0, my + (hdrH - logoH) / 2, logoW, logoH);
  const hdrTextX = mx + 2.0 + logoW + 2.6;
  const hdrRightX = pageW - mx - 2.4;

  // Hàng chính (lớn & đậm nhất): ĐỘ DÀY | KHỔ TÔN | FILE CNC
  const isCoilSheet = Boolean(sheet.isCoilMode);
  const coilCutLenMm =
    isCoilSheet && sheet.effectiveCutLengthMm && sheet.effectiveCutLengthMm > 0
      ? sheet.effectiveCutLengthMm
      : null;
  const badgeY = my + 1.3;
  const badgeH = 7.4;
  const badgeBaselineY = badgeY + 5.35;
  const thkText = `ĐỘ DÀY: ${formatCleanNumber(sheet.thickness)}mm`;
  const sizeText = coilCutLenMm
    ? `CUỘN: ${formatCleanNumber(sheet.sheetWidth)} × Cắt ${formatCleanNumber(coilCutLenMm)} mm`
    : `KHỔ: ${formatCleanNumber(sheet.sheetWidth)} × ${formatCleanNumber(sheet.sheetLength)} mm`;
  const fileText = `FILE: ${cncFilename}`;

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(12.2);
  doc.setTextColor(0, 0, 0);
  const padBadgeX = 2.6;
  const gapBadge = 2.2;

  const thkW = doc.getTextWidth(thkText) + padBadgeX * 2;
  const sizeW = doc.getTextWidth(sizeText) + padBadgeX * 2;

  // Khung 1: ĐỘ DÀY
  doc.setLineWidth(0.45);
  doc.rect(hdrTextX, badgeY, thkW, badgeH, 'D');
  doc.text(thkText, hdrTextX + padBadgeX, badgeBaselineY);

  // Khung 2: KHỔ TÔN
  const sizeX = hdrTextX + thkW + gapBadge;
  doc.rect(sizeX, badgeY, sizeW, badgeH, 'D');
  doc.text(sizeText, sizeX + padBadgeX, badgeBaselineY);

  // Khung 3: TÊN FILE CNC (tự co cỡ chữ nếu tên quá dài, không tràn mép phải)
  const fileX = sizeX + sizeW + gapBadge;
  const maxFileBoxW = Math.max(40, hdrRightX - fileX);
  let fileFont = 12.2;
  doc.setFontSize(fileFont);
  while (fileFont > 8.5 && doc.getTextWidth(fileText) + padBadgeX * 2 > maxFileBoxW) {
    fileFont -= 0.5;
    doc.setFontSize(fileFont);
  }
  const fileBoxW = Math.min(maxFileBoxW, doc.getTextWidth(fileText) + padBadgeX * 2);
  doc.rect(fileX, badgeY, fileBoxW, badgeH, 'D');
  doc.text(fileText, fileX + padBadgeX, badgeY + 5.25);

  // Hàng phụ (cỡ chữ nhỏ gọn): LSX · Tấm #k/N · cấu hình · Tận dụng
  const rotMode = sheet.effectiveRotationMode ?? resolveNestingRotationMode(nesting.config);
  const rotStr = sheet.isManualEdited
    ? 'Chỉnh sửa tay 2D'
    : rotMode === '0'
      ? 'Xếp 0°'
      : rotMode === '90'
        ? 'Xoay 90°'
        : rotMode === '0-90'
          ? 'Xoay 0°/90°'
          : 'Xoay thông minh';
  const remCount = sheet.remnantPlan?.enabled ? sheet.remnantPlan.remnants.length : 0;
  const remAreaM2 =
    remCount > 0
      ? ((sheet.remnantPlan?.totalRemnantAreaMm2 ?? 0) / 1_000_000).toFixed(2)
      : '';
  const coilRangeStr = coilCutLenMm
    ? `Tôn cuộn ${formatCleanNumber(sheet.sheetWidth)}×${formatCleanNumber(sheet.sheetLength)}mm · `
    : '';
  const modeStr = `${coilRangeStr}${nesting.config.coEdge ? 'Cắt Trùng Đường 0mm' : `Khe ${nesting.config.gap}mm`} · ${rotStr}${remCount > 0 ? ` · Tôn thừa: ${remCount} mảng (${remAreaM2} m²)` : ''}`;
  doc.setFont(FONT_NAME, 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(0, 0, 0);
  doc.text(
    `${effectiveLsxHeader}Tấm #${sheet.sheetIndex}/${nesting.sheets.length}  ·  ${modeStr}`,
    hdrTextX,
    my + 13.0,
  );

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(8.4);
  doc.text(
    coilCutLenMm
      ? `Tận dụng (0..${formatCleanNumber(coilCutLenMm)}): ${sheet.utilizationPct}% (${sheet.placements.length} phôi)`
      : `Tận dụng: ${sheet.utilizationPct}% (${sheet.placements.length} phôi)`,
    hdrRightX,
    my + 13.0,
    { align: 'right' },
  );

  // 2. Vùng vẽ tấm tôn phóng to TỐI ĐA
  const drawBoxX = mx;
  const drawBoxY = my + hdrH + 1.0;
  const drawBoxW = pageW - 2 * mx;
  const drawBoxH = pageH - drawBoxY - 6.2;

  const padLeft = 9.5;
  const padRight = 2.5;
  const padTop = 6.5;
  const padBottom = 2.0;
  const scale = Math.min(
    (drawBoxW - padLeft - padRight) / Math.max(1, sheet.sheetLength),
    (drawBoxH - padTop - padBottom) / Math.max(1, sheet.sheetWidth),
  );
  const sw = sheet.sheetLength * scale;
  const sh = sheet.sheetWidth * scale;
  const ox = drawBoxX + padLeft + (drawBoxW - padLeft - padRight - sw) / 2;
  const oy = drawBoxY + padTop + (drawBoxH - padTop - padBottom - sh) / 2;

  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + sh - y * scale;

  // Khung tấm tôn — Nền trắng nét đen 0.5mm
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.5);
  doc.rect(ox, oy, sw, sh, 'FD');

  // Với Tôn cuộn: phân vùng phần cuộn chưa cắt [X_end .. sheetLength] bằng nền xám rất nhạt (không tính tôn thừa)
  if (coilCutLenMm !== null && coilCutLenMm < sheet.sheetLength - 1) {
    const xCutPdf = mapX(coilCutLenMm);
    const uncutW = sheet.sheetLength - coilCutLenMm;
    const uncutWPdf = uncutW * scale;
    doc.setFillColor(242, 242, 242);
    doc.rect(xCutPdf, oy + 0.25, Math.max(0, uncutWPdf - 0.25), Math.max(0, sh - 0.5), 'F');
    if (uncutWPdf >= 18) {
      const uncutLbl = `Cuộn chưa cắt (${formatCleanNumber(uncutW)} mm)`;
      const fzUncut = Math.max(5.5, Math.min(9.0, (uncutWPdf * 1.9) / Math.max(8, uncutLbl.length * 0.52)));
      doc.setFont(FONT_NAME, 'normal');
      doc.setFontSize(fzUncut);
      doc.setTextColor(70, 70, 70);
      doc.text(uncutLbl, xCutPdf + uncutWPdf / 2, oy + sh / 2 + fzUncut * 0.13, { align: 'center' });
      doc.setTextColor(0, 0, 0);
    }
  }

  // Dim khổ tấm tôn (Tôn cuộn ghi rõ đoạn cắt thực 0..X_end so với chiều dài khung cuộn)
  if (coilCutLenMm !== null) {
    drawHorizontalDim(
      doc,
      ox,
      mapX(coilCutLenMm),
      oy,
      oy,
      oy - 3.6,
      `Cắt thực: ${formatCleanNumber(coilCutLenMm)} mm`,
      8.5,
    );
  } else {
    drawHorizontalDim(
      doc,
      ox,
      ox + sw,
      oy,
      oy,
      oy - 3.6,
      `${formatCleanNumber(sheet.sheetLength)} mm`,
      8.5,
    );
  }
  drawVerticalDim(
    doc,
    oy,
    oy + sh,
    ox,
    ox,
    ox - 3.6,
    `${formatCleanNumber(sheet.sheetWidth)}`,
    8.5,
    'left',
  );

  // 3. Vẽ từng phôi + lỗ + SỐ MỤC ĐEN ĐẬM (100% B&W, halo trắng không che lỗ/viền)
  for (const pl of sheet.placements) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.3);
    for (const poly of pl.contours) {
      const pts = samplePolylinePoints(poly, 12);
      if (pts.length >= 3) {
        const start = pts[0];
        const deltas: Array<[number, number]> = [];
        for (let i = 1; i < pts.length; i++) {
          deltas.push([
            mapX(pts[i].x) - mapX(pts[i - 1].x),
            mapY(pts[i].y) - mapY(pts[i - 1].y),
          ]);
        }
        doc.setFillColor(255, 255, 255);
        doc.lines(deltas, mapX(start.x), mapY(start.y), [1, 1], 'FD', true);
      }
    }

    // Lỗ đột
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.18);
    for (const h of pl.holes) {
      const pts = samplePolylinePoints(h, 8);
      if (pts.length >= 3) {
        const start = pts[0];
        const deltas: Array<[number, number]> = [];
        for (let i = 1; i < pts.length; i++) {
          deltas.push([
            mapX(pts[i].x) - mapX(pts[i - 1].x),
            mapY(pts[i].y) - mapY(pts[i - 1].y),
          ]);
        }
        doc.setFillColor(255, 255, 255);
        doc.lines(deltas, mapX(start.x), mapY(start.y), [1, 1], 'FD', true);
      }
    }

    // Số mục in đậm theo vùng trống an toàn giữa các lỗ, chỉ viền sáng trắng mỏng
    const labelStr = pl.pdfLabel.trim();
    if (labelStr.length > 0) {
      const lx = mapX(pl.pdfLabelPos.x);
      const ly = mapY(pl.pdfLabelPos.y);
      let fallbackClearMm = Math.min(pl.placedWidth, pl.placedHeight) * 0.25;
      if (!(pl.pdfLabelClearRadius && pl.pdfLabelClearRadius > 0) && pl.contours[0]) {
        const outerPts = samplePolylinePoints(pl.contours[0], 10);
        if (outerPts.length >= 3) {
          let area2 = 0;
          let perim = 0;
          for (let i = 0; i < outerPts.length; i++) {
            const a = outerPts[i];
            const b = outerPts[(i + 1) % outerPts.length];
            area2 += a.x * b.y - b.x * a.y;
            perim += Math.hypot(b.x - a.x, b.y - a.y);
          }
          const inradiusApprox = perim > 1e-3 ? Math.abs(area2) / perim : fallbackClearMm;
          if (Number.isFinite(inradiusApprox) && inradiusApprox > 0) {
            fallbackClearMm = Math.max(4, Math.min(fallbackClearMm, inradiusApprox * 0.65));
          }
        }
      }
      const clearRadiusMmPdf =
        (pl.pdfLabelClearRadius && pl.pdfLabelClearRadius > 0
          ? pl.pdfLabelClearRadius
          : fallbackClearMm) * scale;
      const charCount = Math.max(1, labelStr.length);
      const maxByRadius = (clearRadiusMmPdf * 1.45) / (0.55 + charCount * 0.42);
      const fontSize = Math.min(10.5, Math.max(3.8, maxByRadius));
      doc.setFont(FONT_NAME, 'bold');
      doc.setFontSize(fontSize);
      const txtH = fontSize * 0.36;
      const baselineY = ly + txtH * 0.36;
      const haloOffset = Math.max(0.16, Math.min(0.42, fontSize * 0.045));
      const offsets: Array<[number, number]> = [
        [-haloOffset, 0],
        [haloOffset, 0],
        [0, -haloOffset],
        [0, haloOffset],
        [-haloOffset * 0.7, -haloOffset * 0.7],
        [haloOffset * 0.7, -haloOffset * 0.7],
        [-haloOffset * 0.7, haloOffset * 0.7],
        [haloOffset * 0.7, haloOffset * 0.7],
      ];
      doc.setTextColor(255, 255, 255);
      for (const [dx, dy] of offsets) {
        doc.text(labelStr, lx + dx, baselineY + dy, { align: 'center' });
      }
      doc.setTextColor(0, 0, 0);
      doc.text(labelStr, lx, baselineY, { align: 'center' });
    }
  }

  // 4. Vẽ đường cắt khoanh tách tôn thừa / cắt đứt cuộn X_end & nhãn kích thước từng mảng tôn thừa thực (100% Đen Trắng)
  if (sheet.remnantPlan && sheet.remnantPlan.cutLines.length > 0) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.38);
    doc.setLineDashPattern([2.4, 1.5], 0);
    for (const rc of sheet.remnantPlan.cutLines) {
      doc.line(mapX(rc.x1), mapY(rc.y1), mapX(rc.x2), mapY(rc.y2));
    }
    doc.setLineDashPattern([], 0);
  }
  if (sheet.remnantPlan?.enabled && sheet.remnantPlan.remnants.length > 0) {
    for (const rem of sheet.remnantPlan.remnants) {
      const rwPdf = rem.width * scale;
      const rhPdf = rem.height * scale;
      const cx = mapX(rem.x + rem.width / 2);
      const cy = mapY(rem.y + rem.height / 2);
      const label = `Dư: ${formatCleanNumber(rem.width)} × ${formatCleanNumber(rem.height)}`;
      const maxByW = (rwPdf * 2.2) / Math.max(6, label.length * 0.52);
      const maxByH = rhPdf * 0.55;
      const fz = Math.max(5.5, Math.min(10.5, maxByW, maxByH));
      doc.setFont(FONT_NAME, 'bold');
      doc.setFontSize(fz);
      doc.setTextColor(0, 0, 0);
      doc.text(label, cx, cy + fz * 0.13, { align: 'center' });
    }
  }

  // Chân trang gọn 1 dòng đen 100%
  doc.setFont(FONT_NAME, 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(0, 0, 0);
  const grpLine = nesting.groupSummaries
    .map((g) =>
      g.isCoilMode
        ? `Tôn cuộn ${formatCleanNumber(g.thickness)}mm: ${g.sheetCount} tấm · Tổng ${((g.totalCoilLengthMm ?? 0) / 1000).toFixed(2)} m (${g.avgUtilizationPct}%)`
        : `Tôn tấm ${formatCleanNumber(g.thickness)}mm: ${g.sheetCount} tấm (${g.avgUtilizationPct}%)`,
    )
    .join('  |  ');
  doc.text(`Tổng hợp: ${grpLine}`, mx, pageH - 2.6);
  doc.text(`Trang ${pageIdx + 1} / ${totalPages}`, pageW - mx, pageH - 2.6, { align: 'right' });
}

export function exportNestingPdfBlob(lsx: string, nesting: NestingResult): Blob {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  registerVietnameseFont(doc);

  if (nesting.sheets.length === 0) {
    doc.setFont(FONT_NAME, 'bold');
    doc.setFontSize(13);
    doc.text('Chưa có tấm tôn nào được xếp (kiểm tra cảnh báo vượt khổ tôn).', 20, 30);
    return doc.output('blob');
  }

  nesting.sheets.forEach((sheet, idx) => {
    if (idx > 0) doc.addPage('a4', 'landscape');
    drawNestingSheetPage(doc, lsx, sheet, nesting, idx, nesting.sheets.length);
  });

  return doc.output('blob');
}

export function exportNestingPdfArrayBuffer(lsx: string, nesting: NestingResult): ArrayBuffer {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  registerVietnameseFont(doc);

  if (nesting.sheets.length === 0) {
    doc.setFont(FONT_NAME, 'bold');
    doc.setFontSize(13);
    doc.text('Chưa có tấm tôn nào được xếp (kiểm tra cảnh báo vượt khổ tôn).', 20, 30);
    return doc.output('arraybuffer');
  }

  nesting.sheets.forEach((sheet, idx) => {
    if (idx > 0) doc.addPage('a4', 'landscape');
    drawNestingSheetPage(doc, lsx, sheet, nesting, idx, nesting.sheets.length);
  });

  return doc.output('arraybuffer');
}
