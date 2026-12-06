import type { ComponentType } from 'react';

/** Danh sách định danh phân hệ Đợt 1 + slot mở rộng Đợt 2 */
export type Phase1FlangeId = 'bich-v-vuong' | 'bich-u-vuong' | 'vanh-v-tron';
export type Phase2FlangeId = 'bich-v-tyren-ong' | 'bich-v-tyren-cut';
export type FlangeTypeId = Phase1FlangeId | Phase2FlangeId;

export type DuctType = 'normal' | 'EI-30' | 'EI-45' | 'EI-60' | 'EI-120';
export type FlangeOrientation = 'inward' | 'outward';
export type RectGeometryMode = 'inward' | 'outward-wrap' | 'outward-insert';
export type HoleMode = 'standard' | 'custom';
export type HoleShape = 'round' | 'oval';
export type ConnectionMode = 'weld' | 'rivet';
export type OvalOrientation = 'along' | 'across';
export type CircularOvalOrientation = 'tangential' | 'radial';
export type PdfDensity = 1 | 2;
export type ViewportTab = '3d' | 'cnc2d' | 'punch2d' | 'nesting';

/** Cấu hình 1 loại lỗ (Tròn hoặc Oval) */
export interface HoleSpec {
  shape: HoleShape;
  diameter: number;
  ovalWidth: number;
  ovalLength: number;
  ovalOrientation?: OvalOrientation;
  circularOvalOrientation?: CircularOvalOrientation;
}

/** Cấu hình chia lỗ đột dùng chung cho bích vuông */
export interface RectBoltHoleConfig {
  enabled: boolean;
  independentCornerHoles: boolean;
  mode: HoleMode;
  customStep: number;
  edgeMin: number;
  edgeMax: number;
  skipCornerHoles: boolean;
  cornerHole: HoleSpec;
  bodyHole: HoleSpec;
}

/** Cấu hình liên kết đuôi bích (Hàn hoặc Tán đinh) */
export interface RivetConfig {
  mode: ConnectionMode;
  diameter: number;
  maxStep: number;
}

/** Cấu hình vết khấu dấu chấn chữ V tại đường chấn (mặc định BẬT, 1.0 × 2.0 mm) */
export interface BendNotchConfig {
  enabled: boolean;
  /** Bề rộng miệng chữ V tại mép phôi (mm), mặc định 1.0 (±0.5 quanh đường chấn) */
  width: number;
  /** Chiều sâu mũi V ăn vào phôi (mm), mặc định 2.0 */
  depth: number;
}

/** Cấu hình khắc số 1 nét font txt.shx vào layer MARK */
export interface MarkConfig {
  /** Bật/tắt khắc số phôi (null = tự động bật khi chia module hoặc trải tấm nhiều mục) */
  enabled: boolean | null;
  /** Chiều cao chữ (mm, 5–10 mm; null = tự động theo bề rộng cánh ôm A) */
  height: number | null;
}

/** Cấu hình chia mảnh (Module) theo chiều dài L cho Bích V & Bích U */
export interface ModuleSplitConfig {
  /** Số đoạn chia dọc theo chiều dài L (1 = nguyên thanh, 2 = 2 khung C, 3 = 2 khung C + 2 thanh giữa, 4+...) */
  count: number;
  /** Chiều dài tùy chỉnh từng đoạn (mm); nếu rỗng hoặc không khớp số đoạn sẽ chia đều tự động */
  customLengths: number[];
}

/** Thông tin hành chính 1 mục trong LSX */
export interface FlangeItemMeta {
  itemNo: string;
  quantity: number;
  /** Vật liệu tôn (mặc định 'Tôn mạ kẽm') dùng gom nhóm khi trải tấm */
  material?: string;
  note?: string;
}

/** Tham số Bích V vuông */
export interface BichVParams {
  L: number;
  W: number;
  wingA: number;
  wingB: number;
  thickness: number;
  ductType: DuctType;
  orientation: FlangeOrientation;
  customOffset: number | null;
  holeEdgeOffset: number | null;
  swapOuterBars: boolean;
  holes: RectBoltHoleConfig;
  rivet: RivetConfig;
  bendNotch?: BendNotchConfig;
  mark?: MarkConfig;
  moduleSplit?: ModuleSplitConfig;
}

/** Tham số Bích U vuông — kế thừa toàn bộ Bích V + gờ bẻ ngoài G */
export interface BichUParams extends BichVParams {
  lipG: number;
  closedCorners: boolean;
}

