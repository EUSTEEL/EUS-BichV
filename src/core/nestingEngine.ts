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
};

export interface NestingInputItem {
  id: string;
  itemNo: string;
  flangeType: Phase1FlangeId;
  material: string;
  thickness: number;
  quantity: number;
  /** Tổng chiều dài L_CAD hiện tại của mục (dùng gợi ý số đoạn chia khi vượt khổ tôn) */
  totalLengthL?: number;
  computed: ComputedFlangeResult;
}

interface RawNestPart {
  uid: string;
  sourceItemId: string;
  sourceItemNo: string;
  flangeType: Phase1FlangeId;
  totalLengthL?: number;
  part: FlatPart2D;
  normW: number;
  normH: number;
  normContours: Polyline2D[];
  normHoles: Polyline2D[];
  normMarks: Polyline2D[];
  areaMm2: number;
}

function normalizePartToOrigin(part: FlatPart2D): {
  w: number;
  h: number;
  contours: Polyline2D[];
  holes: Polyline2D[];
  marks: Polyline2D[];
} {
  const bbox = computePolylinesBBox(part.contours);
  const dx = -bbox.minX;
  const dy = -bbox.minY;
  return {
    w: cleanCoord(bbox.maxX - bbox.minX),
    h: cleanCoord(bbox.maxY - bbox.minY),
    contours: part.contours.map((c) => translatePolyline(c, dx, dy)),
    holes: part.holes.map((h) => translatePolyline(h, dx, dy)),
    marks: (part.marks ?? []).map((m) => translatePolyline(m, dx, dy)),
  };
}

