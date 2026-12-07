import {
  cleanCoord,
  computePolylinesBBox,
  rotatePolylineCCW90,
  samplePolylinePoints,
  translatePolyline,
} from './geometry2d';
import type {
  ComputedFlangeResult,
  FlatPart2D,
  NestedPartPlacement,
  NestedSheet,
  NestingGroupSummary,
  NestingResult,
  NestingSheetConfig,
  OversizePartAlert,
  Phase1FlangeId,
  Polyline2D,
} from './types';

export interface SheetPreset {
  id: string;
  label: string;
  sheetWidth: number;
  sheetLength: number;
}

export const SHEET_SIZE_PRESETS: SheetPreset[] = [
  { id: '1250x3200', label: '1250 × 3200', sheetWidth: 1250, sheetLength: 3200 },
  { id: '830x3200', label: '830 × 3200', sheetWidth: 830, sheetLength: 3200 },
  { id: '1200x6000', label: '1200 × 6000', sheetWidth: 1200, sheetLength: 6000 },
];

export const DEFAULT_NESTING_CONFIG: NestingSheetConfig = {
  sheetWidth: 1250,
  sheetLength: 3200,
  margin: 3,
  gap: 3,
  coEdge: false,
  smartRotate: false,
  packDirection: 'left-to-right',
  /** Công tắc khắc laser MARK (DXF) mặc định TẮT — độc lập hoàn toàn với số mục hiển thị trên PDF */
  laserMarkEnabled: false,
};

export interface NestingInputItem {
  id: string;
  lsx?: string;
  itemNo: string;
  flangeType: Phase1FlangeId;
  thickness: number;
  quantity: number;
  /** Tổng chiều dài thanh L hiện tại của mục (dùng gợi ý số đoạn chia khi vượt khổ tôn) */
  totalLengthL?: number;
  computed: ComputedFlangeResult;
}

/**
 * Tạo bảng nhãn hiển thị phân biệt khi nhiều LSX khác nhau trùng số mục trên cùng 1 phiên Trải tấm:
 * - Không trùng số mục giữa các LSX: giữ nguyên số mục (VD '33', '1')
 * - Có 2 LSX khác nhau trùng số mục (VD LSX 10016 mục 1 & LSX 10018 mục 1): tự gắn 3 ký tự cuối LSX -> '016-1', '018-1'.
 */
export function resolveNestingTagMap(
  items: Array<{ id: string; lsx?: string; itemNo: string }>,
): Map<string, string> {
  const lsxByItemNo = new Map<string, Set<string>>();
  items.forEach((it, idx) => {
    const tag = it.itemNo.trim() || String(idx + 1);
    const cleanLsx = (it.lsx ?? '').trim();
    if (!lsxByItemNo.has(tag)) lsxByItemNo.set(tag, new Set());
    if (cleanLsx) lsxByItemNo.get(tag)!.add(cleanLsx);
  });

  const out = new Map<string, string>();
  items.forEach((it, idx) => {
    const tag = it.itemNo.trim() || String(idx + 1);
    const cleanLsx = (it.lsx ?? '').trim().replace(/[^a-zA-Z0-9]/g, '');
    const conflict = (lsxByItemNo.get(tag)?.size ?? 0) > 1;
    if (conflict && cleanLsx.length > 0) {
      const shortLsx = cleanLsx.slice(-3);
      out.set(it.id, `${shortLsx}-${tag}`);
    } else {
      out.set(it.id, tag);
    }
  });
  return out;
}

interface RawNestPart {
  uid: string;
  sourceItemId: string;
  sourceLsx: string;
  sourceItemNo: string;
  flangeType: Phase1FlangeId;
  totalLengthL?: number;
  part: FlatPart2D;
  normW: number;
  normH: number;
  normContours: Polyline2D[];
  normHoles: Polyline2D[];
  normMarks: Polyline2D[];
  normPdfLabelPos: { x: number; y: number };
  pdfLabel: string;
  areaMm2: number;
}

