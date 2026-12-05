import type { ComponentType } from 'react';

/** Danh sách định danh phân hệ Đợt 1 + slot mở rộng Đợt 2 */
export type Phase1FlangeId = 'bich-v-vuong' | 'bich-u-vuong' | 'vanh-v-tron';
export type Phase2FlangeId = 'bich-v-tyren-ong' | 'bich-v-tyren-cut';
export type FlangeTypeId = Phase1FlangeId | Phase2FlangeId;

export type DuctType = 'normal' | 'EI-30' | 'EI-45' | 'EI-60' | 'EI-120';
export type FlangeOrientation = 'inward' | 'outward';
export type HoleMode = 'standard' | 'custom';
export type HoleShape = 'round' | 'oval';
export type ConnectionMode = 'weld' | 'rivet';
export type OvalOrientation = 'along' | 'across';
export type CircularOvalOrientation = 'tangential' | 'radial';
export type PdfDensity = 1 | 2;
export type ViewportTab = '3d' | 'cnc2d' | 'punch2d';

/** Cấu hình 1 loại lỗ (Tròn hoặc Oval) */
export interface HoleSpec {
  shape: HoleShape;
  /** Đường kính lỗ tròn (mm) — dùng khi shape === 'round' */
  diameter: number;
  /** Chiều rộng oval (mm) — đường kính 2 cung đầu */
  ovalWidth: number;
  /** Chiều dài tổng oval (mm) — ovalLength >= ovalWidth */
  ovalLength: number;
  /** Hướng rãnh oval trên thanh chữ nhật: dọc theo cạnh ('along') hoặc vuông góc ('across') */
  ovalOrientation?: OvalOrientation;
  /** Hướng rãnh oval trên vành tròn: tiếp tuyến ('tangential') hoặc hướng tâm ('radial') */
  circularOvalOrientation?: CircularOvalOrientation;
}

/** Cấu hình chia lỗ bulong dùng chung cho bích vuông */
export interface RectBoltHoleConfig {
  mode: HoleMode;
  /** Bước lỗ yêu cầu cho chế độ Custom (mm) */
  customStep: number;
  /** Khoảng cách từ mép lọt lòng tới lỗ thân đầu tiên tối thiểu (mm) */
  edgeMin: number;
  /** Khoảng cách từ mép lọt lòng tới lỗ thân đầu tiên tối đa (mm) — cảnh báo vàng nếu vượt */
  edgeMax: number;
  /** Bỏ 4 lỗ góc hay không (mặc định false = bật đủ 4 lỗ góc) */
  skipCornerHoles: boolean;
  /** Cấu hình riêng cho 4 lỗ góc */
  cornerHole: HoleSpec;
  /** Cấu hình riêng cho các lỗ thân */
  bodyHole: HoleSpec;
}

/** Cấu hình liên kết đuôi bích (Hàn hoặc Tán đinh) */
export interface RivetConfig {
  mode: ConnectionMode;
  /** Đường kính lỗ đinh tán (mm), mặc định 6 */
  diameter: number;
  /** Bước lỗ đinh tán tối đa (mm), mặc định 100 */
  maxStep: number;
}

/** Thông tin hành chính 1 mục trong LSX */
export interface FlangeItemMeta {
  itemNo: string;
  quantity: number;
  note?: string;
}

/** Tham số Bích V vuông */
export interface BichVParams {
  /** Kích thước ống L (chiều dài, mm) */
  L: number;
  /** Kích thước ống W (chiều rộng, mm) */
  W: number;
  /** Cánh ôm ống A (mm) */
  wingA: number;
  /** Cánh đột lỗ B (mm) */
  wingB: number;
  /** Độ dày tôn t (mm), mặc định 2, range 1.5..5 */
  thickness: number;
  /** Loại ống (Thường / EI-30 / EI-45 / EI-60 / EI-120) */
  ductType: DuctType;
  /** Chiều quay bích (Quay Trong / Quay Ngoài) */
  orientation: FlangeOrientation;
  /** Bù trừ lắp ghép thủ công (null = dùng giá trị chuẩn theo ductType & orientation) */
  customOffset: number | null;
  /** Khoảng cách tim lỗ tính từ mép ngoài cánh đột lỗ B (null = dùng mặc định) */
  holeEdgeOffset: number | null;
  /** Đảo chiều thanh phủ bì: false = 2 thanh Dài phủ bì (mặc định), true = 2 thanh Ngắn phủ bì */
  swapOuterBars: boolean;
  /** Cấu hình lỗ bulong & lỗ góc */
  holes: RectBoltHoleConfig;
  /** Liên kết đuôi bích: Hàn / Tán đinh */
  rivet: RivetConfig;
}