function placeNormalizedPart(
  raw: RawNestPart,
  x: number,
  y: number,
  rotationDeg: 0 | 90,
): NestedPartPlacement {
  let contours = raw.normContours;
  let holes = raw.normHoles;
  let marks = raw.normMarks;
  let placedWidth = raw.normW;
  let placedHeight = raw.normH;

  if (rotationDeg === 90) {
    // Xoay 90° CCW: (x, y) -> (-y, x), sau đó dịch về gốc minX=0, minY=0 rồi đặt tại (x, y)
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
  } else {
    contours = contours.map((p) => translatePolyline(p, x, y));
    holes = holes.map((p) => translatePolyline(p, x, y));
    marks = marks.map((p) => translatePolyline(p, x, y));
  }

  return {
    uid: raw.uid,
    sourceItemId: raw.sourceItemId,
    sourceItemNo: raw.sourceItemNo,
    flangeType: raw.flangeType,
    partLabel: raw.part.label,
    markText: raw.part.markText,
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
 * Tính bước dịch dọc `dyNest` tối ưu khi lồng 2 mảnh cung tròn Lego giống nhau song song theo trục Y
 * (đảm bảo 0 mm va chạm kể cả mộng hình thang loe & ngàm âm, tiết kiệm tới ~70% diện tích tôn).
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

  // Rải điểm dày dọc từng cạnh để lấy chính xác đường bao trên & dưới ở mỗi lát X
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

interface WorkingSheet {
  material: string;
  thickness: number;
  sheetLength: number;
  sheetWidth: number;
  shelves: WorkingShelf[];
  /** Các vùng chữ nhật dọc dành riêng cho phôi xoay 90° ở cuối tấm khi bật Smart Rotate */
  rightRotCursorX: number;
  rightRotCursorY: number;
  rightRotColW: number;
  placements: NestedPartPlacement[];
  usedAreaMm2: number;
}

/**
 * Thuật toán Trải tấm (Nesting) cho toàn bộ LSX:
 * 1) Tự động gom nhóm chặt chẽ theo `(Vật liệu, Độ dày t)` — không xếp lẫn phôi khác độ dày.
 * 2) Tự động nhân bản theo `Số lượng bộ` của từng mục.
 * 3) Phát hiện phôi vượt khổ tôn & tính sẵn số đoạn chia `k` khuyến nghị theo chiều L.
 * 4) Thanh thẳng Bích V/U: hỗ trợ khe chuẩn hoặc `Co-Edge` (khe `0 mm`), mặc định xếp `0°`, tùy chọn xoay thông minh `0°/90°`.
 * 5) Mảnh vành V tròn: xếp lồng cung song song (Arc Nesting) tối ưu vật liệu.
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
  const usableL = Math.max(10, sheetL - 2 * margin);
  const usableW = Math.max(10, sheetW - 2 * margin);

  // 1. Gom nhóm theo (Vật liệu, Độ dày t)
  const groups = new Map<
    string,
    { material: string; thickness: number; parts: RawNestPart[] }
  >();
  const oversizeMap = new Map<string, OversizePartAlert>();

  let partUidSeq = 1;
  for (const item of items) {
    const mat = item.material?.trim() || 'Tôn mạ kẽm';
    const thk = Number(item.thickness.toFixed(2));
    const key = `${mat}::${thk}`;
    if (!groups.has(key)) {
      groups.set(key, { material: mat, thickness: thk, parts: [] });
    }
    const group = groups.get(key)!;
    const itemQty = Math.max(1, Math.round(item.quantity));

    for (const part of item.computed.cncParts) {
      const norm = normalizePartToOrigin(part);
      const fits0 = norm.w <= usableL + 1e-4 && norm.h <= usableW + 1e-4;
      const fits90 = config.smartRotate && norm.h <= usableL + 1e-4 && norm.w <= usableW + 1e-4;

      if (!fits0 && !fits90) {
        if (!oversizeMap.has(item.id)) {
          const totalLen = item.totalLengthL ?? norm.w;
          oversizeMap.set(item.id, {
            itemId: item.id,
            itemNo: item.itemNo,
            flangeType: item.flangeType,
            partLabel: part.label,
            barLength: norm.w,
            usableSheetLength: usableL,
            recommendedSplits: Math.max(2, Math.ceil(totalLen / usableL)),
          });
        }
        continue; // Không xếp phôi vượt khổ tôn ra ngoài biên tấm
      }

      const repeat = itemQty * Math.max(1, part.quantity);
      const area = estimatePartAreaMm2(part, norm.w, norm.h);
      for (let q = 0; q < repeat; q++) {
        group.parts.push({
          uid: `np-${partUidSeq++}`,
          sourceItemId: item.id,
          sourceItemNo: item.itemNo,
          flangeType: item.flangeType,
          totalLengthL: item.totalLengthL,
          part,
          normW: norm.w,
          normH: norm.h,
          normContours: norm.contours,
          normHoles: norm.holes,
          normMarks: norm.marks,
          areaMm2: area,
        });
      }
    }
  }

  const allSheets: NestedSheet[] = [];
  const groupSummaries: NestingGroupSummary[] = [];
  let globalSheetNumber = 1;
  let totalPartsPlaced = 0;

  // 2. Xếp từng nhóm độ dày độc lập
  const sortedGroups = Array.from(groups.values()).sort(
    (a, b) => a.thickness - b.thickness || a.material.localeCompare(b.material),
  );

  for (const grp of sortedGroups) {
    if (grp.parts.length === 0) continue;

    const workingSheets: WorkingSheet[] = [];
    const newSheet = (): WorkingSheet => {
      const ws: WorkingSheet = {
        material: grp.material,
        thickness: grp.thickness,
        sheetLength: sheetL,
        sheetWidth: sheetW,
        shelves: [],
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
    const otherParts = grp.parts.filter(
      (p) => p.part.nestingKind !== 'rect-bar' && p.part.nestingKind !== 'circular-arc',
    );

    // --- A. Xếp các thanh Bích V / Bích U (Shelf First-Fit Decreasing Height, hỗ trợ Co-Edge & Smart Rotate) ---
    rectParts.sort((a, b) => b.normH - a.normH || b.normW - a.normW);

    for (const rp of rectParts) {
      let placed = false;

      // 1) Thử đặt 0° vào các dải (shelf) hiện có cùng chiều cao (ưu tiên Co-Edge khít hoàn hảo)
      for (const ws of workingSheets) {
        // Sắp xếp dải ưu tiên khớp chiều cao trước để Co-Edge thẳng hàng
        const candidateShelves = ws.shelves
          .filter((s) => s.isRectShelf && rp.normH <= s.height + 1e-4)
          .sort((a, b) => a.height - b.height);

        for (const shelf of candidateShelves) {
          const xStart = shelf.usedX > margin ? shelf.usedX + rectGap : margin;
          if (xStart + rp.normW <= ws.rightRotCursorX + 1e-4) {
            ws.placements.push(placeNormalizedPart(rp, xStart, shelf.y, 0));
            shelf.usedX = cleanCoord(xStart + rp.normW);
            ws.usedAreaMm2 += rp.areaMm2;
            placed = true;
            break;
          }
        }
        if (placed) break;

        // 2) Thử mở dải mới trên tấm hiện tại (0°)
        const lastShelf = ws.shelves[ws.shelves.length - 1];
        const nextY = lastShelf
          ? cleanCoord(lastShelf.y + lastShelf.height + (lastShelf.isRectShelf ? rectGap : gap))
          : margin;
        if (nextY + rp.normH <= sheetW - margin + 1e-4 && margin + rp.normW <= ws.rightRotCursorX + 1e-4) {
          const shelf: WorkingShelf = {
            y: nextY,
            height: rp.normH,
            usedX: cleanCoord(margin + rp.normW),
            isRectShelf: true,
          };
          ws.shelves.push(shelf);
          ws.placements.push(placeNormalizedPart(rp, margin, nextY, 0));
          ws.usedAreaMm2 += rp.areaMm2;
          placed = true;
          break;
        }

        // 3) Nếu bật Xoay thông minh (0° / 90°): tận dụng dải trống bên phải cuối tấm tôn!
        if (config.smartRotate && rp.normW <= usableW + 1e-4) {
          const maxShelfX = ws.shelves.reduce((mx, s) => Math.max(mx, s.usedX), margin);
          const rotW = rp.normH;
          const rotH = rp.normW;

          // Thử đặt tiếp vào cột xoay dọc hiện tại hoặc tạo cột xoay mới từ mép phải đi vào
          if (
            ws.rightRotColW > 0 &&
            rotW <= ws.rightRotColW + 1e-4 &&
            ws.rightRotCursorY + rotH <= sheetW - margin + 1e-4
          ) {
            const rx = cleanCoord(ws.rightRotCursorX);
            const ry = cleanCoord(ws.rightRotCursorY);
            ws.placements.push(placeNormalizedPart(rp, rx, ry, 90));
            ws.rightRotCursorY = cleanCoord(ry + rotH + rectGap);
            ws.usedAreaMm2 += rp.areaMm2;
            placed = true;
            break;
          } else {
            const newColX = cleanCoord(
              ws.rightRotColW > 0
                ? ws.rightRotCursorX - rectGap - rotW
                : sheetL - margin - rotW,
            );
            if (newColX >= maxShelfX + rectGap - 1e-4 && margin + rotH <= sheetW - margin + 1e-4) {
              ws.rightRotCursorX = newColX;
              ws.rightRotColW = rotW;
              ws.placements.push(placeNormalizedPart(rp, newColX, margin, 90));
              ws.rightRotCursorY = cleanCoord(margin + rotH + rectGap);
              ws.usedAreaMm2 += rp.areaMm2;
              placed = true;
              break;
            }
          }
        }
      }

      // 4) Không còn chỗ trên các tấm cũ -> mở tấm mới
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
        ws.placements.push(placeNormalizedPart(rp, margin, margin, rot));
        ws.usedAreaMm2 += rp.areaMm2;
      }
    }

    // --- B. Xếp lồng cung song song (Arc Nesting) cho các mảnh Vành V tròn chia mảnh ---
    if (arcParts.length > 0) {
      // Nhóm các mảnh cùng kích thước cung để xếp thành cột lồng nhau tối ưu nhất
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
          // Tìm vùng trống ngang có chiều cao đủ rộng trên tấm hiện có hoặc tạo tấm mới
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

          // Xếp nhiều cột cung lồng nhau cạnh nhau dọc theo chiều dài tấm tôn
          let bandMaxTopY = colStartY;
          let bandMaxRightX = colX;
          while (idx < bucket.length && colX + arcW <= targetSheet.rightRotCursorX + 1e-4) {
            let curY = colStartY;
            let countInCol = 0;
            while (idx < bucket.length && curY + arcH <= colStartY + maxColH + 1e-4) {
              const ap = bucket[idx++];
              targetSheet.placements.push(placeNormalizedPart(ap, colX, curY, 0));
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

    // --- C. Xếp các chi tiết còn lại (vành tròn nguyên 1 mảnh) bằng shelf bounding-box ---
    otherParts.sort((a, b) => b.normH - a.normH || b.normW - a.normW);
    for (const op of otherParts) {
      let placed = false;
      for (const ws of workingSheets) {
        for (const shelf of ws.shelves) {
          if (op.normH <= shelf.height + 1e-4) {
            const xStart = shelf.usedX > margin ? shelf.usedX + gap : margin;
            if (xStart + op.normW <= ws.rightRotCursorX + 1e-4) {
              ws.placements.push(placeNormalizedPart(op, xStart, shelf.y, 0));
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
        if (nextY + op.normH <= sheetW - margin + 1e-4 && margin + op.normW <= ws.rightRotCursorX + 1e-4) {
          ws.shelves.push({
            y: nextY,
            height: op.normH,
            usedX: cleanCoord(margin + op.normW),
            isRectShelf: false,
          });
          ws.placements.push(placeNormalizedPart(op, margin, nextY, 0));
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
        ws.placements.push(placeNormalizedPart(op, margin, margin, 0));
        ws.usedAreaMm2 += op.areaMm2;
      }
    }

    // Đóng gói danh sách tấm của nhóm độ dày hiện tại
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
        material: ws.material,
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
      material: grp.material,
      thickness: grp.thickness,
      sheetCount: workingSheets.length,
      partCount: groupPartsCount,
      avgUtilizationPct: Number(avgUtil.toFixed(1)),
    });
  }

  return {
    config: { ...config, sheetWidth: sheetW, sheetLength: sheetL, margin, gap },
    sheets: allSheets,
    groupSummaries,
    oversizeAlerts: Array.from(oversizeMap.values()),
    totalPartsPlaced,
  };
}