function normalizePartToOrigin(part: FlatPart2D, fallbackTag: string): {
  w: number;
  h: number;
  contours: Polyline2D[];
  holes: Polyline2D[];
  marks: Polyline2D[];
  pdfLabelPos: { x: number; y: number };
  pdfLabel: string;
} {
  const bbox = computePolylinesBBox(part.contours);
  const dx = -bbox.minX;
  const dy = -bbox.minY;
  const w = cleanCoord(bbox.maxX - bbox.minX);
  const h = cleanCoord(bbox.maxY - bbox.minY);
  const rawPos = part.pdfLabelPos ?? {
    x: (bbox.minX + bbox.maxX) / 2,
    y: (bbox.minY + bbox.maxY) / 2,
  };
  return {
    w,
    h,
    contours: part.contours.map((c) => translatePolyline(c, dx, dy)),
    holes: part.holes.map((hPoly) => translatePolyline(hPoly, dx, dy)),
    // Tai treo (noLaserMark = true) tuyệt đối không mang nét khắc MARK!
    marks: part.noLaserMark ? [] : (part.marks ?? []).map((m) => translatePolyline(m, dx, dy)),
    pdfLabelPos: { x: cleanCoord(rawPos.x + dx), y: cleanCoord(rawPos.y + dy) },
    pdfLabel: part.pdfLabel ?? part.markText ?? fallbackTag,
  };
}

function placeNormalizedPart(
  raw: RawNestPart,
  x: number,
  y: number,
  rotationDeg: 0 | 90,
  laserMarkEnabled: boolean,
): NestedPartPlacement {
  let contours = raw.normContours;
  let holes = raw.normHoles;
  let marks = laserMarkEnabled && !raw.part.noLaserMark ? raw.normMarks : [];
  let placedWidth = raw.normW;
  let placedHeight = raw.normH;
  let pdfLabelPos = {
    x: cleanCoord(raw.normPdfLabelPos.x + x),
    y: cleanCoord(raw.normPdfLabelPos.y + y),
  };

  if (rotationDeg === 90) {
    const rotC = contours.map(rotatePolylineCCW90);
    const rotH = holes.map(rotatePolylineCCW90);
    const rotM = marks.map(rotatePolylineCCW90);
    const bbox = computePolylinesBBox(rotC);
    const dx = x - bbox.minX;
    const dy = y - bbox.minY;
    contours = rotC.map((p) => translatePolyline(p, dx, dy));
    holes = rotH.map((p) => translatePolyline(p, dx, dy));
    marks = rotM.map((p) => translatePolyline(p, dx, dy));
    placedWidth = cleanCoord(bbox.maxX - bbox.minX);
    placedHeight = cleanCoord(bbox.maxY - bbox.minY);
    // Áp dụng đúng phép xoay CCW 90° (px, py) -> (-py, px) + (dx, dy) cho tọa độ nhãn PDF
    pdfLabelPos = {
      x: cleanCoord(-raw.normPdfLabelPos.y + dx),
      y: cleanCoord(raw.normPdfLabelPos.x + dy),
    };
  } else {
    contours = contours.map((p) => translatePolyline(p, x, y));
    holes = holes.map((p) => translatePolyline(p, x, y));
    marks = marks.map((p) => translatePolyline(p, x, y));
  }

  return {
    uid: raw.uid,
    sourceItemId: raw.sourceItemId,
    sourceLsx: raw.sourceLsx,
    sourceItemNo: raw.sourceItemNo,
    flangeType: raw.flangeType,
    partLabel: raw.part.label,
    markText: laserMarkEnabled && !raw.part.noLaserMark ? raw.part.markText : undefined,
    pdfLabel: raw.pdfLabel,
    pdfLabelPos,
    x: cleanCoord(x),
    y: cleanCoord(y),
    rotationDeg,
    placedWidth,
    placedHeight,
    contours,
    holes,
    marks,
    coEdgeEligible: raw.part.nestingKind === 'rect-bar',
  };
}

/**
 * Tính bước dịch dọc `dyNest` tối ưu khi lồng 2 mảnh cung tròn Lego giống nhau song song theo trục Y.
 */
export function computeArcStackPitchY(contour: Polyline2D, gap: number): number {
  const pts = samplePolylinePoints(contour, 24);
  if (pts.length < 3) return 50;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  const bins = 96;
  const span = Math.max(1e-3, maxX - minX);
  const topY = new Float64Array(bins).fill(-Infinity);
  const botY = new Float64Array(bins).fill(Infinity);

  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const steps = Math.max(1, Math.ceil(Math.abs(b.x - a.x) / (span / bins)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const bi = Math.max(0, Math.min(bins - 1, Math.floor(((x - minX) / span) * bins)));
      if (y > topY[bi]) topY[bi] = y;
      if (y < botY[bi]) botY[bi] = y;
    }
  }

  let maxVerticalThickness = 0;
  for (let i = 0; i < bins; i++) {
    if (topY[i] > -Infinity && botY[i] < Infinity) {
      const thick = topY[i] - botY[i];
      if (thick > maxVerticalThickness) maxVerticalThickness = thick;
    }
  }
  return cleanCoord(maxVerticalThickness + Math.max(0.5, gap) + 0.5);
}