/** Tham số Bích U vuông — kế thừa toàn bộ Bích V + gờ bẻ ngoài G */
export interface BichUParams extends BichVParams {
  /** Gờ bẻ ngoài G (mm), mặc định 10, quay cùng chiều cánh ôm A */
  lipG: number;
  /** Chế độ 4 góc ngoài: false = Hở 4 góc ngoài (mặc định), true = Kín 4 góc ngoài */
  closedCorners: boolean;
}

/** Tham số Vành V tròn đột lỗ (mặt phẳng + khớp nối Lego) */
export interface VanhVTronParams {
  /** Đường kính trong D_in (mm) */
  dIn: number;
  /** Bề rộng vành W_rim (mm), D_out = D_in + 2*W_rim */
  rimWidth: number;
  /** Đường kính vòng chia lỗ BCD (null = tự động chính giữa vành D_in + W_rim) */
  bcd: number | null;
  /** Độ dày tôn t (mm) */
  thickness: number;
  /** Số lỗ bulong (null = gợi ý tự động theo bước < 150 mm) */
  holeCount: number | null;
  /** Quy cách lỗ bulong (Tròn / Oval) */
  holeSpec: HoleSpec;
  /** Số mảnh chia (1 = nguyên vành, 2/3/4 = chia mảnh khớp Lego) */
  segments: 1 | 2 | 3 | 4;
  /** Chiều rộng mộng Lego (null = mặc định W_rim / 3) */
  legoTabWidth: number | null;
  /** Chiều sâu mộng Lego (null = mặc định W_rim / 3) */
  legoTabDepth: number | null;
  /** Khe hở cắt laser lắp khớp Lego (mm), mặc định 0.2 */
  legoClearance: number;
}

export type AnyFlangeParams = BichVParams | BichUParams | VanhVTronParams;

/** Một mục trong LSX */
export interface BatchFlangeItem {
  id: string;
  flangeType: Phase1FlangeId;
  meta: FlangeItemMeta;
  params: AnyFlangeParams;
}

/** Đỉnh 2D hỗ trợ cung tròn chuẩn DXF (bulge = tan(Δθ/4), bulge=1 là nửa đường tròn 180° CCW) */
export interface Vertex2D {
  x: number;
  y: number;
  bulge?: number;
}

/** Đa tuyến 2D khép kín hoặc mở (tọa độ mm, trục Y hướng lên) */
export interface Polyline2D {
  vertices: Vertex2D[];
  closed: boolean;
  /** Phân loại chỉ dùng để tô màu/preview UI — trong DXF mọi contour/hole đều vào layer CUT */
  kind: 'outer' | 'inner-contour' | 'hole-corner' | 'hole-body' | 'hole-rivet' | 'bend-guide';
}

/** Kích thước chuẩn AutoCAD để xuất sang layer DIM (DIMENSION entity) */
export interface Dimension2D {
  kind: 'linear' | 'diameter';
  /** Điểm gốc 1 */
  p1: { x: number; y: number };
  /** Điểm gốc 2 */
  p2: { x: number; y: number };
  /** Góc đường đo cho linear: 0 = ngang, 90 = dọc */
  angle?: number;
  /** Khoảng lệch đường đo (mm) */
  offset?: number;
  /** Ghi chú hiển thị preview SVG */
  label?: string;
}

/** Một chi tiết phôi phẳng 2D cắt CNC */
export interface FlatPart2D {
  id: string;
  label: string;
  quantity: number;
  /** Kích thước bao (mm) */
  width: number;
  height: number;
  /** Biên cắt chính (luôn vào layer CUT) */
  contours: Polyline2D[];
  /** Toàn bộ lỗ cắt CNC (luôn dùng LWPOLYLINE bulge=1, vào layer CUT) */
  holes: Polyline2D[];
  /** Đường chấn tham khảo CHỈ hiển thị trên UI preview (KHÔNG xuất ra layer CUT của DXF) */
  bendGuides?: Array<{ x1: number; y1: number; x2: number; y2: number; label?: string }>;
  /** Các kích thước gốc AutoCAD cho chi tiết này (xuất vào layer DIM khi bật) */
  dimensions: Dimension2D[];
}

/** Lỗ đã xác định tọa độ trên mặt bản vẽ đột 2D/PDF */
export interface PlacedHole2D {
  cx: number;
  cy: number;
  spec: HoleSpec;
  /** Góc xoay (radian) của trục dài oval (0 = ngang) */
  rotationRad: number;
  role: 'corner' | 'body' | 'circular';
}

