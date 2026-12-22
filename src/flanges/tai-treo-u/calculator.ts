import { cleanCoord, createHolePolylineFromSpec } from '../../core/geometry2d';
import {
  DEFAULT_ACCESSORY_OVAL_HOLE,
  formatCleanNumber,
  formatHoleSpecShort,
  validateOvalSpec,
} from '../../core/holeDistribution';
import type {
  AccessoryPunchDrawing,
  ComputeContext,
  ComputedFlangeResult,
  Dimension2D,
  FlatPart2D,
  FlangeItemMeta,
  InfoBlockLine,
  Polyline2D,
  TaiTreoUParams,
  ValidationMessage,
  Vertex2D,
} from '../../core/types';

export const BULGE_90_CCW_U = 0.414213562373095; // tan(pi / 8)

export function createDefaultTaiTreoUParams(): TaiTreoUParams {
  return {
    L1: 45,
    L2: 40,
    L3: 45,
    W: 40,
    thickness: 2,
    kcDinh: null, // Mặc định L1 / 2 = 22.5 mm
    holesEnabled: true,
    holeSpec: { ...DEFAULT_ACCESSORY_OVAL_HOLE },
  };
}

/**
 * Tính hình học phôi phẳng Tai treo U chuẩn Lisp `TAITREOU`:
 * - Đúng 20 đỉnh khép kín CCW vào layer CUT
 * - 2 đường chấn tại y = L3 và y = L3 + L2, mỗi đường chấn có 2 vết Khấu Chấn (1.0 × 2.0 mm) ở 2 mép
 * - 2 góc đỉnh L1 bo tròn R5 (bulge = +0.414213562373095), 2 góc đáy đuôi hàn L3 vát 5×5 mm
 * - Lỗ Oval nằm ngang theo chiều rộng W (bulge = 1)
 * - Tuyệt đối không khắc số laser MARK (noLaserMark = true)
 */
