import { jsPDF } from 'jspdf';
import { ROBOTO_BOLD_BASE64, ROBOTO_REGULAR_BASE64 } from '../assets/fonts/robotoFontData';
import { createOvalHolePolyline, samplePolylinePoints } from './geometry2d';
import { formatCleanNumber, formatPdfStepDim } from './holeDistribution';
import type {
  CircularPunchDrawing,
  ComputedFlangeResult,
  FlangeItemMeta,
  NestedSheet,
  NestingResult,
  PdfExportOptions,
  PlacedHole2D,
  RectPunchDrawing,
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
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.18);
  doc.setLineDashPattern([], 0);
  doc.line(x1, yRef1 + dir1 * 0.8, x1, yDim + dir1 * 1.4);
  doc.line(x2, yRef2 + dir2 * 0.8, x2, yDim + dir2 * 1.4);
  doc.line(x1, yDim, x2, yDim);
  drawDimTick(doc, x1, yDim, 1.1);
  drawDimTick(doc, x2, yDim, 1.1);

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(fontSize);
  doc.setTextColor(15, 23, 42);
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
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.18);
  doc.setLineDashPattern([], 0);
  doc.line(xRef1 + dir1 * 0.8, y1, xDim + dir1 * 1.4, y1);
  doc.line(xRef2 + dir2 * 0.8, y2, xDim + dir2 * 1.4, y2);
  doc.line(xDim, y1, xDim, y2);
  drawDimTick(doc, xDim, y1, 1.1);
  drawDimTick(doc, xDim, y2, 1.1);

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(fontSize);
  doc.setTextColor(15, 23, 42);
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
  const isCorner = hole.role === 'corner';

  doc.setDrawColor(isCorner ? 3 : 15, isCorner ? 105 : 23, isCorner ? 161 : 42);
  doc.setLineWidth(0.28);
  doc.setLineDashPattern([], 0);

  if (hole.spec.shape === 'round') {
    const r = Math.max(0.65, (hole.spec.diameter / 2) * scale);
    doc.circle(px, py, r, 'S');
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.12);
    const cr = r + 0.6;
    doc.line(px - cr, py, px + cr, py);
    doc.line(px, py - cr, px, py + cr);
  } else {
    const minW = Math.max(hole.spec.ovalWidth, 1.3 / scale);
    const minL = Math.max(hole.spec.ovalLength, minW);
    const ovalPoly = createOvalHolePolyline(
      hole.cx,
      hole.cy,
      minW,
      minL,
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
    const cr = Math.max(0.9, (minW / 2) * scale + 0.5);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.12);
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
  const padTop = compact ? 15 : 22;
  const padLeft = compact ? 16 : 22;
  const padRight = compact ? 14 : 18;
  const padBottom = hasModules ? (compact ? 11 : 16) : compact ? 7 : 10;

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

  // 1. Nét phủ bì
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.42);
  doc.setLineDashPattern([], 0);
  doc.rect(ox, oy, drawW, drawH, 'S');

  // 2. Nét lọt lòng
  const insetB = drawing.wingB * scale;
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.28);
  doc.rect(ox + insetB, oy + insetB, drawing.innerW * scale, drawing.innerH * scale, 'S');

  // 3. Đường cắt chia Module chiều L (nét đứt đỏ cam nổi bật + Dim từng đoạn bên dưới)
  if (hasModules && drawing.moduleCutXs && drawing.moduleLengths) {
    doc.setDrawColor(217, 119, 6); // amber-600
    doc.setLineWidth(0.32);
    doc.setLineDashPattern([2.5, 1.5], 0);
    for (const cutX of drawing.moduleCutXs) {
      const px = mapX(cutX);
      doc.line(px, oy - 1.5, px, oy + drawH + 1.5);
    }
    doc.setLineDashPattern([], 0);

    // Dim chiều dài từng đoạn module phía dưới khung bích
    const modDimY = oy + drawH + (compact ? 5.2 : 7.5);
    let cursorX = 0;
    for (const segL of drawing.moduleLengths) {
      const x1 = mapX(cursorX);
      const x2 = mapX(cursorX + segL);
      drawHorizontalDim(
        doc,
        x1,
        x2,
        oy + drawH,
        oy + drawH,
        modDimY,
        formatCleanNumber(segL, 1),
        dimFontStep,
        true,
      );
      cursorX += segL;
    }
  }

  // 4. Đường tim lỗ & hình dạng lỗ thực
  if (drawing.holesEnabled && drawing.holes.length > 0) {
    const insetHole = drawing.holeEdgeOffset * scale;
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.16);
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
    drawing.holesEnabled && drawing.topSteps.length > 0
      ? oy - (compact ? 11.5 : 16.5)
      : oy - (compact ? 6.5 : 9.5);

  drawHorizontalDim(
    doc,
    ox,
    ox + drawW,
    oy,
    oy,
    topTotalDimY,
    formatCleanNumber(drawing.outerW),
    dimFontMain,
  );

  drawVerticalDim(
    doc,
    oy,
    oy + drawH,
    ox + drawW,
    ox + drawW,
    ox + drawW + (compact ? 6.5 : 9),
    formatCleanNumber(drawing.outerH),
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
    formatCleanNumber(drawing.innerW),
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
    formatCleanNumber(drawing.innerH),
    dimFontMain,
    'right',
  );

  // 6. Dim tim lỗ góc & bước lỗ
  if (drawing.holesEnabled) {
    const leftStepX = ox - (compact ? 6 : 8);
    if (drawing.leftHoleYs.length > 0) {
      const firstY = drawing.leftHoleYs[0];
      const lastY = drawing.leftHoleYs[drawing.leftHoleYs.length - 1];
      drawVerticalDim(
        doc,
        oy,
        mapY(firstY),
        ox,
        mapX(drawing.holeEdgeOffset),
        leftStepX,
        formatCleanNumber(firstY),
        dimFontStep,
        'left',
      );
      if (Math.abs(drawing.outerH - lastY) > 0.1) {
        drawVerticalDim(
          doc,
          mapY(lastY),
          oy + drawH,
          mapX(drawing.holeEdgeOffset),
          ox,
          leftStepX,
          formatCleanNumber(drawing.outerH - lastY),
          dimFontStep,
          'left',
        );
      }
    }

    const visibleTop = selectVisibleStepIndices(drawing.topSteps.length, 3);
    for (const idx of visibleTop) {
      const x1 = mapX(drawing.topHoleXs[idx]);
      const x2 = mapX(drawing.topHoleXs[idx + 1]);
      if (x2 - x1 < 4) continue;
      const label = formatPdfStepDim(drawing.topSteps[idx], options.roundSymmetricInteger);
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

    const visibleLeft = selectVisibleStepIndices(drawing.leftSteps.length, compact ? 2 : 3);
    for (const idx of visibleLeft) {
      const y1 = mapY(drawing.leftHoleYs[idx]);
      const y2 = mapY(drawing.leftHoleYs[idx + 1]);
      if (y2 - y1 < 3.5) continue;
      const label = formatPdfStepDim(drawing.leftSteps[idx], options.roundSymmetricInteger);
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
  }

  if (drawing.rivetSummary && !hasModules) {
    doc.setFont(FONT_NAME, 'normal');
    doc.setFontSize(compact ? 6.3 : 7.5);
    doc.setTextColor(71, 85, 105);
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

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.15);
  doc.setLineDashPattern([3, 1.5, 0.5, 1.5], 0);
  doc.line(cx - rOut - 4, cy, cx + rOut + 4, cy);
  doc.line(cx, cy - rOut - 4, cx, cy + rOut + 4);

  if (drawing.holesEnabled && drawing.holeCount > 0) {
    doc.setDrawColor(2, 132, 199);
    doc.setLineWidth(0.2);
    doc.circle(cx, cy, rBcd, 'S');
  }
  doc.setLineDashPattern([], 0);

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.4);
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
  doc.setTextColor(51, 65, 85);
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
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.setLineDashPattern([], 0);
  doc.rect(slotX, slotY, slotW, slotH, 'S');

  const infoW = compact ? 76 : 86;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(slotX + infoW, slotY, slotX + infoW, slotY + slotH);

  const headerH = compact ? 7 : 9.5;
  doc.setFillColor(241, 245, 249);
  doc.rect(slotX + 0.2, slotY + 0.2, infoW - 0.4, headerH, 'F');
  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(compact ? 7.2 : 8.8);
  doc.setTextColor(3, 105, 161);
  doc.text('EUSTEEL HẢI PHÒNG — BẢN VẼ ĐỘT', slotX + 3, slotY + (compact ? 4.9 : 6.4));

  const lines = result.infoLines(lsx, meta);
  let textY = slotY + headerH + (compact ? 6.2 : 9.5);

  for (const line of lines) {
    if (textY > slotY + slotH - 2.5) break;

    const tier = line.tier ?? (line.bold ? 'primary' : 'normal');
    let fontSize: number;
    let stepY: number;

    if (tier === 'hero') {
      fontSize = compact ? 11.5 : 15.5;
      stepY = compact ? 8.2 : 12.2;
    } else if (tier === 'primary') {
      fontSize = compact ? 8.5 : 11.2;
      stepY = compact ? 6.5 : 9.5;
    } else {
      fontSize = compact ? 7.2 : 9.0;
      stepY = compact ? 5.8 : 8.2;
    }

    doc.setFont(FONT_NAME, 'bold');
    doc.setFontSize(fontSize);
    doc.setTextColor(
      tier === 'hero' ? 3 : tier === 'primary' ? 15 : 71,
      tier === 'hero' ? 105 : tier === 'primary' ? 23 : 85,
      tier === 'hero' ? 161 : tier === 'primary' ? 42 : 105,
    );
    doc.text(line.label, slotX + 3.5, textY);

    const labelW = doc.getTextWidth(line.label) + 1.8;
    doc.setFont(FONT_NAME, tier === 'normal' && !line.bold ? 'normal' : 'bold');
    doc.setTextColor(15, 23, 42);
    const maxValW = infoW - labelW - 5;
    const clipped = doc.splitTextToSize(line.value, Math.max(20, maxValW));
    doc.text(clipped[0] ?? line.value, slotX + 3.5 + labelW, textY);

    textY += stepY;
  }

  const drawX = slotX + infoW + 2;
  const drawY = slotY + 2;
  const drawW = slotW - infoW - 4;
  const drawH = slotH - 4;

  if (result.punchDrawing.kind === 'rect') {
    drawRectFlangeInSlot(doc, result.punchDrawing, drawX, drawY, drawW, drawH, options, compact);
  } else {
    drawCircularFlangeInSlot(doc, result.punchDrawing, drawX, drawY, drawW, drawH, compact);
  }
}