/** Tham số Vành V tròn đột lỗ (mặt phẳng + khớp nối Lego hình thang loe) */
export interface VanhVTronParams {
  dIn: number;
  rimWidth: number;
  bcd: number | null;
  thickness: number;
  holesEnabled: boolean;
  holeCount: number | null;
  holeSpec: HoleSpec;
  segments: 1 | 2 | 3 | 4;
  legoTabWidth: number | null;
  legoTabDepth: number | null;
  legoClearance: number;
  mark?: MarkConfig;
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
  kind:
    | 'outer'
    | 'inner-contour'
    | 'hole-corner'
    | 'hole-body'
    | 'hole-rivet'
    | 'bend-guide'
    | 'mark';
}

/** Kích thước chuẩn AutoCAD để xuất sang layer DIM (DIMENSION entity) */
export interface Dimension2D {
  kind: 'linear' | 'diameter';
  p1: { x: number; y: number };
  p2: { x: number; y: number };
  angle?: number;
  offset?: number;
  label?: string;
}

/** Một chi tiết phôi phẳng 2D cắt CNC */
export interface FlatPart2D {
  id: string;
  label: string;
  quantity: number;
  width: number;
  height: number;
  contours: Polyline2D[];
  holes: Polyline2D[];
  /** Các nét khắc số 1 nét font txt.shx (xuất ra layer MARK, là LWPOLYLINE hở) */
  marks?: Polyline2D[];
  /** Nội dung chuỗi khắc số (phục vụ kiểm thử & sơ đồ trải tấm) */
  markText?: string;
  /** Phân loại hình học hỗ trợ thuật toán trải tấm (thanh thẳng vs mảnh cung tròn) */
  nestingKind?: 'rect-bar' | 'circular-arc' | 'circular-full';
  /** Tham số phụ phục vụ lồng cung song song cho vành tròn */
  arcMeta?: { rIn: number; rOut: number; deltaRad: number; rimWidth: number };
  bendGuides?: Array<{ x1: number; y1: number; x2: number; y2: number; label?: string }>;
  dimensions: Dimension2D[];
}

/** Lỗ đã xác định tọa độ trên mặt bản vẽ đột 2D/PDF */
export interface PlacedHole2D {
  cx: number;
  cy: number;
  spec: HoleSpec;
  rotationRad: number;
  role: 'corner' | 'body' | 'circular';
}

/** Bản vẽ đột 2D/PDF cho bích chữ nhật (V & U) */
export interface RectPunchDrawing {
  kind: 'rect';
  outerW: number;
  outerH: number;
  innerW: number;
  innerH: number;
  wingB: number;
  holeEdgeOffset: number;
  holesEnabled: boolean;
  holes: PlacedHole2D[];
  topHoleXs: number[];
  leftHoleYs: number[];
  topSteps: number[];
  leftSteps: number[];
  /** Chiều dài các đoạn khi chia module chiều L (rỗng hoặc 1 phần tử nếu nguyên thanh) */
  moduleLengths?: number[];
  /** Tọa độ X các đường cắt chia module dọc theo L_CAD */
  moduleCutXs?: number[];
  isUFlange?: boolean;
  lipG?: number;
  closedCorners?: boolean;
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
  seamAnglesRad: number[];
  assembledContours: Polyline2D[];
  holesEnabled: boolean;
  holes: PlacedHole2D[];
  holeCount: number;
  holeStepDeg: number;
  tabWidth: number;
  tabDepth: number;
  clearance: number;
  allSegmentsIdentical: boolean;
}

export type PunchDrawingData = RectPunchDrawing | CircularPunchDrawing;