export function computeTaiTreoU(
  params: TaiTreoUParams,
  ctx?: ComputeContext,
): ComputedFlangeResult {
  const L1 = Math.max(10, params.L1);
  const L2 = Math.max(2, params.L2);
  const L3 = Math.max(10, params.L3);
  const W = Math.max(12, params.W);
  const t = params.thickness;

  const yBend1 = L3;
  const yBend2 = cleanCoord(L3 + L2);
  const totalH = cleanCoord(L1 + L2 + L3);

  let R = ctx?.settings?.geometry.taiU.filletR ?? 5;
  if (R > W / 2.5) R = W / 4;
  if (R > L1 - 1.5) R = Math.max(0.5, L1 / 3);
  R = cleanCoord(R);

  let ch = ctx?.settings?.geometry.taiU.chamferC ?? 5;
  if (ch > W / 2.5) ch = W / 4;
  if (ch > L3 - 1.5) ch = Math.max(0.5, L3 / 3);
  ch = cleanCoord(ch);

  const kcDinh =
    params.kcDinh !== null && Number.isFinite(params.kcDinh) ? params.kcDinh : cleanCoord(L1 / 2);
  const holeCenterY = cleanCoord(totalH - kcDinh);
  const holesEnabled = params.holesEnabled !== false;

  const messages: ValidationMessage[] = [];
  if (t < 1.5 || t > 5) {
    messages.push({
      severity: 'warning',
      code: 'THICKNESS_RANGE',
      message: `Độ dày tôn t = ${t} mm nằm ngoài dải tiêu chuẩn xưởng (1.5 – 5 mm).`,
    });
  }

  const ovalW = Math.min(params.holeSpec.ovalWidth, params.holeSpec.ovalLength);
  const ovalL = Math.max(params.holeSpec.ovalWidth, params.holeSpec.ovalLength);
  const holeW = params.holeSpec.shape === 'oval' ? ovalL : params.holeSpec.diameter;
  const holeH = params.holeSpec.shape === 'oval' ? ovalW : params.holeSpec.diameter;

  if (holesEnabled) {
    const ovalWarn = validateOvalSpec(params.holeSpec, 'TAI_U', 'Lỗ tai treo U');
    if (ovalWarn) messages.push(ovalWarn);
    if (holeW >= W - 4) {
      messages.push({
        severity: 'error',
        code: 'HOLE_TOO_WIDE',
        message: `Chiều dài lỗ (${formatCleanNumber(holeW)} mm) quá sát bề rộng tai W = ${formatCleanNumber(W)} mm.`,
      });
    }
    if (kcDinh - holeH / 2 < 2 || holeCenterY - holeH / 2 < yBend2 + 1) {
      messages.push({
        severity: 'warning',
        code: 'HOLE_NEAR_EDGE_OR_BEND',
        message: `Tâm lỗ cách đỉnh ${formatCleanNumber(kcDinh)} mm khá sát mép đỉnh hoặc đường chấn cổ L2.`,
      });
    }
  }

  // Đúng 20 đỉnh khép kín CCW chuẩn Lisp TAITREOU (clamp Khấu Chấn chống giao nhau khi L2 nhỏ)
  const rawNotchHalfW = Math.max(0.1, (ctx?.settings?.geometry.bendNotchWidth ?? 1.0) / 2);
  const maxSafeNotchHalfW = Math.max(0.1, Math.min(L1 - R - 0.1, L3 - ch - 0.1, L2 / 2 - 0.1));
  const notchHalfW = cleanCoord(Math.min(rawNotchHalfW, maxSafeNotchHalfW));
  const notchDepth = Math.min(ctx?.settings?.geometry.bendNotchDepth ?? 2.0, W / 4);
  const vertices: Vertex2D[] = [
    { x: ch, y: 0 },
    { x: cleanCoord(W - ch), y: 0 },
    { x: W, y: ch },
    { x: W, y: cleanCoord(yBend1 - notchHalfW) },
    { x: cleanCoord(W - notchDepth), y: yBend1 },
    { x: W, y: cleanCoord(yBend1 + notchHalfW) },
    { x: W, y: cleanCoord(yBend2 - notchHalfW) },
    { x: cleanCoord(W - notchDepth), y: yBend2 },
    { x: W, y: cleanCoord(yBend2 + notchHalfW) },
    { x: W, y: cleanCoord(totalH - R), bulge: BULGE_90_CCW_U },
    { x: cleanCoord(W - R), y: totalH },
    { x: R, y: totalH, bulge: BULGE_90_CCW_U },
    { x: 0, y: cleanCoord(totalH - R) },
    { x: 0, y: cleanCoord(yBend2 + notchHalfW) },
    { x: cleanCoord(notchDepth), y: yBend2 },
    { x: 0, y: cleanCoord(yBend2 - notchHalfW) },
    { x: 0, y: cleanCoord(yBend1 + notchHalfW) },
    { x: cleanCoord(notchDepth), y: yBend1 },
    { x: 0, y: cleanCoord(yBend1 - notchHalfW) },
    { x: 0, y: ch },
  ];

  const contour: Polyline2D = {
    vertices,
    closed: true,
    kind: 'outer',
  };

  // Lỗ Oval nằm ngang theo chiều rộng W (rotationRad = 0)
  const holes: Polyline2D[] = holesEnabled
    ? [createHolePolylineFromSpec(cleanCoord(W / 2), holeCenterY, params.holeSpec, 0, 'hole-body')]
    : [];

  const dims: Dimension2D[] = [
    {
      kind: 'linear',
      p1: { x: 0, y: totalH },
      p2: { x: W, y: totalH },
      angle: 0,
      offset: 12,
    },
    {
      kind: 'linear',
      p1: { x: W, y: 0 },
      p2: { x: W, y: yBend1 },
      angle: 90,
      offset: 10,
    },
    {
      kind: 'linear',
      p1: { x: W, y: yBend1 },
      p2: { x: W, y: yBend2 },
      angle: 90,
      offset: 10,
    },
    {
      kind: 'linear',
      p1: { x: W, y: yBend2 },
      p2: { x: W, y: totalH },
      angle: 90,
      offset: 10,
    },
    {
      kind: 'linear',
      p1: { x: W, y: 0 },
      p2: { x: W, y: totalH },
      angle: 90,
      offset: 24,
    },
  ];

  const pdfLabel =
    ctx?.markTagOverride && ctx.markTagOverride.trim().length > 0
      ? ctx.markTagOverride.trim()
      : ctx?.itemNo && ctx.itemNo.trim().length > 0
        ? ctx.itemNo.trim()
        : String(ctx?.autoIndex ?? 1);

  const part: FlatPart2D = {
    id: 'tai-treo-u',
    label: `Tai treo U (${formatCleanNumber(W)}×${formatCleanNumber(totalH)})`,
    quantity: 1,
    width: W,
    height: totalH,
    contours: [contour],
    holes,
    marks: [],
    noLaserMark: true, // Tuyệt đối không khắc số laser MARK lên Tai treo
    pdfLabel,
    pdfLabelPos: { x: cleanCoord(W / 2), y: cleanCoord(L3 / 2) },
    nestingKind: 'accessory-rect',
    bendGuides: [
      { x1: 0, y1: yBend1, x2: W, y2: yBend1, label: 'Chấn 1' },
      { x1: 0, y1: yBend2, x2: W, y2: yBend2, label: 'Chấn 2' },
    ],
    dimensions: dims,
  };

  const punchDrawing: AccessoryPunchDrawing = {
    kind: 'accessory',
    accessoryType: 'tai-treo-u',
    width: W,
    totalLength: totalH,
    segments: [
      { label: 'L3', length: L3 },
      { label: 'L2', length: L2 },
      { label: 'L1', length: L1 },
    ],
    bendYs: [yBend1, yBend2],
    contour,
    holesEnabled,
    holes,
    holeCenterY,
    kcDinh,
    filletR: R,
    chamferC: ch,
  };

  const infoLines = (lsx: string, meta: FlangeItemMeta): InfoBlockLine[] => {
    const lines: InfoBlockLine[] = [];
    const effectiveLsx = (meta.lsx ?? lsx).trim();
    if (effectiveLsx.length > 0) {
      lines.push({ label: 'LSX:', value: effectiveLsx, bold: true, tier: 'hero' });
    }
    if (meta.itemNo.trim().length > 0) {
      lines.push({ label: 'Mục Số:', value: meta.itemNo.trim(), bold: true, tier: 'primary' });
    }
    lines.push(
      { label: 'Loại:', value: `Tai treo U dày ${formatCleanNumber(t)}mm`, bold: true, tier: 'primary' },
      { label: 'Số lượng:', value: `${meta.quantity}`, bold: true, tier: 'primary' },
      { label: 'Phôi phẳng:', value: `${formatCleanNumber(W)} × ${formatCleanNumber(totalH)} mm`, bold: true, tier: 'primary' },
      {
        label: 'Các đoạn:',
        value: `L1=${formatCleanNumber(L1)} · L2=${formatCleanNumber(L2)} · L3=${formatCleanNumber(L3)} mm`,
        tier: 'normal',
      },
      { label: 'Bo / Vát:', value: `Bo đỉnh R${formatCleanNumber(R)} · Vát đuôi ${formatCleanNumber(ch)}×${formatCleanNumber(ch)}`, tier: 'normal' },
      holesEnabled
        ? {
            label: 'Lỗ đột:',
            value: `${formatHoleSpecShort(params.holeSpec)} (cách đỉnh ${formatCleanNumber(kcDinh)} mm)`,
            tier: 'normal',
          }
        : { label: 'Lỗ đột:', value: 'Không đột lỗ', bold: true, tier: 'normal' },
    );
    return lines;
  };

  return {
    flangeType: 'tai-treo-u',
    summary: {
      title: `Tai treo U ${formatCleanNumber(W)}×${formatCleanNumber(L1)}/${formatCleanNumber(L2)}/${formatCleanNumber(L3)} dày ${formatCleanNumber(t)}mm`,
      primaryDims: `Rộng ${formatCleanNumber(W)} · L1=${formatCleanNumber(L1)} · Cổ L2=${formatCleanNumber(L2)} · L3=${formatCleanNumber(L3)} mm`,
      blankSizeText: `Phôi ${formatCleanNumber(W)} × ${formatCleanNumber(totalH)} mm (R${formatCleanNumber(R)} / C${formatCleanNumber(ch)})`,
      totalBoltHoles: holes.length,
      totalRivetHoles: 0,
      ductLipMm: 0,
      metrics: {
        L1,
        L2,
        L3,
        W,
        totalLength: totalH,
        kcDinh,
        filletR: R,
        chamferC: ch,
        vertexCount: vertices.length,
      },
    },
    messages,
    cncParts: [part],
    punchDrawing,
    infoLines,
  };
}