function estimatePartAreaMm2(part: FlatPart2D, w: number, h: number): number {
  if (part.nestingKind === 'circular-arc' && part.arcMeta) {
    const { rIn, rOut, deltaRad } = part.arcMeta;
    return 0.5 * deltaRad * (rOut * rOut - rIn * rIn);
  }
  if (part.nestingKind === 'circular-full' && part.arcMeta) {
    const { rIn, rOut } = part.arcMeta;
    return Math.PI * (rOut * rOut - rIn * rIn);
  }
  return w * h;
}

interface WorkingShelf {
  y: number;
  height: number;
  usedX: number;
  isRectShelf: boolean;
}

interface WorkingColumn {
  x: number;
  width: number;
  usedY: number;
  isRectCol: boolean;
}

interface WorkingSheet {
  thickness: number;
  sheetLength: number;
  sheetWidth: number;
  shelves: WorkingShelf[];
  columns: WorkingColumn[];
  rightRotCursorX: number;
  rightRotCursorY: number;
  rightRotColW: number;
  placements: NestedPartPlacement[];
  usedAreaMm2: number;
}

/**
 * Thuật toán Trải tấm (Nesting) cho toàn bộ danh sách đa LSX:
 * 1) Gom nhóm chặt chẽ theo Độ dày tôn (`t`).
 * 2) Nhân bản theo `Số lượng` từng mục (gồm cả Tai treo V/U xếp lưới chung cùng độ dày t).
 * 3) Phát hiện phôi vượt khổ tôn & gợi ý số đoạn chia `k` theo chiều L.
 * 4) Thanh Bích V/U hỗ trợ Co-Edge (`0 mm`) & Xoay thông minh (`0°/90°`) + 2 hướng xếp (`left-to-right` | `bottom-to-top`); Vành tròn dùng Arc Nesting.
 * 5) Tách bạch hoàn toàn cờ khắc laser DXF `laserMarkEnabled` với nhãn số mục PDF `pdfLabel`.
 */
