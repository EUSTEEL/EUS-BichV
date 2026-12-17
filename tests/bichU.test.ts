import { describe, expect, it } from 'vitest';
import {
  exportNestingSheetToDxf,
  exportSingleItemToDxf,
} from '../src/core/dxfExporter';
import { computePolylinesBBox } from '../src/core/geometry2d';
import { DEFAULT_ROUND_HOLE } from '../src/core/holeDistribution';
import { computeNestingLayout, DEFAULT_NESTING_CONFIG } from '../src/core/nestingEngine';
import { exportPdfToBlob } from '../src/core/pdfExporter';
import { computeBichU, createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';

describe('Bích U vuông — Hở 4 góc ngoài & Kín 4 góc ngoài (tai gờ G ở 2 đầu ngắn Cạnh phủ)', () => {
  it('1. Bích U mặc định Hở 4 góc: giữ nguyên 100% thanh phủ bì gờ G suốt L_CAD & khấu cánh ôm B+t; thanh lọt lòng vuông trơn W_in × (A+B+G) có Khấu Chấn', () => {
    const params = createDefaultBichUParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.lipG = 10;
    params.thickness = 2;
    params.orientation = 'outward';
    params.closedCorners = false;

    const res = computeBichU(params);
    const m = res.summary.metrics;

    expect(m.geometryMode).toBe('outward-insert');
    expect(m.blankHeight).toBe(90); // 40 + 40 + 10
    expect(m.L_in).toBe(997); // L - 3
    expect(m.W_in).toBe(497); // W - 3
    expect(m.L_CAD).toBe(1077); // 997 + 80
    expect(m.W_CAD).toBe(577); // 497 + 80
    // Dồn 2*t sang thanh phủ bì: khấu mỗi đầu B + t = 42 -> cánh ôm còn 997 - 4 = 993
    expect(m.outerInsertNotchLength).toBe(42);
    expect(m.outerBarWingALength).toBe(993);
    // Thanh lọt lòng giữ nguyên tấm vuông trơn W_in = 497 (không cắt bậc nhỏ t!)
    expect(m.innerBarWingALength).toBe(497);
    expect(res.summary.ductLipMm).toBe(0);

    // Thanh phủ bì (cạnh L):
    // - Gờ G tại y=0 chạy THẲNG SUỐT 0..1077, có Khấu Chấn tại y=10 (2 bên = +6 đỉnh -> 8+6=14 đỉnh)
    // - Cánh ôm A (y=50..90) khấu vuông bỏ mỗi đầu đúng B+t=42 -> x ∈ [42, 1035]
    expect(res.cncParts[0].width).toBe(1077);
    const outerVerts = res.cncParts[0].contours[0].vertices;
    expect(outerVerts).toHaveLength(14);
    expect(outerVerts).toContainEqual({ x: 0, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1075, y: 10 }); // mũi V sâu 2 mm tại đường chấn gờ G
    expect(outerVerts).toContainEqual({ x: 2, y: 10 });
    expect(outerVerts).toContainEqual({ x: 1077, y: 50 }); // G + B = 50
    expect(outerVerts).toContainEqual({ x: 1035, y: 50 }); // 1077 - 42
    expect(outerVerts).toContainEqual({ x: 1035, y: 90 });
    expect(outerVerts).toContainEqual({ x: 42, y: 90 });
    expect(outerVerts).toContainEqual({ x: 42, y: 50 });
    expect(outerVerts).toContainEqual({ x: 0, y: 50 });

    // Thanh lọt lòng (cạnh W): tấm vuông trơn 497 × 90 + 4 mũi V tại 2 đường chấn (y=10 & y=50) -> 4 + 12 = 16 đỉnh
    const innerBar = res.cncParts[2];
    expect(innerBar.width).toBe(497);
    expect(innerBar.height).toBe(90);
    const innerVerts = innerBar.contours[0].vertices;
    expect(innerVerts).toHaveLength(16);
    expect(innerVerts).toContainEqual({ x: 0, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 90 });
    expect(innerVerts).toContainEqual({ x: 0, y: 90 });
    expect(innerVerts).toContainEqual({ x: 495, y: 10 });
    expect(innerVerts).toContainEqual({ x: 495, y: 50 });

    // Khi tắt Khấu Chấn -> thanh lọt lòng đúng 4 đỉnh chữ nhật hoàn hảo
    const noNotchRes = computeBichU({
      ...params,
      bendNotch: { enabled: false, width: 1, depth: 2 },
    });
    expect(noNotchRes.cncParts[2].contours[0].vertices).toHaveLength(4);

    // Kiểm tra khối thông tin PDF: bỏ dòng Góc U (mặc định hở 4 góc) và bỏ dòng Hệ ống thừa
    const lines = res.infoLines('10016', { itemNo: '34', quantity: 2 });
    expect(lines.some((l) => l.label === 'Góc U:')).toBe(false);
    expect(lines.some((l) => l.label === 'Hệ ống:')).toBe(false);
  });

  it('2. Bích U Kín 4 góc ngoài: Cạnh lọt lòng KHÔNG còn 2 đuôi G (chữ nhật phẳng K_in × (A+B+G)); Cạnh phủ có 2 tai gờ G × B ở 2 đầu ngắn + 2 đường chấn dọc dài B + giữ đúng tọa độ lỗ bulong & đinh tán Ø4', () => {
    const params = createDefaultBichUParams();
    params.L = 1000;
    params.W = 500;
    params.wingA = 40;
    params.wingB = 40;
    params.lipG = 12;
    params.thickness = 2;
    params.orientation = 'outward';
    params.closedCorners = true;
    params.rivet = { mode: 'rivet', diameter: 4, maxStep: 100 };

    const res = computeBichU(params);
    expect(res.summary.metrics.blankHeight).toBe(92); // 12 + 40 + 40

    // === A. CẠNH LỌT LÒNG: phôi chữ nhật phẳng chuẩn K_in = 497 × 92, KHÔNG còn 2 đuôi G thò ra ===
    const innerBar = res.cncParts[2];
    expect(innerBar.width).toBe(497);
    expect(innerBar.height).toBe(92);
    const innerVerts = innerBar.contours[0].vertices;
    // 4 đỉnh chữ nhật + 4 mũi Khấu Chấn V (2 bên × 2 đường chấn y=12 & y=52) = 16 đỉnh
    expect(innerVerts).toHaveLength(16);
    expect(innerVerts).toContainEqual({ x: 0, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 0 });
    expect(innerVerts).toContainEqual({ x: 497, y: 92 });
    expect(innerVerts).toContainEqual({ x: 0, y: 92 });
    expect(innerVerts).toContainEqual({ x: 495, y: 12 }); // Khấu Chấn tại mép Cánh lỗ B (y=G)
    expect(innerVerts).toContainEqual({ x: 2, y: 12 });
    expect(innerVerts).toContainEqual({ x: 495, y: 52 }); // Khấu Chấn tại y=G+B
    expect(innerVerts).toContainEqual({ x: 2, y: 52 });

    // Tắt Khấu Chấn -> thanh lọt lòng đúng 4 đỉnh chữ nhật hoàn hảo
    const noNotchClosed = computeBichU({
      ...params,
      bendNotch: { enabled: false, width: 1, depth: 2 },
    });
    expect(noNotchClosed.cncParts[2].width).toBe(497);
    expect(noNotchClosed.cncParts[2].contours[0].vertices).toHaveLength(4);

    // === B. CẠNH PHỦ: có 2 tai gờ G × B (12 × 40) tại 2 đầu ngắn vùng Cánh lỗ B (y ∈ [12, 52]) ===
    // Tổng chiều rộng phôi = L_CAD + 2*G = 1077 + 24 = 1101; thân Cánh lỗ B nằm tại x ∈ [12, 1089]
    const outerBar = res.cncParts[0];
    expect(outerBar.width).toBe(1101);
    expect(outerBar.height).toBe(92);

    // 12 đỉnh cơ bản + 2 vết Khấu Chấn V (mỗi vết 3 đỉnh tại mép ngang trên y=52, tim x=12 & x=1089) = 18 đỉnh
    const outerVerts = outerBar.contours[0].vertices;
    expect(outerVerts).toHaveLength(18);
    // Gờ dọc G nằm giữa [12, 1089], chừa góc cắt vuông G × G (12×12) ở 2 đầu (đầu dưới KHÔNG khấu)
    expect(outerVerts).toContainEqual({ x: 12, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1089, y: 0 });
    expect(outerVerts).toContainEqual({ x: 1089, y: 12 });
    // Tai gờ phải 12 × 40 (x ∈ [1089, 1101], y ∈ [12, 52])
    expect(outerVerts).toContainEqual({ x: 1101, y: 12 });
    expect(outerVerts).toContainEqual({ x: 1101, y: 52 });
    // Vết Khấu Chấn V 1.0×2.0 mm trên mép ngang trên y=52 tại tim đường chấn dọc phải x=1089
    expect(outerVerts).toContainEqual({ x: 1089.5, y: 52 });
    expect(outerVerts).toContainEqual({ x: 1089, y: 50 }); // sâu 2.0 mm dọc tim đường chấn gờ G
    expect(outerVerts).toContainEqual({ x: 1088.5, y: 52 });
    // Tránh vùng khấu cánh ôm A (n = B + t = 42 -> x ∈ [12+42=54, 1089-42=1047], y ∈ [52, 92])
    expect(outerVerts).toContainEqual({ x: 1047, y: 52 });
    expect(outerVerts).toContainEqual({ x: 1047, y: 92 });
    expect(outerVerts).toContainEqual({ x: 54, y: 92 });
    expect(outerVerts).toContainEqual({ x: 54, y: 52 });
    // Vết Khấu Chấn V 1.0×2.0 mm trên mép ngang trên y=52 tại tim đường chấn dọc trái x=12
    expect(outerVerts).toContainEqual({ x: 12.5, y: 52 });
    expect(outerVerts).toContainEqual({ x: 12, y: 50 }); // sâu 2.0 mm dọc tim đường chấn gờ G
    expect(outerVerts).toContainEqual({ x: 11.5, y: 52 });
    // Tai gờ trái 12 × 40 (x ∈ [0, 12], y ∈ [12, 52]) & góc cắt vuông G × G trái (đầu dưới KHÔNG khấu)
    expect(outerVerts).toContainEqual({ x: 0, y: 52 });
    expect(outerVerts).toContainEqual({ x: 0, y: 12 });
    expect(outerVerts).toContainEqual({ x: 12, y: 12 });

    // Khi tắt Khấu Chấn -> Cạnh phủ chỉ còn đúng 12 đỉnh cơ bản (không có dấu V tai G)
    expect(noNotchClosed.cncParts[0].contours[0].vertices).toHaveLength(12);

    // Bổ sung 2 đường chấn dọc dài B = 40 tại x = 12 và x = 1089 (y: 12 -> 52)
    const verticalGuides = (outerBar.bendGuides ?? []).filter(
      (g) => Math.abs(g.x1 - g.x2) < 1e-6 && Math.abs(Math.abs(g.y2 - g.y1) - 40) < 1e-6,
    );
    expect(verticalGuides).toHaveLength(2);
    expect(verticalGuides.map((g) => g.x1).sort((a, b) => a - b)).toEqual([12, 1089]);
    expect(verticalGuides.every((g) => Math.min(g.y1, g.y2) === 12 && Math.max(g.y1, g.y2) === 52)).toBe(
      true,
    );

    // Đường chấn ngang gờ G-B chỉ chạy trong thân Cánh lỗ B (12..1089) & Chấn B-A trong cánh ôm A (54..1047)
    const gGuide = (outerBar.bendGuides ?? []).find((g) => g.y1 === 12 && g.y2 === 12);
    expect(gGuide).toBeDefined();
    expect(gGuide!.x1).toBe(12);
    expect(gGuide!.x2).toBe(1089);

    // Tọa độ lỗ bulong & đinh tán Ø4 theo đúng Cánh lỗ B (cộng offset earL = 12, KHÔNG lệch theo G!)
    const openParams = { ...params, closedCorners: false };
    const openRes = computeBichU(openParams);
    const openOuterHoles = openRes.cncParts[0].holes.map((h) => {
      const bb = computePolylinesBBox([h]);
      return {
        kind: h.kind,
        cx: Number(((bb.minX + bb.maxX) / 2).toFixed(2)),
        cy: Number(((bb.minY + bb.maxY) / 2).toFixed(2)),
      };
    });
    const closedOuterHoles = outerBar.holes.map((h) => {
      const bb = computePolylinesBBox([h]);
      return {
        kind: h.kind,
        cx: Number(((bb.minX + bb.maxX) / 2).toFixed(2)),
        cy: Number(((bb.minY + bb.maxY) / 2).toFixed(2)),
      };
    });
    expect(closedOuterHoles).toHaveLength(openOuterHoles.length);
    for (let i = 0; i < openOuterHoles.length; i++) {
      expect(closedOuterHoles[i].kind).toBe(openOuterHoles[i].kind);
      // Dịch đúng +G (+12 mm) theo gốc Cánh lỗ B, giữ nguyên tọa độ Y
      expect(closedOuterHoles[i].cx).toBeCloseTo(openOuterHoles[i].cx + 12, 2);
      expect(closedOuterHoles[i].cy).toBeCloseTo(openOuterHoles[i].cy, 2);
    }

    // PDF hiện gọn "Góc U: Kín 4 góc"
    const lines = res.infoLines('10016', { itemNo: '34', quantity: 2 });
    expect(lines.some((l) => l.label === 'Góc U:' && l.value === 'Kín 4 góc')).toBe(true);
  });

  it('3. Bích U Kín 4 góc ngoài + Chia 3 đoạn module chiều L (L phủ bì): chỉ có tai G & Khấu Chấn V tai G ở 2 đầu mút ngoài cùng, KHÔNG có ở mối ghép giữa', () => {
    const params = createDefaultBichUParams();
    params.L = 3000;
    params.W = 600;
    params.wingA = 40;
    params.wingB = 40;
    params.lipG = 12;
    params.thickness = 2;
    params.orientation = 'outward';
    params.outerBarMode = 'long'; // Ép L là Cạnh phủ để test chia module trực tiếp trên Cạnh phủ
    params.closedCorners = true;
    params.moduleSplit = { count: 3, customLengths: [] };

    const res = computeBichU(params);
    const outerCopy1Segs = res.cncParts.filter((p) => p.id.startsWith('outer-1-seg-'));
    expect(outerCopy1Segs).toHaveLength(3);

    const [seg1, seg2, seg3] = outerCopy1Segs;
    const openSegs = computeBichU({ ...params, closedCorners: false }).cncParts.filter((p) =>
      p.id.startsWith('outer-1-seg-'),
    );

    // Đoạn 1 (đầu mút trái): thêm đúng 1 tai G bên trái (+12 mm), 1 đường chấn dọc & 1 Khấu Chấn V ở x=12, y=52->50
    expect(seg1.width).toBeCloseTo(openSegs[0].width + 12, 2);
    const vGuides1 = (seg1.bendGuides ?? []).filter(
      (g) => Math.abs(g.x1 - g.x2) < 1e-6 && Math.abs(Math.abs(g.y2 - g.y1) - 40) < 1e-6,
    );
    expect(vGuides1).toHaveLength(1);
    expect(vGuides1[0].x1).toBe(12);
    expect(seg1.contours[0].vertices).toContainEqual({ x: 12.5, y: 52 });
    expect(seg1.contours[0].vertices).toContainEqual({ x: 12, y: 50 });
    expect(seg1.contours[0].vertices).toContainEqual({ x: 11.5, y: 52 });
    // Đầu phải của đoạn 1 là mối ghép giữa -> biên đi thẳng đứng đến y=92 và có Khấu Chấn V ở y=12 & y=52
    expect(seg1.contours[0].vertices).toContainEqual({ x: seg1.width, y: 0 });
    expect(seg1.contours[0].vertices).toContainEqual({ x: seg1.width, y: 92 });

    // Đoạn 2 (đoạn giữa): KHÔNG có tai G ở cả 2 đầu, width bằng hệt bản Hở 4 góc, 0 đường chấn dọc
    expect(seg2.width).toBeCloseTo(openSegs[1].width, 2);
    const vGuides2 = (seg2.bendGuides ?? []).filter((g) => Math.abs(g.x1 - g.x2) < 1e-6);
    expect(vGuides2).toHaveLength(0);

    // Đoạn 3 (đầu mút phải): thêm đúng 1 tai G bên phải (+12 mm), 1 đường chấn dọc & 1 Khấu Chấn V ở x = openSegs[2].width
    expect(seg3.width).toBeCloseTo(openSegs[2].width + 12, 2);
    const vGuides3 = (seg3.bendGuides ?? []).filter(
      (g) => Math.abs(g.x1 - g.x2) < 1e-6 && Math.abs(Math.abs(g.y2 - g.y1) - 40) < 1e-6,
    );
    expect(vGuides3).toHaveLength(1);
    expect(vGuides3[0].x1).toBeCloseTo(openSegs[2].width, 2);
    expect(seg3.contours[0].vertices).toContainEqual({ x: Number((openSegs[2].width + 0.5).toFixed(4)), y: 52 });
    expect(seg3.contours[0].vertices).toContainEqual({ x: Number(openSegs[2].width.toFixed(4)), y: 50 });
    expect(seg3.contours[0].vertices).toContainEqual({ x: Number((openSegs[2].width - 0.5).toFixed(4)), y: 52 });
    // Đầu trái đoạn 3 là mối ghép giữa -> không có tai trái
    expect(seg3.contours[0].vertices).toContainEqual({ x: 0, y: 0 });
    expect(seg3.contours[0].vertices).toContainEqual({ x: 0, y: 92 });
  });

  it('4. Bích U Kín 4 góc ngoài đồng bộ DXF (Vàng ACI 2, CIRCLE lỗ tròn / LWPOLYLINE 4 đỉnh Oval), PDF Đột & Nesting', () => {
    const params = createDefaultBichUParams();
    params.L = 800;
    params.W = 400;
    params.wingA = 40;
    params.wingB = 40;
    params.lipG = 12;
    params.thickness = 2;
    params.orientation = 'outward';
    params.closedCorners = true;
    params.rivet = { mode: 'rivet', diameter: 4, maxStep: 100 };
    // Dùng lỗ góc Tròn Ø12 + lỗ thân Oval để kiểm chứng đồng thời cả CIRCLE & LWPOLYLINE 4 đỉnh
    params.holes = {
      ...params.holes,
      enabled: true,
      independentCornerHoles: true,
      cornerHole: { ...DEFAULT_ROUND_HOLE, diameter: 12 },
    };

    const res = computeBichU(params);

    // DXF đơn: chuẩn Vàng ACI 2, không có mã 62=4, có CIRCLE (lỗ tròn + đinh tán Ø4) và LWPOLYLINE (biên + oval)
    const dxfSingle = exportSingleItemToDxf(res, { includeDim: true });
    expect(dxfSingle).not.toMatch(/\n\s*62\n\s*4\n/);
    expect(dxfSingle).toContain('\nCIRCLE\n');
    expect(dxfSingle).toContain('\nLWPOLYLINE\n');

    // PDF Đột B&W xuất sạch không lỗi
    const pdfBlob = exportPdfToBlob(
      '50001',
      [{ lsx: '50001', meta: { lsx: '50001', itemNo: '1', quantity: 1 }, result: res }],
      { itemsPerPage: 2, roundSymmetricInteger: true },
    );
    expect(pdfBlob.size).toBeGreaterThan(2000);

    // Nesting + DXF tấm trải phôi: xếp đủ 4 thanh, kích thước thực thanh phủ = L_CAD + 2*G, thanh lọt lòng = W_in
    const nesting = computeNestingLayout(
      [
        {
          id: 'u-closed-1',
          lsx: '50001',
          itemNo: '1',
          flangeType: 'bich-u-vuong',
          thickness: 2,
          quantity: 1,
          computed: res,
        },
      ],
      DEFAULT_NESTING_CONFIG,
    );
    expect(nesting.sheets.length).toBeGreaterThan(0);
    expect(nesting.sheets[0].placements).toHaveLength(4);
    const nestedWidths = nesting.sheets[0].placements
      .map((p) => Math.max(p.placedWidth, p.placedHeight))
      .sort((a, b) => a - b);
    // W_in = 397 (×2), L_CAD + 2*G = (797 + 80) + 24 = 901 (×2)
    expect(nestedWidths).toEqual([397, 397, 901, 901]);

    const { dxfText: sheetDxf } = exportNestingSheetToDxf(nesting.sheets[0], false);
    expect(sheetDxf).not.toMatch(/\n\s*62\n\s*4\n/);
    expect(sheetDxf).toContain('\nCIRCLE\n');

    // Kiểm tra thêm Co-Edge DXF sạch ACI 2 + CIRCLE
    const nestingCoEdge = computeNestingLayout(
      [
        {
          id: 'u-closed-coedge',
          lsx: '50001',
          itemNo: '1',
          flangeType: 'bich-u-vuong',
          thickness: 2,
          quantity: 1,
          computed: res,
        },
      ],
      { ...DEFAULT_NESTING_CONFIG, coEdge: true },
    );
    const { dxfText: coEdgeDxf } = exportNestingSheetToDxf(nestingCoEdge.sheets[0], true);
    expect(coEdgeDxf).not.toMatch(/\n\s*62\n\s*4\n/);
    expect(coEdgeDxf).toContain('\nCIRCLE\n');

    // Kiểm tra khi đổi Cạnh ngắn phủ (W phủ, L lọt lòng): tai G × B chuyển sang Cạnh W phủ, Cạnh L lọt lòng là chữ nhật trơn L_in × (A+B+G)
    const shortOuterRes = computeBichU({
      ...params,
      outerBarMode: 'short',
      swapOuterBars: true,
    });
    // W_CAD = 397 + 80 = 477 -> Cạnh phủ W có 2 tai G = 477 + 24 = 501; Cạnh lọt lòng L = 797
    expect(shortOuterRes.cncParts[0].width).toBe(501);
    expect(shortOuterRes.cncParts[2].width).toBe(797);
    expect(shortOuterRes.cncParts[2].contours[0].vertices).toHaveLength(16);
  });
});