export interface PdfExportItemEntry {
  meta: FlangeItemMeta;
  result: ComputedFlangeResult;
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

  const totalPages = Math.ceil(entries.length / perPage);
  const lsxFooter = lsx.trim().length > 0 ? ` · LSX ${lsx.trim()}` : '';

  for (let p = 0; p < totalPages; p++) {
    if (p > 0) doc.addPage('a4', 'landscape');

    if (perPage === 1) {
      const entry = entries[p];
      drawItemSlot(
        doc,
        lsx,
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
      const topEntry = entries[p * 2];
      drawItemSlot(
        doc,
        lsx,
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
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.22);
      doc.setLineDashPattern([3, 2], 0);
      doc.line(marginX, midY, pageW - marginX, midY);
      doc.setLineDashPattern([], 0);

      const bottomEntry = entries[p * 2 + 1];
      if (bottomEntry) {
        drawItemSlot(
          doc,
          lsx,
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
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`EUS-BichV · EUSTEEL Hải Phòng${lsxFooter}`, marginX, pageH - 2.5);
    doc.text(`Trang ${p + 1} / ${totalPages}`, pageW - marginX, pageH - 2.5, { align: 'right' });
  }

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
// XUẤT PDF SƠ ĐỒ TRẢI TẤM (NESTING) KHỔ A4 NGANG IN KÈM LSX CHO TỔ CẮT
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
  const mx = 10;
  const my = 10;

  // Khung tiêu đề đầu trang
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.rect(mx, my, pageW - 2 * mx, 18, 'FD');

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(12);
  doc.setTextColor(3, 105, 161);
  const titleLsx = lsx.trim() ? `LSX ${lsx.trim()} — ` : '';
  doc.text(
    `EUSTEEL HẢI PHÒNG · ${titleLsx}SƠ ĐỒ TRẢI TẤM #${sheet.sheetIndex}/${nesting.sheets.length}`,
    mx + 4,
    my + 7,
  );

  doc.setFont(FONT_NAME, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  const modeStr = `${nesting.config.coEdge ? 'Cắt liền đường (Co-Edge 0mm)' : `Khe ${nesting.config.gap}mm`} · Lề ${nesting.config.margin}mm · ${nesting.config.smartRotate ? 'Xoay 0°/90°' : 'Xếp thẳng 0°'}`;
  doc.text(
    `Vật liệu: ${sheet.material} dày ${formatCleanNumber(sheet.thickness)} mm  |  Khổ tôn: ${formatCleanNumber(sheet.sheetWidth)} × ${formatCleanNumber(sheet.sheetLength)} mm  |  ${modeStr}`,
    mx + 4,
    my + 14,
  );

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 118, 110);
  doc.text(
    `Tận dụng: ${sheet.utilizationPct}% (${sheet.placements.length} phôi)`,
    pageW - mx - 4,
    my + 10.5,
    { align: 'right' },
  );

  // Vùng vẽ sơ đồ tấm tôn vector 1:1 tỷ lệ chuẩn
  const drawBoxX = mx;
  const drawBoxY = my + 24;
  const drawBoxW = pageW - 2 * mx;
  const drawBoxH = 136;

  const pad = 10;
  const scale = Math.min(
    (drawBoxW - 2 * pad) / Math.max(1, sheet.sheetLength),
    (drawBoxH - 2 * pad) / Math.max(1, sheet.sheetWidth),
  );
  const sw = sheet.sheetLength * scale;
  const sh = sheet.sheetWidth * scale;
  const ox = drawBoxX + (drawBoxW - sw) / 2;
  const oy = drawBoxY + (drawBoxH - sh) / 2;

  const mapX = (x: number) => ox + x * scale;
  const mapY = (y: number) => oy + sh - y * scale; // Y hướng lên

  // Khung tấm tôn (SHEET)
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(22, 163, 74); // emerald-600
  doc.setLineWidth(0.45);
  doc.rect(ox, oy, sw, sh, 'FD');

  // Dim khổ tấm tôn
  drawHorizontalDim(
    doc,
    ox,
    ox + sw,
    oy,
    oy,
    oy - 4.5,
    `${formatCleanNumber(sheet.sheetLength)} mm`,
    8,
  );
  drawVerticalDim(
    doc,
    oy,
    oy + sh,
    ox,
    ox,
    ox - 4.5,
    `${formatCleanNumber(sheet.sheetWidth)}`,
    8,
    'left',
  );

  // Vẽ từng phôi + lỗ + mã MARK trên tấm
  for (const pl of sheet.placements) {
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.28);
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
        doc.setFillColor(224, 242, 254);
        doc.lines(deltas, mapX(start.x), mapY(start.y), [1, 1], 'FD', true);
      }
    }

    // Lỗ
    doc.setDrawColor(71, 85, 105);
    doc.setLineWidth(0.15);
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
        doc.lines(deltas, mapX(start.x), mapY(start.y), [1, 1], 'S', true);
      }
    }

    // Nhãn mã phôi gọn ở giữa phôi
    const cx = mapX(pl.x + pl.placedWidth / 2);
    const cy = mapY(pl.y + pl.placedHeight / 2);
    const shortTag = pl.markText || (pl.sourceItemNo ? `M${pl.sourceItemNo}` : '');
    if (shortTag && pl.placedWidth * scale > 7 && pl.placedHeight * scale > 3.5) {
      doc.setFont(FONT_NAME, 'bold');
      doc.setFontSize(Math.min(7, Math.max(4.5, pl.placedHeight * scale * 0.45)));
      doc.setTextColor(180, 83, 9);
      doc.text(shortTag, cx, cy + 1.2, { align: 'center' });
    }
  }

  // Bảng tổng hợp phôi trên tấm này ở chân trang
  const sumY = drawBoxY + drawBoxH + 4;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.rect(mx, sumY, pageW - 2 * mx, 28, 'S');

  const counts = new Map<string, number>();
  for (const pl of sheet.placements) {
    const k = `${pl.sourceItemNo ? `Mục ${pl.sourceItemNo}` : 'Mục'} · ${pl.partLabel} (${formatCleanNumber(pl.placedWidth, 0)}×${formatCleanNumber(pl.placedHeight, 0)})`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }

  doc.setFont(FONT_NAME, 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text('Chi tiết phôi trên tấm:', mx + 3, sumY + 5);

  doc.setFont(FONT_NAME, 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(51, 65, 85);
  const summaryPairs = Array.from(counts.entries());
  const cols = 3;
  const colW = (pageW - 2 * mx - 6) / cols;
  summaryPairs.slice(0, 12).forEach(([label, qty], idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    doc.text(`• ${label}: ×${qty}`, mx + 3 + c * colW, sumY + 10.5 + r * 4.6);
  });

  // Tổng hợp nhóm độ dày toàn LSX ở dòng dưới cùng
  doc.setFont(FONT_NAME, 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  const grpLine = nesting.groupSummaries
    .map((g) => `t=${formatCleanNumber(g.thickness)}mm: ${g.sheetCount} tấm (${g.avgUtilizationPct}%)`)
    .join('  |  ');
  doc.text(`Tổng hợp LSX: ${grpLine}`, mx, pageH - 3.5);
  doc.text(`Trang ${pageIdx + 1} / ${totalPages}`, pageW - mx, pageH - 3.5, { align: 'right' });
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
