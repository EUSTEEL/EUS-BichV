import type { Polyline2D, Vertex2D } from './types';

/**
 * Bảng nét vector 1 nét chuẩn dáng font AutoCAD `txt.shx` (lưới gốc 4 × 6 đơn vị, bước ký tự 6 đơn vị).
 * Mọi ký tự được vẽ bằng các đoạn đa tuyến hở (open LWPOLYLINE) để xuất vào layer `MARK`,
 * không dùng DXF TEXT và không bị rớt ruột khi khắc laser trên Bodor Thinker 3.0.
 */
type GlyphStrokes = Array<Array<[number, number]>>;

const GRID_H = 6;
const GLYPH_ADVANCE = 6; // Khoảng cách bước ngang giữa các ký tự (= 1.0 × chiều cao)

const TXT_SHX_GLYPHS: Record<string, { width: number; strokes: GlyphStrokes }> = {
  '0': {
    width: 3.5,
    strokes: [
      [
        [1, 0],
        [0, 1],
        [0, 5],
        [1, 6],
        [2.5, 6],
        [3.5, 5],
        [3.5, 1],
        [2.5, 0],
        [1, 0],
      ],
    ],
  },
  '1': {
    width: 3,
    strokes: [
      [
        [0.5, 5],
        [1.5, 6],
        [1.5, 0],
      ],
      [
        [0.5, 0],
        [2.5, 0],
      ],
    ],
  },
  '2': {
    width: 4,
    strokes: [
      [
        [0, 5],
        [1, 6],
        [3, 6],
        [4, 5],
        [4, 4],
        [3, 3],
        [1, 3],
        [0, 2],
        [0, 0],
        [4, 0],
      ],
    ],
  },
  '3': {
    width: 4,
    strokes: [
      [
        [0, 5],
        [1, 6],
        [3, 6],
        [4, 5],
        [4, 4],
        [3, 3],
        [2, 3],
      ],
      [
        [3, 3],
        [4, 2],
        [4, 1],
        [3, 0],
        [1, 0],
        [0, 1],
      ],
    ],
  },
  '4': {
    width: 4,
    strokes: [
      [
        [4, 2],
        [0, 2],
        [3, 6],
        [3, 0],
      ],
    ],
  },
  '5': {
    width: 4,
    strokes: [
      [
        [0, 1],
        [1, 0],
        [3, 0],
        [4, 1],
        [4, 3],
        [3, 4],
        [0, 4],
        [0, 6],
        [4, 6],
      ],
    ],
  },
  '6': {
    width: 4,
    strokes: [
      [
        [0, 3],
        [3, 3],
        [4, 2],
        [4, 1],
        [3, 0],
        [1, 0],
        [0, 1],
        [0, 4],
        [2, 6],
        [3, 6],
      ],
    ],
  },
  '7': {
    width: 4,
    strokes: [
      [
        [0, 6],
        [4, 6],
        [1, 0],
      ],
    ],
  },
  '8': {
    width: 4,
    strokes: [
      [
        [1, 3],
        [0, 4],
        [0, 5],
        [1, 6],
        [3, 6],
        [4, 5],
        [4, 4],
        [3, 3],
        [1, 3],
        [0, 2],
        [0, 1],
        [1, 0],
        [3, 0],
        [4, 1],
        [4, 2],
        [3, 3],
      ],
    ],
  },
  '9': {
    width: 4,
    strokes: [
      [
        [1, 0],
        [2, 0],
        [4, 2],
        [4, 5],
        [3, 6],
        [1, 6],
        [0, 5],
        [0, 4],
        [1, 3],
        [4, 3],
      ],
    ],
  },
  '-': {
    width: 3.5,
    strokes: [
      [
        [0.2, 3],
        [3.3, 3],
      ],
    ],
  },
  '.': {
    width: 1,
    strokes: [
      [
        [0.4, 0],
        [0.4, 0.5],
      ],
    ],
  },
  '/': {
    width: 3.5,
    strokes: [
      [
        [0, 0],
        [3.5, 6],
      ],
    ],
  },
  A: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [0, 2],
        [2, 6],
        [4, 2],
        [4, 0],
      ],
      [
        [0, 2],
        [4, 2],
      ],
    ],
  },
  B: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [3, 0],
        [4, 1],
        [4, 2],
        [3, 3],
        [1, 3],
      ],
      [
        [3, 3],
        [4, 4],
        [4, 5],
        [3, 6],
        [0, 6],
        [0, 0],
      ],
    ],
  },
  C: {
    width: 4,
    strokes: [
      [
        [4, 1],
        [3, 0],
        [1, 0],
        [0, 1],
        [0, 5],
        [1, 6],
        [3, 6],
        [4, 5],
      ],
    ],
  },
  D: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [3, 0],
        [4, 1],
        [4, 5],
        [3, 6],
        [0, 6],
        [0, 0],
      ],
    ],
  },
  E: {
    width: 4,
    strokes: [
      [
        [4, 0],
        [0, 0],
        [0, 6],
        [4, 6],
      ],
      [
        [0, 3],
        [3, 3],
      ],
    ],
  },
  F: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [0, 6],
        [4, 6],
      ],
      [
        [0, 3],
        [3, 3],
      ],
    ],
  },
  G: {
    width: 4,
    strokes: [
      [
        [3, 3],
        [4, 3],
        [4, 0],
        [1, 0],
        [0, 1],
        [0, 5],
        [1, 6],
        [4, 6],
      ],
    ],
  },
  H: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [0, 6],
      ],
      [
        [0, 3],
        [4, 3],
      ],
      [
        [4, 6],
        [4, 0],
      ],
    ],
  },
  I: {
    width: 2.5,
    strokes: [
      [
        [0.2, 6],
        [2.2, 6],
      ],
      [
        [1.2, 6],
        [1.2, 0],
      ],
      [
        [0.2, 0],
        [2.2, 0],
      ],
    ],
  },
  J: {
    width: 4,
    strokes: [
      [
        [0, 1],
        [1, 0],
        [3, 0],
        [4, 1],
        [4, 6],
      ],
    ],
  },
  K: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [0, 6],
      ],
      [
        [4, 6],
        [1, 3],
        [0, 3],
      ],
      [
        [1, 3],
        [4, 0],
      ],
    ],
  },
  L: {
    width: 4,
    strokes: [
      [
        [0, 6],
        [0, 0],
        [4, 0],
      ],
    ],
  },
  M: {
    width: 4.5,
    strokes: [
      [
        [0, 0],
        [0, 6],
        [2.25, 2.5],
        [4.5, 6],
        [4.5, 0],
      ],
    ],
  },
  N: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [0, 6],
        [4, 0],
        [4, 6],
      ],
    ],
  },
  O: {
    width: 4,
    strokes: [
      [
        [1, 0],
        [0, 1],
        [0, 5],
        [1, 6],
        [3, 6],
        [4, 5],
        [4, 1],
        [3, 0],
        [1, 0],
      ],
    ],
  },
  P: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [0, 6],
        [3, 6],
        [4, 5],
        [4, 4],
        [3, 3],
        [0, 3],
      ],
    ],
  },
  Q: {
    width: 4,
    strokes: [
      [
        [1, 0],
        [0, 1],
        [0, 5],
        [1, 6],
        [3, 6],
        [4, 5],
        [4, 1],
        [3, 0],
        [1, 0],
      ],
      [
        [2.5, 1.5],
        [4, 0],
      ],
    ],
  },
  R: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [0, 6],
        [3, 6],
        [4, 5],
        [4, 4],
        [3, 3],
        [0, 3],
      ],
      [
        [1.5, 3],
        [4, 0],
      ],
    ],
  },
  S: {
    width: 4,
    strokes: [
      [
        [0, 1],
        [1, 0],
        [3, 0],
        [4, 1],
        [0, 5],
        [1, 6],
        [3, 6],
        [4, 5],
      ],
    ],
  },
  T: {
    width: 4,
    strokes: [
      [
        [0, 6],
        [4, 6],
      ],
      [
        [2, 6],
        [2, 0],
      ],
    ],
  },
  U: {
    width: 4,
    strokes: [
      [
        [0, 6],
        [0, 1],
        [1, 0],
        [3, 0],
        [4, 1],
        [4, 6],
      ],
    ],
  },
  V: {
    width: 4,
    strokes: [
      [
        [0, 6],
        [2, 0],
        [4, 6],
      ],
    ],
  },
  W: {
    width: 4.5,
    strokes: [
      [
        [0, 6],
        [1.1, 0],
        [2.25, 3.5],
        [3.4, 0],
        [4.5, 6],
      ],
    ],
  },
  X: {
    width: 4,
    strokes: [
      [
        [0, 0],
        [4, 6],
      ],
      [
        [0, 6],
        [4, 0],
      ],
    ],
  },
  Y: {
    width: 4,
    strokes: [
      [
        [0, 6],
        [2, 3],
        [2, 0],
      ],
      [
        [4, 6],
        [2, 3],
      ],
    ],
  },
  Z: {
    width: 4,
    strokes: [
      [
        [0, 6],
        [4, 6],
        [0, 0],
        [4, 0],
      ],
    ],
  },
};