/** Bản vẽ đột 2D/PDF cho bích chữ nhật (V & U) */
export interface RectPunchDrawing {
  kind: 'rect';
  outerW: number; // L_CAD (trục ngang)
  outerH: number; // W_CAD (trục dọc)
  innerW: number; // L_in
  innerH: number; // W_in
  wingB: number;
  holeEdgeOffset: number; // d_lo từ mép ngoài
  holes: PlacedHole2D[];
  /** Tọa độ X các tim lỗ trên cạnh ngang (đã sắp xếp tăng dần từ 0..outerW) */
  topHoleXs: number[];
  /** Tọa độ Y các tim lỗ trên cạnh dọc (đã sắp xếp tăng dần từ 0..outerH, tính từ mép trên xuống hoặc dưới lên) */
  leftHoleYs: number[];
  /** Chi tiết khoảng cách giữa các lỗ kề nhau trên cạnh ngang (mm chính xác) */
  topSteps: number[];
  /** Chi tiết khoảng cách giữa các lỗ kề nhau trên cạnh dọc (mm chính xác) */
  leftSteps: number[];
  /** Có gờ U hay không */
  isUFlange?: boolean;
  lipG?: number;
  closedCorners?: boolean;
  /** Thông tin hàng lỗ tán đinh (nếu bật) */
  rivetSummary?: string;
}

/** Bản vẽ đột 2D/PDF cho vành V tròn */
export interface CircularPunchDrawing {
  kind: 'circular';
  dIn: number;
  dOut: number;
  bcd: number;
  rimWidth: number;
  segments: 1 | 2 | 3 | 4;
  /** Góc các mối nối Lego (radian) */
  seamAnglesRad: number[];
  /** Biên dạng 2D từng mảnh ở vị trí lắp ghép quanh tâm (0,0) để vẽ nét khớp Lego */
  assembledContours: Polyline2D[];
  holes: PlacedHole2D[];
  holeCount: number;
  holeStepDeg: number;
  tabWidth: number;
  tabDepth: number;
  clearance: number;
  allSegmentsIdentical: boolean;
}

export type PunchDrawingData = RectPunchDrawing | CircularPunchDrawing;

/** Cảnh báo hoặc lỗi kỹ thuật hiển thị cho kỹ sư */
export interface ValidationMessage {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

/** Một dòng trong bảng thông tin bên trái bản vẽ PDF */
export interface InfoBlockLine {
  label: string;
  value: string;
  bold?: boolean;
}

/** Kết quả tính toán hoàn chỉnh của 1 mục bích */
export interface ComputedFlangeResult {
  flangeType: Phase1FlangeId;
  /** Tóm tắt nhanh các kích thước chủ chốt */
  summary: {
    title: string;
    primaryDims: string;
    blankSizeText: string;
    totalBoltHoles: number;
    totalRivetHoles: number;
    /** Quy ước mép miệng ống mô phỏng 3D (mm): +8 hoặc 0 */
    ductLipMm: 0 | 8;
    /** Số liệu chi tiết cho kiểm thử & hiển thị */
    metrics: Record<string, number | string | boolean>;
  };
  /** Danh sách cảnh báo / lỗi kỹ thuật */
  messages: ValidationMessage[];
  /** Các chi tiết phôi phẳng 2D cắt CNC (đã sẵn sàng xuất DXF & preview CNC) */
  cncParts: FlatPart2D[];
  /** Bản vẽ mặt bích đột 2D/PDF */
  punchDrawing: PunchDrawingData;
  /** Dòng thông tin in bên trái bản vẽ PDF (chuẩn theo mẫu nhà máy) */
  infoLines: (lsx: string, meta: FlangeItemMeta) => InfoBlockLine[];
}

/** Props chung cho Form nhập thông số của mỗi phân hệ */
export interface FlangeParamFormProps<TParams extends AnyFlangeParams> {
  params: TParams;
  computed: ComputedFlangeResult;
  onChange: (next: TParams) => void;
}

/** Props chung cho Scene 3D của mỗi phân hệ */
export interface FlangeScene3DProps<TParams extends AnyFlangeParams> {
  params: TParams;
  computed: ComputedFlangeResult;
  showDuct: boolean;
  explode: number; // 0..1
}

/** Giao diện plugin cho mỗi loại bích (Đợt 1 & mở rộng Đợt 2) */
export interface FlangeModule<TParams extends AnyFlangeParams = AnyFlangeParams> {
  id: Phase1FlangeId;
  name: string;
  shortName: string;
  description: string;
  phase: 1;
  createDefaultParams: () => TParams;
  compute: (params: TParams) => ComputedFlangeResult;
  ParamForm: ComponentType<FlangeParamFormProps<TParams>>;
  Scene3D: ComponentType<FlangeScene3DProps<TParams>>;
}

/** Khai báo slot mở rộng cho Đợt 2 trong registry */
export interface PlannedFlangeSlot {
  id: Phase2FlangeId;
  name: string;
  shortName: string;
  description: string;
  phase: 2;
}

/** Tùy chọn xuất DXF */
export interface DxfExportOptions {
  includeDim: boolean;
}

/** Tùy chọn xuất & hiển thị PDF */
export interface PdfExportOptions {
  /** Làm tròn số nguyên đối xứng (mặc định true: 72.5 -> 72 - 72) */
  roundSymmetricInteger: boolean;
  /** Số mục trên 1 trang A4 ngang: 1 hoặc 2 */
  itemsPerPage: PdfDensity;
}