export interface ValidationMessage {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface InfoBlockLine {
  label: string;
  value: string;
  bold?: boolean;
  tier?: 'hero' | 'primary' | 'normal';
}

export interface ComputeContext {
  /** Số mục (dùng cho nội dung khắc MARK, VD '33') */
  itemNo?: string;
  /** Số thứ tự tự động (1, 2, 3...) khi itemNo để trống */
  autoIndex?: number;
  /** Bắt buộc bật MARK (VD khi xuất trải tấm nhiều mục) */
  forceMark?: boolean;
}

export interface ComputedFlangeResult {
  flangeType: Phase1FlangeId;
  summary: {
    title: string;
    primaryDims: string;
    blankSizeText: string;
    totalBoltHoles: number;
    totalRivetHoles: number;
    ductLipMm: 0 | 8;
    metrics: Record<string, number | string | boolean>;
  };
  messages: ValidationMessage[];
  cncParts: FlatPart2D[];
  punchDrawing: PunchDrawingData;
  infoLines: (lsx: string, meta: FlangeItemMeta) => InfoBlockLine[];
}

export interface FlangeParamFormProps<TParams extends AnyFlangeParams> {
  params: TParams;
  computed: ComputedFlangeResult;
  onChange: (next: TParams) => void;
}

export interface FlangeScene3DProps<TParams extends AnyFlangeParams> {
  params: TParams;
  computed: ComputedFlangeResult;
  showDuct: boolean;
  explode: number;
  onQuickInteract?: (clientX: number, clientY: number) => void;
}

export interface ContextMenuItem {
  id: string;
  label: string;
  hint?: string;
  active?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface ContextMenuGroup {
  id: string;
  title: string;
  items: ContextMenuItem[];
}

export interface FlangeModule<TParams extends AnyFlangeParams = AnyFlangeParams> {
  id: Phase1FlangeId;
  name: string;
  shortName: string;
  description: string;
  phase: 1;
  createDefaultParams: () => TParams;
  compute: (params: TParams, ctx?: ComputeContext) => ComputedFlangeResult;
  ParamForm: ComponentType<FlangeParamFormProps<TParams>>;
  Scene3D: ComponentType<FlangeScene3DProps<TParams>>;
}

export interface PlannedFlangeSlot {
  id: Phase2FlangeId;
  name: string;
  shortName: string;
  description: string;
  phase: 2;
}

export interface DxfExportOptions {
  includeDim: boolean;
  includeMark?: boolean;
}

export interface PdfExportOptions {
  roundSymmetricInteger: boolean;
  itemsPerPage: PdfDensity;
}

// ============================================================================
// TRẢI TẤM (NESTING) — Kiểu B (1 file DXF riêng cho mỗi tấm tôn, đóng gói .ZIP)
// ============================================================================

export interface NestingSheetConfig {
  /** Bề rộng khổ tôn (trục Y, mm), mặc định 1250 */
  sheetWidth: number;
  /** Chiều dài khổ tôn (trục X, mm), mặc định 3200 */
  sheetLength: number;
  /** Lề 4 mép tấm tôn (mm), mặc định 3 */
  margin: number;
  /** Khe hở giữa các phôi (mm), mặc định 3 */
  gap: number;
  /** Chế độ cắt liền đường Co-Edge (khe 0 mm cho thanh thẳng, khử trùng đoạn biên chung trong DXF) */
  coEdge: boolean;
  /** Chế độ xoay phôi Bích V/U: false = xếp thẳng 0° (mặc định), true = xoay thông minh 0°/90° */
  smartRotate: boolean;
}

export interface NestedPartPlacement {
  uid: string;
  sourceItemId: string;
  sourceItemNo: string;
  flangeType: Phase1FlangeId;
  partLabel: string;
  markText?: string;
  /** Tọa độ góc dưới-trái trên tấm tôn (mm) */
  x: number;
  y: number;
  /** Góc xoay đã áp dụng (0 hoặc 90 độ) */
  rotationDeg: 0 | 90;
  /** Kích thước bao sau khi xoay (mm) */
  placedWidth: number;
  placedHeight: number;
  /** Hình học đã chuyển sang hệ tọa độ tấm tôn (mm, Y hướng lên) */
  contours: Polyline2D[];
  holes: Polyline2D[];
  marks: Polyline2D[];
  /** Có thể áp dụng cắt liền đường Co-Edge hay không (true cho thanh thẳng Bích V/U) */
  coEdgeEligible: boolean;
}

export interface NestedSheet {
  sheetIndex: number;
  groupIndex: number;
  material: string;
  thickness: number;
  sheetLength: number;
  sheetWidth: number;
  placements: NestedPartPlacement[];
  /** Tỷ lệ tận dụng diện tích tôn (0..100%) */
  utilizationPct: number;
  usedAreaMm2: number;
  totalAreaMm2: number;
}

export interface OversizePartAlert {
  itemId: string;
  itemNo: string;
  flangeType: Phase1FlangeId;
  partLabel: string;
  barLength: number;
  usableSheetLength: number;
  recommendedSplits: number;
}

export interface NestingGroupSummary {
  material: string;
  thickness: number;
  sheetCount: number;
  partCount: number;
  avgUtilizationPct: number;
}

export interface NestingResult {
  config: NestingSheetConfig;
  sheets: NestedSheet[];
  groupSummaries: NestingGroupSummary[];
  oversizeAlerts: OversizePartAlert[];
  totalPartsPlaced: number;
}