function sanitizeMarkText(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/Đ/g, 'D')
    .replace(/[^0-9A-Z\-./ ]+/g, '');
}

/** Chiều cao chữ MARK tự động tỷ lệ theo bề rộng cánh ôm A (5–10 mm) */
export function getAutoMarkHeight(wingWidthMm: number): number {
  if (wingWidthMm <= 30) return 6;
  if (wingWidthMm <= 42) return 8;
  return 10;
}

/** Tính tổng bề rộng (mm) của chuỗi khắc font txt.shx ở chiều cao `heightMm` */
export function measureTxtMarkWidth(rawText: string, heightMm: number): number {
  const text = sanitizeMarkText(rawText);
  if (text.length === 0) return 0;
  const scale = heightMm / GRID_H;
  let cursor = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') {
      cursor += GLYPH_ADVANCE * 0.65 * scale;
      continue;
    }
    const g = TXT_SHX_GLYPHS[ch];
    const w = (g ? g.width : 3.5) * scale;
    cursor += i < text.length - 1 ? w + 1.8 * scale : w;
  }
  return cursor;
}

/**
 * Dựng danh sách đa tuyến hở (open LWPOLYLINE) cho chuỗi khắc số 1 nét font `txt.shx`.
 * @param rawText Nội dung khắc (VD "33", "33-1")
 * @param originX Tọa độ X mép trái chữ (mm)
 * @param originY Tọa độ Y đường chân chữ (mm)
 * @param heightMm Chiều cao chữ (mm, 5–10 mm)
 * @param rotationRad Góc xoay chữ quanh tâm (originX, originY) nếu đặt trên cung tròn
 */