export function computeNestingLayout(
  items: NestingInputItem[],
  config: NestingSheetConfig = DEFAULT_NESTING_CONFIG,
): NestingResult {
  const sheetW = Math.max(100, config.sheetWidth);
  const sheetL = Math.max(100, config.sheetLength);
  const margin = Math.max(0, config.margin);
  const gap = Math.max(0, config.gap);
  const rectGap = config.coEdge ? 0 : gap;
  const packDir: NestingSheetConfig['packDirection'] =
    config.packDirection === 'bottom-to-top' ? 'bottom-to-top' : 'left-to-right';
  const laserMarkEnabled = Boolean(config.laserMarkEnabled);
  const usableL = Math.max(10, sheetL - 2 * margin);
  const usableW = Math.max(10, sheetW - 2 * margin);

  const tagMap = resolveNestingTagMap(items);

  const groups = new Map<string, { thickness: number; parts: RawNestPart[] }>();
  const oversizeMap = new Map<string, OversizePartAlert>();

  let partUidSeq = 1;
  items.forEach((item, itemIdx) => {
    const thk = Number(item.thickness.toFixed(2));
    const key = String(thk);
    if (!groups.has(key)) {
      groups.set(key, { thickness: thk, parts: [] });
    }
    const group = groups.get(key)!;
    const itemQty = Math.max(1, Math.round(item.quantity));
    const fallbackTag = tagMap.get(item.id) ?? (item.itemNo.trim() || String(itemIdx + 1));

    for (const part of item.computed.cncParts) {
      const norm = normalizePartToOrigin(part, fallbackTag);
      const isAccessory = part.nestingKind === 'accessory-rect';
      const fits0 = norm.w <= usableL + 1e-4 && norm.h <= usableW + 1e-4;
      const fits90 =
        (config.smartRotate || isAccessory) &&
        norm.h <= usableL + 1e-4 &&
        norm.w <= usableW + 1e-4;

      if (!fits0 && !fits90) {
        if (!oversizeMap.has(item.id)) {
          const totalLen = item.totalLengthL ?? norm.w;
          oversizeMap.set(item.id, {
            itemId: item.id,
            lsx: (item.lsx ?? '').trim(),
            itemNo: item.itemNo,
            flangeType: item.flangeType,
            partLabel: part.label,
            barLength: norm.w,
            usableSheetLength: usableL,
            recommendedSplits: Math.max(2, Math.ceil(totalLen / usableL)),
          });
        }
        continue;
      }

      const repeat = itemQty * Math.max(1, part.quantity);
      const area = estimatePartAreaMm2(part, norm.w, norm.h);
      for (let q = 0; q < repeat; q++) {
        group.parts.push({
          uid: `np-${partUidSeq++}`,
          sourceItemId: item.id,
          sourceLsx: (item.lsx ?? '').trim(),
          sourceItemNo: item.itemNo.trim(),
          flangeType: item.flangeType,
          totalLengthL: item.totalLengthL,
          part,
          normW: norm.w,
          normH: norm.h,
          normContours: norm.contours,
          normHoles: norm.holes,
          normMarks: norm.marks,
          normPdfLabelPos: norm.pdfLabelPos,
          pdfLabel: norm.pdfLabel,
          areaMm2: area,
        });
      }
    }
  });

  const allSheets: NestedSheet[] = [];
  const groupSummaries: NestingGroupSummary[] = [];
  let globalSheetNumber = 1;
  let totalPartsPlaced = 0;

  const sortedGroups = Array.from(groups.values()).sort((a, b) => a.thickness - b.thickness);

  for (const grp of sortedGroups) {
    if (grp.parts.length === 0) continue;

    const workingSheets: WorkingSheet[] = [];
    const newSheet = (): WorkingSheet => {
      const ws: WorkingSheet = {
        thickness: grp.thickness,
        sheetLength: sheetL,
        sheetWidth: sheetW,
        shelves: [],
        columns: [],
        rightRotCursorX: sheetL - margin,
        rightRotCursorY: margin,
        rightRotColW: 0,
        placements: [],
        usedAreaMm2: 0,
      };
      workingSheets.push(ws);
      return ws;
    };

    const rectParts = grp.parts.filter((p) => p.part.nestingKind === 'rect-bar');
    const arcParts = grp.parts.filter((p) => p.part.nestingKind === 'circular-arc');
    const accessoryParts = grp.parts.filter((p) => p.part.nestingKind === 'accessory-rect');
    const otherParts = grp.parts.filter(
      (p) =>
        p.part.nestingKind !== 'rect-bar' &&
        p.part.nestingKind !== 'circular-arc' &&
        p.part.nestingKind !== 'accessory-rect',
    );

    if (packDir === 'bottom-to-top') {
      const getCandidates = (
        rp: RawNestPart,
        preferRot: 0 | 90 | 'auto',
      ): Array<{ rot: 0 | 90; w: number; h: number }> => {
        const isAcc = rp.part.nestingKind === 'accessory-rect';
        const allow90 = Boolean(config.smartRotate || isAcc);
        const fits0 = rp.normW <= usableL + 1e-4 && rp.normH <= usableW + 1e-4;
        const fits90 = allow90 && rp.normH <= usableL + 1e-4 && rp.normW <= usableW + 1e-4;
        const list: Array<{ rot: 0 | 90; w: number; h: number }> = [];
        if (preferRot === 90) {
          if (fits90) list.push({ rot: 90, w: rp.normH, h: rp.normW });
          if (fits0) list.push({ rot: 0, w: rp.normW, h: rp.normH });
        } else {
          if (fits0) list.push({ rot: 0, w: rp.normW, h: rp.normH });
          if (fits90) list.push({ rot: 90, w: rp.normH, h: rp.normW });
        }
        return list;
      };

      const placeInColumns = (
        rp: RawNestPart,
        isRectCol: boolean,
        colGap: number,
        preferRot: 0 | 90 | 'auto',
      ): void => {
        const cands = getCandidates(rp, preferRot);
        if (cands.length === 0) return;

        for (const ws of workingSheets) {
          // 1. Thử ghép vào cột hiện có theo chiều Dưới -> Lên
          const matches: Array<{ col: WorkingColumn; cand: { rot: 0 | 90; w: number; h: number }; yStart: number }> = [];
          for (const col of ws.columns) {
            if (isRectCol && !col.isRectCol) continue;
            const gY = col.isRectCol && isRectCol ? rectGap : colGap;
            const yStart = col.usedY > margin ? cleanCoord(col.usedY + gY) : margin;
            for (const cand of cands) {
              if (cand.w <= col.width + 1e-4 && yStart + cand.h <= sheetW - margin + 1e-4) {
                matches.push({ col, cand, yStart });
              }
            }
          }
          if (matches.length > 0) {
            matches.sort((a, b) => a.col.width - a.cand.w - (b.col.width - b.cand.w) || a.yStart - b.yStart);
            const best = matches[0];
            ws.placements.push(placeNormalizedPart(rp, best.col.x, best.yStart, best.cand.rot, laserMarkEnabled));
            best.col.usedY = cleanCoord(best.yStart + best.cand.h);
            ws.usedAreaMm2 += rp.areaMm2;
            return;
          }

          // 2. Mở cột mới bên phải (giữ phôi thừa nguyên tấm bên phải ngoài cùng)
          const lastCol = ws.columns[ws.columns.length - 1];
          const gX = lastCol ? (lastCol.isRectCol && isRectCol ? rectGap : colGap) : 0;
          const nextX = lastCol ? cleanCoord(lastCol.x + lastCol.width + gX) : margin;
          for (const cand of cands) {
            if (nextX + cand.w <= sheetL - margin + 1e-4 && margin + cand.h <= sheetW - margin + 1e-4) {
              ws.columns.push({
                x: nextX,
                width: cand.w,
                usedY: cleanCoord(margin + cand.h),
                isRectCol,
              });
              ws.placements.push(placeNormalizedPart(rp, nextX, margin, cand.rot, laserMarkEnabled));
              ws.usedAreaMm2 += rp.areaMm2;
              return;
            }
          }
        }

        // 3. Mở tấm tôn mới
        const ws = newSheet();
        const first = cands[0];
        ws.columns.push({
          x: margin,
          width: first.w,
          usedY: cleanCoord(margin + first.h),
          isRectCol,
        });
        ws.placements.push(placeNormalizedPart(rp, margin, margin, first.rot, laserMarkEnabled));
        ws.usedAreaMm2 += rp.areaMm2;
      };

      // A. Thanh Bích V / V8 / Bích U
      rectParts.sort((a, b) => b.normW - a.normW || b.normH - a.normH);
      for (const rp of rectParts) {
        placeInColumns(rp, true, rectGap, 'auto');
      }

      // B. Vành V tròn chia mảnh (Arc Nesting xếp dọc từ dưới lên theo từng cột)
      if (arcParts.length > 0) {
        const arcBuckets = new Map<string, RawNestPart[]>();
        for (const ap of arcParts) {
          const bKey = `${ap.normW.toFixed(1)}x${ap.normH.toFixed(1)}`;
          const list = arcBuckets.get(bKey) ?? [];
          list.push(ap);
          arcBuckets.set(bKey, list);
        }

        for (const bucket of arcBuckets.values()) {
          const sample = bucket[0];
          const dyPitch = computeArcStackPitchY(sample.normContours[0], gap);
          const arcW = sample.normW;
          const arcH = sample.normH;
          let idx = 0;

          while (idx < bucket.length) {
            let targetSheet: WorkingSheet | null = null;
            let colX = margin;
            for (const ws of workingSheets) {
              const lastCol = ws.columns[ws.columns.length - 1];
              const nextX = lastCol ? cleanCoord(lastCol.x + lastCol.width + gap) : margin;
              if (nextX + arcW <= sheetL - margin + 1e-4) {
                targetSheet = ws;
                colX = nextX;
                break;
              }
            }
            if (!targetSheet) {
              targetSheet = newSheet();
              colX = margin;
            }

            let curY = margin;
            let topY = margin;
            let countInCol = 0;
            while (idx < bucket.length && curY + arcH <= sheetW - margin + 1e-4) {
              const ap = bucket[idx++];
              targetSheet.placements.push(placeNormalizedPart(ap, colX, curY, 0, laserMarkEnabled));
              targetSheet.usedAreaMm2 += ap.areaMm2;
              topY = Math.max(topY, cleanCoord(curY + arcH));
              curY = cleanCoord(curY + dyPitch);
              countInCol++;
            }
            if (countInCol > 0) {
              targetSheet.columns.push({
                x: colX,
                width: arcW,
                usedY: topY,
                isRectCol: false,
              });
            } else {
              break;
            }
          }
        }
      }

      // C. Tai treo V / Tai treo U
      accessoryParts.sort((a, b) => b.normW - a.normW || b.normH - a.normH);
      for (const acc of accessoryParts) {
        const preferRot: 0 | 90 = acc.normH > acc.normW ? 90 : 0;
        placeInColumns(acc, false, gap, preferRot);
      }

      // D. Vành tròn nguyên 1 mảnh / phần còn lại
      otherParts.sort((a, b) => b.normW - a.normW || b.normH - a.normH);
      for (const op of otherParts) {
        placeInColumns(op, false, gap, 0);
      }
    } else {
      // --- A. Xếp thanh Bích V / V8 / Bích U (Trái -> Phải, dồn hàng từ dưới lên) ---
      rectParts.sort((a, b) => b.normH - a.normH || b.normW - a.normW);

      for (const rp of rectParts) {
        let placed = false;

        for (const ws of workingSheets) {
          const candidateShelves = ws.shelves
            .filter((s) => s.isRectShelf && rp.normH <= s.height + 1e-4)
            .sort((a, b) => a.height - b.height);

          for (const shelf of candidateShelves) {
            const xStart = shelf.usedX > margin ? shelf.usedX + rectGap : margin;
            if (xStart + rp.normW <= ws.rightRotCursorX + 1e-4) {
              ws.placements.push(placeNormalizedPart(rp, xStart, shelf.y, 0, laserMarkEnabled));
              shelf.usedX = cleanCoord(xStart + rp.normW);
              ws.usedAreaMm2 += rp.areaMm2;
              placed = true;
              break;
            }
          }
          if (placed) break;

          const lastShelf = ws.shelves[ws.shelves.length - 1];
          const nextY = lastShelf
            ? cleanCoord(lastShelf.y + lastShelf.height + (lastShelf.isRectShelf ? rectGap : gap))
            : margin;
          if (
            nextY + rp.normH <= sheetW - margin + 1e-4 &&
            margin + rp.normW <= ws.rightRotCursorX + 1e-4
          ) {
            ws.shelves.push({
              y: nextY,
              height: rp.normH,
              usedX: cleanCoord(margin + rp.normW),
              isRectShelf: true,
            });
            ws.placements.push(placeNormalizedPart(rp, margin, nextY, 0, laserMarkEnabled));
            ws.usedAreaMm2 += rp.areaMm2;
            placed = true;
            break;
          }

          if (config.smartRotate && rp.normW <= usableW + 1e-4) {
            const maxShelfX = ws.shelves.reduce((mx, s) => Math.max(mx, s.usedX), margin);
            const rotW = rp.normH;
            const rotH = rp.normW;

            if (
              ws.rightRotColW > 0 &&
              rotW <= ws.rightRotColW + 1e-4 &&
              ws.rightRotCursorY + rotH <= sheetW - margin + 1e-4
            ) {
              const rx = cleanCoord(ws.rightRotCursorX);
              const ry = cleanCoord(ws.rightRotCursorY);
              ws.placements.push(placeNormalizedPart(rp, rx, ry, 90, laserMarkEnabled));
              ws.rightRotCursorY = cleanCoord(ry + rotH + rectGap);
              ws.usedAreaMm2 += rp.areaMm2;
              placed = true;
              break;
            } else {
              const newColX = cleanCoord(
                ws.rightRotColW > 0 ? ws.rightRotCursorX - rectGap - rotW : sheetL - margin - rotW,
              );
              if (newColX >= maxShelfX + rectGap - 1e-4 && margin + rotH <= sheetW - margin + 1e-4) {
                ws.rightRotCursorX = newColX;
                ws.rightRotColW = rotW;
                ws.placements.push(placeNormalizedPart(rp, newColX, margin, 90, laserMarkEnabled));
                ws.rightRotCursorY = cleanCoord(margin + rotH + rectGap);
                ws.usedAreaMm2 += rp.areaMm2;
                placed = true;
                break;
              }
            }
          }
        }

        if (!placed) {
          const ws = newSheet();
          const fits0 = rp.normW <= usableL + 1e-4 && rp.normH <= usableW + 1e-4;
          const rot: 0 | 90 = fits0 ? 0 : 90;
          const pW = rot === 0 ? rp.normW : rp.normH;
          const pH = rot === 0 ? rp.normH : rp.normW;
          ws.shelves.push({
            y: margin,
            height: pH,
            usedX: cleanCoord(margin + pW),
            isRectShelf: true,
          });
          ws.placements.push(placeNormalizedPart(rp, margin, margin, rot, laserMarkEnabled));
          ws.usedAreaMm2 += rp.areaMm2;
        }
      }

      // --- B. Xếp lồng cung song song (Arc Nesting) cho Vành V tròn chia mảnh ---
      if (arcParts.length > 0) {
        const arcBuckets = new Map<string, RawNestPart[]>();
        for (const ap of arcParts) {
          const bKey = `${ap.normW.toFixed(1)}x${ap.normH.toFixed(1)}`;
          const list = arcBuckets.get(bKey) ?? [];
          list.push(ap);
          arcBuckets.set(bKey, list);
        }

        for (const bucket of arcBuckets.values()) {
          const sample = bucket[0];
          const dyPitch = computeArcStackPitchY(sample.normContours[0], gap);
          const arcW = sample.normW;
          const arcH = sample.normH;

          let idx = 0;
          while (idx < bucket.length) {
            let targetSheet: WorkingSheet | null = null;
            let colX = margin;
            let colStartY = margin;
            let maxColH = usableW;

            for (const ws of workingSheets) {
              const lastShelf = ws.shelves[ws.shelves.length - 1];
              const freeY = lastShelf ? cleanCoord(lastShelf.y + lastShelf.height + gap) : margin;
              const remainH = sheetW - margin - freeY;
              if (remainH >= arcH - 1e-4 && margin + arcW <= ws.rightRotCursorX + 1e-4) {
                targetSheet = ws;
                colX = margin;
                colStartY = freeY;
                maxColH = remainH;
                break;
              }
            }

            if (!targetSheet) {
              targetSheet = newSheet();
              colX = margin;
              colStartY = margin;
              maxColH = usableW;
            }

            let bandMaxTopY = colStartY;
            let bandMaxRightX = colX;
            while (idx < bucket.length && colX + arcW <= targetSheet.rightRotCursorX + 1e-4) {
              let curY = colStartY;
              let countInCol = 0;
              while (idx < bucket.length && curY + arcH <= colStartY + maxColH + 1e-4) {
                const ap = bucket[idx++];
                targetSheet.placements.push(
                  placeNormalizedPart(ap, colX, curY, 0, laserMarkEnabled),
                );
                targetSheet.usedAreaMm2 += ap.areaMm2;
                bandMaxTopY = Math.max(bandMaxTopY, curY + arcH);
                curY = cleanCoord(curY + dyPitch);
                countInCol++;
              }
              if (countInCol === 0) break;
              bandMaxRightX = Math.max(bandMaxRightX, colX + arcW);
              colX = cleanCoord(colX + arcW + gap);
            }

            targetSheet.shelves.push({
              y: colStartY,
              height: cleanCoord(bandMaxTopY - colStartY),
              usedX: bandMaxRightX,
              isRectShelf: false,
            });
          }
        }
      }

      // --- C. Xếp lưới gọn cho Tai treo V / Tai treo U (chung độ dày t, xoay nằm ngang 90° cho gọn dải) ---
      if (accessoryParts.length > 0) {
        accessoryParts.sort((a, b) => b.normW - a.normW || b.normH - a.normH);
        for (const acc of accessoryParts) {
          const preferRot: 0 | 90 = acc.normH > acc.normW ? 90 : 0;
          const pW = preferRot === 90 ? acc.normH : acc.normW;
          const pH = preferRot === 90 ? acc.normW : acc.normH;
          let placed = false;

          for (const ws of workingSheets) {
            const candShelves = ws.shelves
              .filter((s) => pH <= s.height + 1e-4)
              .sort((a, b) => a.height - b.height);
            for (const shelf of candShelves) {
              const xStart = shelf.usedX > margin ? shelf.usedX + gap : margin;
              if (xStart + pW <= ws.rightRotCursorX + 1e-4) {
                ws.placements.push(
                  placeNormalizedPart(acc, xStart, shelf.y, preferRot, laserMarkEnabled),
                );
                shelf.usedX = cleanCoord(xStart + pW);
                ws.usedAreaMm2 += acc.areaMm2;
                placed = true;
                break;
              }
            }
            if (placed) break;

            const lastShelf = ws.shelves[ws.shelves.length - 1];
            const nextY = lastShelf ? cleanCoord(lastShelf.y + lastShelf.height + gap) : margin;
            if (nextY + pH <= sheetW - margin + 1e-4 && margin + pW <= ws.rightRotCursorX + 1e-4) {
              ws.shelves.push({
                y: nextY,
                height: pH,
                usedX: cleanCoord(margin + pW),
                isRectShelf: false,
              });
              ws.placements.push(
                placeNormalizedPart(acc, margin, nextY, preferRot, laserMarkEnabled),
              );
              ws.usedAreaMm2 += acc.areaMm2;
              placed = true;
              break;
            }
          }

          if (!placed) {
            const ws = newSheet();
            ws.shelves.push({
              y: margin,
              height: pH,
              usedX: cleanCoord(margin + pW),
              isRectShelf: false,
            });
            ws.placements.push(
              placeNormalizedPart(acc, margin, margin, preferRot, laserMarkEnabled),
            );
            ws.usedAreaMm2 += acc.areaMm2;
          }
        }
      }

      // --- D. Xếp các chi tiết còn lại (vành tròn nguyên 1 mảnh) ---
      otherParts.sort((a, b) => b.normH - a.normH || b.normW - a.normW);
      for (const op of otherParts) {
        let placed = false;
        for (const ws of workingSheets) {
          for (const shelf of ws.shelves) {
            if (op.normH <= shelf.height + 1e-4) {
              const xStart = shelf.usedX > margin ? shelf.usedX + gap : margin;
              if (xStart + op.normW <= ws.rightRotCursorX + 1e-4) {
                ws.placements.push(placeNormalizedPart(op, xStart, shelf.y, 0, laserMarkEnabled));
                shelf.usedX = cleanCoord(xStart + op.normW);
                ws.usedAreaMm2 += op.areaMm2;
                placed = true;
                break;
              }
            }
          }
          if (placed) break;

          const lastShelf = ws.shelves[ws.shelves.length - 1];
          const nextY = lastShelf ? cleanCoord(lastShelf.y + lastShelf.height + gap) : margin;
          if (
            nextY + op.normH <= sheetW - margin + 1e-4 &&
            margin + op.normW <= ws.rightRotCursorX + 1e-4
          ) {
            ws.shelves.push({
              y: nextY,
              height: op.normH,
              usedX: cleanCoord(margin + op.normW),
              isRectShelf: false,
            });
            ws.placements.push(placeNormalizedPart(op, margin, nextY, 0, laserMarkEnabled));
            ws.usedAreaMm2 += op.areaMm2;
            placed = true;
            break;
          }
        }

        if (!placed) {
          const ws = newSheet();
          ws.shelves.push({
            y: margin,
            height: op.normH,
            usedX: cleanCoord(margin + op.normW),
            isRectShelf: false,
          });
          ws.placements.push(placeNormalizedPart(op, margin, margin, 0, laserMarkEnabled));
          ws.usedAreaMm2 += op.areaMm2;
        }
      }
    }

    const totalSheetArea = sheetL * sheetW;
    let groupUsedArea = 0;
    let groupPartsCount = 0;

    workingSheets.forEach((ws, idxInGroup) => {
      const util = Math.min(100, (ws.usedAreaMm2 / Math.max(1, totalSheetArea)) * 100);
      groupUsedArea += ws.usedAreaMm2;
      groupPartsCount += ws.placements.length;
      totalPartsPlaced += ws.placements.length;

      allSheets.push({
        sheetIndex: globalSheetNumber++,
        groupIndex: idxInGroup + 1,
        thickness: ws.thickness,
        sheetLength: ws.sheetLength,
        sheetWidth: ws.sheetWidth,
        placements: ws.placements,
        utilizationPct: Number(util.toFixed(1)),
        usedAreaMm2: Math.round(ws.usedAreaMm2),
        totalAreaMm2: Math.round(totalSheetArea),
      });
    });

    const avgUtil =
      workingSheets.length > 0
        ? Math.min(100, (groupUsedArea / (workingSheets.length * totalSheetArea)) * 100)
        : 0;

    groupSummaries.push({
      thickness: grp.thickness,
      sheetCount: workingSheets.length,
      partCount: groupPartsCount,
      avgUtilizationPct: Number(avgUtil.toFixed(1)),
    });
  }

  return {
    config: {
      ...config,
      sheetWidth: sheetW,
      sheetLength: sheetL,
      margin,
      gap,
      packDirection: packDir,
      laserMarkEnabled,
    },
    sheets: allSheets,
    groupSummaries,
    oversizeAlerts: Array.from(oversizeMap.values()),
    totalPartsPlaced,
  };
}