export function buildTxtMarkPolylines(
  rawText: string,
  originX: number,
  originY: number,
  heightMm: number,
  rotationRad = 0,
): Polyline2D[] {
  const text = sanitizeMarkText(rawText);
  if (text.length === 0) return [];
  const h = Math.max(4, Math.min(14, heightMm));
  const scale = h / GRID_H;
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);

  const strokesOut: Polyline2D[] = [];
  let cursorX = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ' ') {
      cursorX += GLYPH_ADVANCE * 0.65 * scale;
      continue;
    }
    const glyph = TXT_SHX_GLYPHS[ch];
    if (!glyph) {
      cursorX += 4 * scale;
      continue;
    }

    for (const stroke of glyph.strokes) {
      const vertices: Vertex2D[] = stroke.map(([gx, gy]) => {
        const lx = cursorX + gx * scale;
        const ly = gy * scale;
        const rx = originX + lx * cos - ly * sin;
        const ry = originY + lx * sin + ly * cos;
        return {
          x: Math.round(rx * 1e5) / 1e5,
          y: Math.round(ry * 1e5) / 1e5,
        };
      });
      if (vertices.length >= 2) {
        strokesOut.push({
          vertices,
          closed: false,
          kind: 'mark',
        });
      }
    }

    cursorX += (glyph.width + 1.8) * scale;
  }

  return strokesOut;
}

/**
 * Tìm vị trí khắc số an toàn trên cánh ôm ống `A`:
 * - Mặc định cách mép trái phần cánh ôm thực tế `25 mm` (`preferredOffset = 25`),
 * - Căn giữa theo chiều rộng cánh ôm `A`,
 * - Tự động dịch nhẹ dọc cánh ôm nếu khoảng cách tới mép bất kỳ lỗ đinh tán nào < `5 mm`.
 */
export function computeSafeMarkXOnWingA(params: {
  wingALeftX: number;
  wingARightX: number;
  markWidth: number;
  rivetXs: number[];
  rivetDiameter: number;
  preferredOffset?: number;
  minHoleGap?: number;
}): number | null {
  const {
    wingALeftX,
    wingARightX,
    markWidth,
    rivetXs,
    rivetDiameter,
    preferredOffset = 25,
    minHoleGap = 5,
  } = params;

  const span = wingARightX - wingALeftX;
  if (span < markWidth + 6) return null;

  const minX = wingALeftX + 4;
  const maxX = wingARightX - markWidth - 4;
  const startX = Math.max(minX, Math.min(maxX, wingALeftX + preferredOffset));

  const rivetHalf = rivetDiameter / 2;
  const isClear = (x: number): boolean => {
    const xEnd = x + markWidth;
    for (const rx of rivetXs) {
      const rLeft = rx - rivetHalf - minHoleGap;
      const rRight = rx + rivetHalf + minHoleGap;
      if (x < rRight && xEnd > rLeft) {
        return false;
      }
    }
    return true;
  };

  if (isClear(startX)) return startX;

  // Thử dịch sang phải từng bước 2 mm tìm khoảng trống gần nhất
  for (let cand = startX + 2; cand <= maxX; cand += 2) {
    if (isClear(cand)) return cand;
  }
  // Nếu phía phải hết chỗ, thử lùi sang trái tới sát biên an toàn
  for (let cand = startX - 2; cand >= minX; cand -= 2) {
    if (isClear(cand)) return cand;
  }

  return startX;
}
