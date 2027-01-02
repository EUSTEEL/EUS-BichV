import type { ComponentType } from 'react';

/** 9 phân hệ sản phẩm hiện hoạt chia thành 2 nhóm (Hệ Bích + Thanh V/U rời + Tai Treo) */
export type RectFlangeId = 'bich-v-vuong' | 'bich-v8' | 'bich-u-vuong' | 'bich-v-tuy-chon';
export type StandaloneBarId = 'thanh-v-u';
export type AccessoryId = 'tai-treo-v' | 'tai-treo-u' | 'tai-treo-tuy-chon';
export type Phase1FlangeId = RectFlangeId | StandaloneBarId | 'vanh-v-tron' | AccessoryId;
export type FlangeTypeId = Phase1FlangeId;
export type ProductCategory = 'flange' | 'accessory';

export type ProductAddPresetId =
  | 'v3'
  | 'v4'
  | 'v5'
  | 'bich-v8'
  | 'bich-v-tuy-chon'
  | 'bich-u-vuong'
  | 'vanh-v-tron'
  | 'thanh-v'
  | 'thanh-u'
  | 'tai-treo-v'
  | 'tai-treo-u'
  | 'tai-treo-tuy-chon';

export type DuctType = 'normal' | 'EI-30' | 'EI-45' | 'EI-60' | 'EI-120';
export type FlangeOrientation = 'inward' | 'outward';
export type RectGeometryMode = 'inward' | 'outward-wrap' | 'outward-insert';
export type OuterBarMode = 'auto' | 'long' | 'short';
export type NestingPackDirection = 'left-to-right' | 'bottom-to-top';
export type NestingRotationMode = '0' | '90' | '0-90' | 'smart';
export type MultiViewCount = 1 | 2 | 4;
export type HoleMode = 'standard' | 'custom' | 'center-out' | 'center-one';
export type RectEdgeKey = 'top' | 'bottom' | 'left' | 'right';
export type HoleShape = 'round' | 'oval';
export type ConnectionMode = 'weld' | 'rivet';
export type OvalOrientation = 'along' | 'across';
export type CircularOvalOrientation = 'tangential' | 'radial';
export type PdfDensity = 1 | 2;
export type ViewportTab = 'cad' | 'cnc2d' | '3d' | 'nesting' | 'table';
export type ContextTargetKind = 'hole' | 'body' | 'canvas' | 'nesting';
export type RibbonPopoverId =
  | 'customHole'
  | 'holes'
  | 'specialHoles'
  | 'outerBar'
  | 'spec'
  | 'fab'
  | null;

export interface SmartContextMenuState {
  x: number;
  y: number;
  target: ContextTargetKind;
  /** Cạnh cụ thể của bích chữ nhật khi chuột phải trực tiếp lên cạnh trên Bản Vẽ 2D / Phôi 2D */
  edge?: RectEdgeKey;
  /** Chỉ số đoạn chia (0-based) khi chuột phải trúng 1 đoạn cụ thể trên Phôi 2D */
  segIndex?: number;
}

export interface SheetSizePreset {
  id: string;
  label: string;
  sheetWidth: number;
  sheetLength: number;
}

export interface DxfLayerColors {
  cut: number;
  mark: number;
  sheet: number;
}

export type BoltSizeCode = 'D8' | 'D10' | 'D12';

export interface HistorySettings {
  /** Tự động lưu lịch sử (<LSX>.json) khi bấm Tải/In PDF */
  autoSaveOnPdf: boolean;
  /** Tên thư mục PC đã kết nối gần nhất để hiển thị nhanh (handle thật lưu trong IndexedDB) */
  pcFolderName: string | null;
}

export interface GlobalSettings {
  defaults: {
    productType: Phase1FlangeId;
    wingPreset: 'V3' | 'V4' | 'V5';
    thickness: number;
    orientation: FlangeOrientation;
    ductType: DuctType;
    connectionMode: ConnectionMode;
    holesEnabled: boolean;
    holeMode: HoleMode;
    holeShape: HoleShape;
    boltSize: BoltSizeCode;
  };
  holes: {
    ovalSizes: Record<BoltSizeCode, { width: number; length: number }>;
    roundSizes: Record<BoltSizeCode, number>;
    standardMaxStep: number;
    rivetDiameter: number;
    rivetMaxStep: number;
  };
  geometry: {
    outwardWrapOffset: number;
    inwardInsertOffset: number;
    ei120HoleEdgeV4: number;
    ei120HoleEdgeV5: number;
    uLipG: number;
    autoShortOuterLongThreshold: number;
    autoShortOuterShortThreshold: number;
    bendNotchEnabled: boolean;
    bendNotchWidth: number;
    bendNotchDepth: number;
    legoTabDivisor: number;
    legoClearance: number;
    taiV: { L1: number; L2: number; W: number; filletR: number; chamferC: number };
    taiU: { L1: number; L2: number; L3: number; W: number; filletR: number; chamferC: number };
  };
  output: {
    sheetPresets: SheetSizePreset[];
    defaultSheetPresetId: string;
    nestingMargin: number;
    nestingGap: number;
    nestingCoEdge: boolean;
    nestingSmartRotate: boolean;
    nestingRotationMode?: NestingRotationMode;
    nestingPackDirection: NestingPackDirection;
    /** Bật/tắt đường cắt khoanh tách tôn thừa (mặc định BẬT) */
    nestingRemnantCut?: boolean;
    dxfColors: DxfLayerColors;
    markDefaultEnabled: boolean;
    markHeight: number | null;
    markEdgeOffset: number;
    pdfItemsPerPage: PdfDensity;
    pdfBreakOnLsxChange: boolean;
    pdfRoundSymmetricInteger: boolean;
  };
  history: HistorySettings;
}

/** Cấu hình 1 loại lỗ (Tròn hoặc Oval) */
export interface HoleSpec {
  shape: HoleShape;
  diameter: number;
  ovalWidth: number;
  ovalLength: number;
  ovalOrientation?: OvalOrientation;
  circularOvalOrientation?: CircularOvalOrientation;
}

/** Chế độ tùy chỉnh lỗ riêng cho từng cạnh trong Modal Sửa lỗ từng cạnh / Tự do */
export type EdgeHoleOverrideMode = 'inherit' | 'rule' | 'free';

/** 1 lỗ tự do hoàn toàn trên 1 cạnh (pos tính dọc theo chiều dài khung K_CAD từ 0..K_CAD) */
export interface CustomFreeHole {
  id: string;
  /** Tọa độ tim lỗ dọc theo trục cạnh trong hệ khung K_CAD (mm) */
  pos: number;
  role: 'corner' | 'body';
  spec: HoleSpec;
  /** Khoảng cách tim lỗ tới mép ngoài cánh B (mm); null = theo tim lỗ mặc định của bích */
  edgeOffsetY: number | null;
}

/** Cấu hình quy luật riêng cho 1 cạnh (khi mode = 'rule') */
export interface EdgeRuleHoleConfig {
  enabled: boolean;
  mode: HoleMode;
  customStep: number | null;
  edgeMin: number | null;
  edgeMax: number | null;
  skipCornerHoles: boolean;
  cornerHolesOnly?: boolean;
  independentCornerHoles: boolean;
  cornerHole: HoleSpec;
  bodyHole: HoleSpec;
  /** Tim lỗ Y riêng cho cạnh này (mm tính từ mép ngoài cánh B); null = dùng mặc định của bích */
  holeEdgeOffset: number | null;
}

/** Ghi đè lỗ cho 1 cạnh cụ thể */
export interface CustomEdgeHoleOverride {
  mode: EdgeHoleOverrideMode;
  rule?: EdgeRuleHoleConfig;
  freeHoles?: CustomFreeHole[];
}

/** Bảng ghi đè lỗ theo 4 cạnh (mặc định undefined để giữ nguyên hành vi cũ 100%) */
export type CustomEdgeHolesMap = Partial<Record<RectEdgeKey, CustomEdgeHoleOverride>>;

/** Cấu hình chia lỗ đột dùng chung cho bích vuông */
export interface RectBoltHoleConfig {
  enabled: boolean;
  independentCornerHoles: boolean;
  mode: HoleMode;
  customStep: number | null;
  edgeMin: number | null;
  edgeMax: number | null;
  skipCornerHoles: boolean;
  /** Chỉ đột đúng 4 lỗ góc trên 2 thanh Cạnh phủ (0 lỗ thân, 2 thanh Cạnh lọt lòng 0 lỗ bulong) */
  cornerHolesOnly?: boolean;
  cornerHole: HoleSpec;
  bodyHole: HoleSpec;
  /** Tùy chỉnh lỗ riêng từng cạnh / tự do hoàn toàn (mặc định undefined) */
  customEdgeHoles?: CustomEdgeHolesMap;
}

/** Cấu hình liên kết đuôi bích (Hàn hoặc Tán đinh) */
export interface RivetConfig {
  mode: ConnectionMode;
  diameter: number;
  maxStep: number;
}

/** Cấu hình vết Khấu Chấn chữ V tại đường chấn (mặc định BẬT, 1.0 × 2.0 mm) */
export interface BendNotchConfig {
  enabled: boolean;
  /** Bề rộng miệng chữ V tại mép phôi (mm), mặc định 1.0 (±0.5 quanh đường chấn) */
  width: number;
  /** Chiều sâu mũi V ăn vào phôi (mm), mặc định 2.0 */
  depth: number;
}

/** Cấu hình khắc số 1 nét font txt.shx vào layer MARK */
export interface MarkConfig {
  /** Bật/tắt khắc số phôi (null = tự động bật khi chia module) */
  enabled: boolean | null;
  /** Chiều cao chữ (mm, 5–10 mm; null = tự động theo bề rộng cánh ôm A) */
  height: number | null;
}

/** Cấu hình chia mảnh (Module) theo chiều dài L và chiều rộng W (cho V Tự Chọn) */
export interface ModuleSplitConfig {
  /** Số đoạn chia dọc theo chiều L (1 = nguyên thanh, 2 = 2 khung C, 3 = 2 khung C + 2 thanh giữa, 4+...) */
  count: number;
  /** Chiều dài danh nghĩa các đoạn ống theo chiều L (mm, tổng = L); nếu rỗng sẽ chia đều L_in / count */
  customLengths: number[];
  /** Số đoạn chia dọc theo chiều W (chỉ mở cho V Tự Chọn; mặc định 1 = nguyên thanh) */
  countW?: number;
  /** Chiều dài danh nghĩa các đoạn ống theo chiều W (mm, tổng = W) */
  customLengthsW?: number[];
}

/**
 * Vật Liệu V (chỉ áp dụng cho nhóm Bích V: V3/V4/V5/V8/Bích V tùy chọn/Vành V tròn).
 * - `default`: Mặc định (không in dòng vật liệu lên PDF)
 * - `electro`: Mạ Điện Phân
 * - `hot-dip`: Mạ Nhúng Nóng
 */
export type VMaterial = 'default' | 'electro' | 'hot-dip';

/** Thông tin hành chính 1 mục (hỗ trợ nhiều số LSX khác nhau trong cùng 1 phiên làm việc) */
export interface FlangeItemMeta {
  /** Số LSX riêng của mục (cho phép nhiều LSX trong Bảng LSX & Trải tấm) */
  lsx?: string;
  itemNo: string;
  quantity: number;
  note?: string;
  /** Vật Liệu V (chỉ nhóm Bích V). Không có / `default` → không in lên PDF. */
  vMaterial?: VMaterial;
}

/** Tham số Bích V vuông (dùng cho V Chuẩn, V8 và V Tùy chọn) */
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
  /** Chế độ chọn cạnh phủ (Tự động | Cạnh dài phủ | Cạnh ngắn phủ) */
  outerBarMode?: OuterBarMode;
  /** Cờ tương thích ngược khi outerBarMode không truyền (true = W là cạnh phủ) */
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

/** Tham số Tai treo V (Lisp TAITREOV — 14 đỉnh khép kín, 1 đường chấn 90°) */
export interface TaiTreoVParams {
  /** Phần lỗ (mm), mặc định 45 */
  L1: number;
  /** Đuôi hàn (mm), mặc định 45 */
  L2: number;
  /** Rộng tai (mm), mặc định 40 */
  W: number;
  /** Độ dày tôn (mm), mặc định 2 */
  thickness: number;
  /** Khoảng cách từ đỉnh phần lỗ tới tâm lỗ (mm); null = mặc định L1 / 2 */
  kcDinh: number | null;
  holesEnabled: boolean;
  holeSpec: HoleSpec;
}

/** Tham số Tai treo U (Lisp TAITREOU — 20 đỉnh khép kín, 2 đường chấn 90° dạng chữ U) */
export interface TaiTreoUParams {
  /** Phần lỗ (mm), mặc định 45 */
  L1: number;
  /** Cổ giữa (mm), mặc định 40, tối thiểu 2 */
  L2: number;
  /** Đuôi hàn (mm), mặc định 45 */
  L3: number;
  /** Rộng tai (mm), mặc định 40 */
  W: number;
  /** Độ dày tôn (mm), mặc định 2 */
  thickness: number;
  /** Khoảng cách từ đỉnh phần lỗ tới tâm lỗ (mm); null = mặc định L1 / 2 */
  kcDinh: number | null;
  holesEnabled: boolean;
  holeSpec: HoleSpec;
}

export type TaiTreoBaseShape = 'v' | 'u';

export interface TaiTreoTailRivetConfig {
  /** Đường kính lỗ tròn (mm): preset nhanh 5 | 6 | 7 hoặc nhập tự do */
  diameter: number;
  /** Số lượng lỗ trên cánh ôm thân ống (tối thiểu 2) */
  count: number;
  /** Đối xứng 2 bên mép theo chiều rộng W */
  symmetricWidth: boolean;
  /** Khoảng cách tâm lỗ ngoài cùng tới mép trái theo chiều rộng W (mm) */
  edgeLeft: number;
  /** Khoảng cách tâm lỗ ngoài cùng tới mép phải theo chiều rộng W (mm) */
  edgeRight: number;
  /** Mốc đo dọc theo chiều dài cánh ôm: từ mép đầu cánh ('from-end') hoặc từ đường chấn ('from-bend') */
  lengthAnchor: 'from-end' | 'from-bend';
  /** Khoảng cách tâm hàng lỗ tới mốc đã chọn (mm) */
  lengthOffset: number;
}

/** Tham số Tai Treo tùy chọn (kế thừa dáng V hoặc U + lỗ đinh tán trên cánh ôm thân ống) */
export interface TaiTreoTuyChonParams {
  baseShape: TaiTreoBaseShape;
  L1: number;
  L2: number;
  /** Chỉ áp dụng khi baseShape === 'u' (cánh ôm thân ống); mặc định 45 */
  L3: number;
  W: number;
  thickness: number;
  kcDinh: number | null;
  holesEnabled: boolean;
  holeSpec: HoleSpec;
  tailRivets: TaiTreoTailRivetConfig;
}

export type BarShape = 'v' | 'u';
export type BarWingKey = 'A' | 'B' | 'G';
export type BarNotchAnchor = 'left' | 'right' | 'x';
export type BarChamferMode = '45deg' | 'custom';

/** Cấu hình vát 1 đầu thanh (đầu trái hoặc đầu phải) */
export interface StandaloneBarEndChamfer {
  enabled: boolean;
  /** '45deg' => dx = dy = size; 'custom' => dùng lengthX × depthY */
  mode: BarChamferMode;
  /** Kích thước vát 45° (mm) */
  size: number;
  /** Chiều dài vát dọc theo chiều dài thanh L (mm) khi mode = 'custom' */
  lengthX: number;
  /** Chiều sâu vát ăn vào cánh (mm) khi mode = 'custom' */
  depthY: number;
  /** Các cánh áp dụng vát ('A' | 'B' | 'G'; 'G' chỉ áp dụng cho Thanh U) */
  wings: BarWingKey[];
}

/** 1 vết khấu chữ nhật tự do trên cánh A / B / G của Thanh V / Thanh U rời */
export interface StandaloneBarNotch {
  id: string;
  wing: BarWingKey;
  /** 'left' = tại đầu trái (x=0), 'right' = tại đầu phải (x=L-length), 'x' = tọa độ X tự nhập */
  anchor: BarNotchAnchor;
  /** Tọa độ mép trái vết khấu từ đầu trái thanh x=0 (mm), dùng khi anchor === 'x' */
  x?: number;
  /** Chiều dài vết khấu dọc trục X (mm) */
  length: number;
  /** Chiều sâu vết khấu ăn từ mép ngoài cánh vào trong (mm) */
  depth: number;
}

/** Tham số sản phẩm Thanh V / Thanh U rời (không dùng trường mark) */
export interface ThanhVUParams {
  barShape: BarShape;
  /** Chiều dài phôi cắt thật L (mm) — 0 cộng/trừ bù lắp ghép */
  L: number;
  /** Cánh ôm A (mm) */
  wingA: number;
  /** Cánh đột lỗ B (mm) */
  wingB: number;
  /** Gờ bẻ ngoài G (mm) — chỉ có hiệu lực khi barShape === 'u' */
  lipG: number;
  /** Độ dày tôn t (mm) */
  thickness: number;
  /** Vị trí tim lỗ cách mép ngoài cánh B (mm); null = mặc định floor(B / 2) */
  holeEdgeOffset: number | null;
  /** Toàn bộ cấu hình đột lỗ (sửa lỗ tự do 1 thanh lưu ở customEdgeHoles.top) */
  holes: RectBoltHoleConfig;
  /** Hàn / Tán đinh Ø4 dọc cánh ôm A */
  rivet: RivetConfig;
  /** Bật/tắt Khấu điểm chấn chữ V 1×2 mm tại đường chấn */
  bendNotch: BendNotchConfig;
  /** Vát đầu trái & đầu phải độc lập */
  endChamfers: {
    left: StandaloneBarEndChamfer;
    right: StandaloneBarEndChamfer;
  };
  /** Danh sách vết khấu chữ nhật tự do trên cánh A / B / G */
  freeNotches: StandaloneBarNotch[];
}

export type AnyFlangeParams =
  | BichVParams
  | BichUParams
  | ThanhVUParams
  | VanhVTronParams
  | TaiTreoVParams
  | TaiTreoUParams
  | TaiTreoTuyChonParams;

/** Một mục trong danh sách LSX (hỗ trợ đa LSX) */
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
  /** Nội dung chuỗi khắc laser MARK (chỉ dùng cho DXF layer MARK) */
  markText?: string;
  /** Tuyệt đối không khắc laser MARK (VD: Tai treo V / Tai treo U) */
  noLaserMark?: boolean;
  /** Nhãn số mục hiển thị trên bản vẽ PDF Trải tấm (độc lập hoàn toàn với MARK DXF) */
  pdfLabel?: string;
  /** Vị trí đặt nhãn PDF an toàn tránh đè lỗ đột trong hệ tọa độ cục bộ của phôi (mm) */
  pdfLabelPos?: { x: number; y: number };
  /** Phân loại hình học hỗ trợ thuật toán trải tấm */
  nestingKind?: 'rect-bar' | 'circular-arc' | 'circular-full' | 'accessory-rect';
  /** Chặn ghép Cắt Trùng Đường khi biên phôi có vát/khấu phức tạp cần cắt kín độc lập */
  coEdgeBlocked?: boolean;
  /** Cạnh nguồn của bích chữ nhật (phục vụ chuột phải xuất thanh từ Phôi 2D) */
  sourceEdge?: RectEdgeKey;
  /** Chỉ số đoạn chia (0-based) khi cạnh nguồn có chia đoạn */
  sourceSegIndex?: number;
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
  /** Cạnh chứa lỗ (dùng cho bích chữ nhật để tách DIM 4 cạnh chính xác) */
  edge?: RectEdgeKey;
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
  /** Trục đang làm Cạnh phủ ('L' = ngang phủ, 'W' = đứng phủ) */
  outerBarAxis: 'L' | 'W';
  holesEnabled: boolean;
  /** Chế độ chỉ đột 4 lỗ góc (không vẽ kích thước bước chia lỗ thân) */
  cornerHolesOnly?: boolean;
  /** Có đang bật tùy chỉnh lỗ riêng từng cạnh / tự do hay không */
  hasCustomEdgeHoles?: boolean;
  holes: PlacedHole2D[];
  topHoleXs: number[];
  leftHoleYs: number[];
  bottomHoleXs?: number[];
  rightHoleYs?: number[];
  topSteps: number[];
  leftSteps: number[];
  /** Chiều dài thực tế các đoạn thanh L khi chia module */
  moduleLengths?: number[];
  /** Tọa độ X các đường cắt chia module dọc theo L_CAD */
  moduleCutXs?: number[];
  /** Chiều dài thực tế các đoạn thanh W khi chia module W (V Tự Chọn) */
  moduleLengthsW?: number[];
  /** Tọa độ Y các đường cắt chia module dọc theo W_CAD (tính từ trên/0 giống leftHoleYs) */
  moduleCutYs?: number[];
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

/** Bản vẽ phẳng 2D/PDF cho Vật tư phụ (Tai treo V / Tai treo U) */
export interface AccessoryPunchDrawing {
  kind: 'accessory';
  accessoryType: AccessoryId;
  width: number;
  totalLength: number;
  segments: Array<{ label: string; length: number }>;
  bendYs: number[];
  contour: Polyline2D;
  holesEnabled: boolean;
  holes: Polyline2D[];
  holeCenterY: number;
  kcDinh: number;
  filletR: number;
  chamferC: number;
  baseShape?: TaiTreoBaseShape;
  tailLength?: number;
  tailRivetHoles?: Array<{ cx: number; cy: number; diameter: number }>;
  tailRivetY?: number;
  tailRivetEdgeLeft?: number;
  tailRivetEdgeRight?: number;
}

/** Bản vẽ đột 2D/PDF cho Thanh V / Thanh U rời */
export interface StandaloneBarPunchDrawing {
  kind: 'bar';
  barShape: BarShape;
  L: number;
  wingA: number;
  wingB: number;
  lipG: number;
  blankHeight: number;
  holeEdgeOffset: number;
  holesEnabled: boolean;
  cornerHolesOnly?: boolean;
  hasCustomFreeHoles?: boolean;
  /** Biên phôi phẳng thực tế (có vát đầu, khấu tự do, khấu chấn) để vẽ 2D/PDF đồng bộ 100% */
  flatContour: Polyline2D;
  bendGuides: Array<{ x1: number; y1: number; x2: number; y2: number; label?: string }>;
  /** Lỗ bulong trên cánh B (cx dọc theo L, cy = lipG + holeEdgeOffset tính trong hệ phôi phẳng) */
  holes: PlacedHole2D[];
  holeXs: number[];
  holeSteps: number[];
  /** Tọa độ X các lỗ đinh tán Ø4 dọc cánh ôm A */
  rivetXs: number[];
  rivetDiameter: number;
  rivetSummary?: string;
  chamferSummary?: string;
  notchSummary?: string;
}

export type PunchDrawingData =
  | RectPunchDrawing
  | CircularPunchDrawing
  | AccessoryPunchDrawing
  | StandaloneBarPunchDrawing;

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
  /** Số LSX riêng của mục */
  lsx?: string;
  /** Số mục (dùng cho nhãn PDF & khắc MARK, VD '33') */
  itemNo?: string;
  /** Số thứ tự tự động (1, 2, 3...) khi itemNo để trống */
  autoIndex?: number;
  /** Ghi đè nhãn hiển thị (VD '016-33' khi có 2 LSX trùng số mục trên cùng tấm tôn) */
  markTagOverride?: string;
  /** Bắt buộc bật/tắt khắc laser MARK (truyền từ công tắc Nesting: true = bật, false = tắt, undefined = theo tham số mục) */
  forceMark?: boolean;
  /** Cài đặt chung toàn app (tùy chọn, dùng cho quy chuẩn động lỗ/bù trừ/Khấu Chấn) */
  settings?: GlobalSettings;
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
  onQuickInteract?: (clientX: number, clientY: number, target?: ContextTargetKind) => void;
  onMeshContextMenu?: (clientX: number, clientY: number, target: ContextTargetKind) => void;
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
  category: ProductCategory;
  name: string;
  shortName: string;
  description: string;
  phase: 1;
  createDefaultParams: () => TParams;
  compute: (params: TParams, ctx?: ComputeContext) => ComputedFlangeResult;
  ParamForm: ComponentType<FlangeParamFormProps<TParams>>;
  Scene3D: ComponentType<FlangeScene3DProps<TParams>>;
}

export interface DxfExportOptions {
  includeDim: boolean;
  includeMark?: boolean;
  colors?: Partial<DxfLayerColors>;
}

export interface PdfExportOptions {
  roundSymmetricInteger: boolean;
  itemsPerPage: PdfDensity;
  breakPageOnLsxChange?: boolean;
}

// ============================================================================
// TRẢI TẤM (NESTING) — Kiểu B (1 file DXF riêng cho mỗi tấm tôn, đóng gói .ZIP)
// ============================================================================

/** Bản đồ ghi đè chế độ xoay riêng cho từng tấm tôn (khóa `${thickness}:${groupIndex}`, VD "2:1", "2:2") */
export type SheetOrientationOverridesMap = Record<string, NestingRotationMode>;

/** Bản đồ ghi đè khổ tôn thủ công theo nhóm độ dày (khóa `${Number(thickness.toFixed(2))}`, VD "1.5", "2") */
export type SheetSizeOverridesByThicknessMap = Record<
  string,
  { sheetWidth: number; sheetLength: number }
>;

/** Vị trí khóa bố trí tay của 1 phôi trên tấm tôn sau khi lưu Chỉnh sửa 2D */
export interface ManualPartPlacementOverride {
  uid: string;
  /** Chữ ký kích thước gốc (W×H mm) để tự hủy khóa an toàn nếu phôi bị đổi quy cách */
  partSignature?: string;
  x: number;
  y: number;
  /** Góc xoay CCW bất kỳ trong [0, 360) chính xác tới 0.1° (khóa nguyên ở bội 90°) */
  rotationDeg: number;
}

/** Một tấm tôn đã khóa bố trí tay độc lập trong nhóm độ dày */
export interface ManualLockedSheetOverride {
  groupIndex: number;
  sheetWidth: number;
  sheetLength: number;
  placements: ManualPartPlacementOverride[];
}

/** Tập tấm khóa bố trí tay theo từng nhóm độ dày */
export interface ManualThicknessLayoutOverride {
  sheetWidth: number;
  sheetLength: number;
  sheets: ManualLockedSheetOverride[];
}

/** Bản đồ bố trí tay theo khóa độ dày (`${Number(thickness.toFixed(2))}`) */
export type ManualSheetLayoutsByThicknessMap = Record<string, ManualThicknessLayoutOverride>;

/** Điểm đánh dấu Gap giữ phôi (mối nối 0.8 mm) cho thanh hẹp đặt đứng dọc trục Y */
export interface CncGapMarker {
  x: number;
  y: number;
  /** Bề rộng mối giữ chưa cắt (mm), chuẩn 0.8 mm */
  gapMm: number;
  axis: 'vertical';
  partUid?: string;
}

export interface NestingSheetConfig {
  /** Bề rộng khổ tôn (trục Y, mm), mặc định 1250 */
  sheetWidth: number;
  /** Chiều dài khổ tôn (trục X, mm), mặc định 3200 */
  sheetLength: number;
  /** Lưu ngầm bề rộng khổ tấm rời đang chọn (cho nhóm t > 1.5 mm khi người dùng chọn khổ cuộn) */
  flatSheetWidth?: number;
  /** Lưu ngầm chiều dài khổ tấm rời đang chọn (cho nhóm t > 1.5 mm khi người dùng chọn khổ cuộn) */
  flatSheetLength?: number;
  /** Lưu ngầm bề rộng khổ tôn cuộn đang cài đặt (cho nhóm t <= 1.5 mm, mặc định 1200 mm) */
  coilSheetWidth?: number;
  /** Ghi đè khổ tôn thủ công theo từng nhóm độ dày (khóa `${Number(thickness.toFixed(2))}`); nhóm chưa ghi đè giữ mặc định tự tách */
  sheetSizeOverridesByThickness?: SheetSizeOverridesByThicknessMap;
  /** Lề 4 mép tấm tôn (mm), mặc định 3 */
  margin: number;
  /** Khe hở giữa các phôi (mm), mặc định 3 */
  gap: number;
  /** Chế độ cắt liền đường Co-Edge (khe 0 mm cho thanh thẳng, khử trùng đoạn biên chung trong DXF) */
  coEdge: boolean;
  /** Chế độ xoay phôi Bích V/U (tương thích ngược: true => 'smart', false => '0') */
  smartRotate: boolean;
  /** Chế độ xoay phôi chi tiết: '0' | '90' | '0-90' | 'smart' */
  rotationMode?: NestingRotationMode;
  /** Ghi đè chế độ xoay riêng từng tấm (khóa `${thickness}:${groupIndex}`); tấm không có khóa dùng `rotationMode` chung */
  sheetOrientationOverrides?: SheetOrientationOverridesMap;
  /** Khóa bố trí tay độc lập từng tấm sau khi lưu Chỉnh sửa 2D (theo khóa độ dày) */
  manualSheetLayouts?: ManualSheetLayoutsByThicknessMap;
  /** Hướng xếp tấm tôn: 'left-to-right' (mặc định) hoặc 'bottom-to-top' (dồn cột giữ phôi thừa bên phải) */
  packDirection?: NestingPackDirection;
  /** Công tắc khắc số laser MARK vào layer MARK trong DXF (mặc định TẮT, độc lập hoàn toàn với PDF!) */
  laserMarkEnabled: boolean;
  /** Bật/tắt đường cắt khoanh tách tôn thừa thông minh (mặc định BẬT) */
  remnantCutEnabled?: boolean;
  /** Ngưỡng cạnh ngắn tối thiểu của mảng tôn thừa tái sử dụng (mm, mặc định 100) */
  remnantMinShortMm?: number;
  /** Ngưỡng cạnh dài tối thiểu của mảng tôn thừa tái sử dụng (mm, mặc định 500) */
  remnantMinLongMm?: number;
}

/** Một mảng tôn thừa chữ nhật đạt ngưỡng tái sử dụng trên tấm tôn */
export interface RemnantRect2D {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  areaMm2: number;
  kind: 'right-main' | 'top-corner' | 'step-pocket';
}

/** Một đường cắt thẳng khoanh tách tôn thừa (tuyệt đối không đè 4 mép ngoài tấm tôn) */
export interface RemnantCutLine2D {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: 'main-y' | 'branch-vertical' | 'branch-horizontal';
}

/** Kế hoạch khoanh tách tôn thừa của 1 tấm tôn (đồng bộ DXF, NestingViewport & PDF) */
export interface SheetRemnantPlan {
  enabled: boolean;
  mainCutX: number | null;
  remnants: RemnantRect2D[];
  cutLines: RemnantCutLine2D[];
  totalRemnantAreaMm2: number;
}

/** Một bước trong trình tự cắt laser CNC để hiển thị trực quan trên Xem trước */
export interface CutPathStep {
  stepIndex: number;
  stage:
    | 'hole'
    | 'part-inner'
    | 'part-divider'
    | 'y-release'
    | 'part-standalone'
    | 'remnant-main'
    | 'remnant-branch';
  start: { x: number; y: number };
  end: { x: number; y: number };
  lengthMm: number;
  rapidFromPrevMm: number;
  isClosed: boolean;
  label?: string;
}

export interface NestedPartPlacement {
  uid: string;
  sourceItemId: string;
  sourceLsx: string;
  sourceItemNo: string;
  flangeType: Phase1FlangeId;
  partLabel: string;
  /** Mã khắc laser MARK (chỉ có khi laserMarkEnabled = true & không phải Tai treo) */
  markText?: string;
  /** Nhãn số mục in trên PDF Trải tấm (luôn hiển thị độc lập với cờ MARK DXF) */
  pdfLabel: string;
  /** Tọa độ đặt nhãn số mục trên tấm tôn (mm, Y hướng lên) tránh đè lỗ đột */
  pdfLabelPos: { x: number; y: number };
  /** Bán kính vùng trống an toàn xung quanh pdfLabelPos (mm) để tự co cỡ chữ PDF */
  pdfLabelClearRadius?: number;
  /** Tọa độ góc dưới-trái trên tấm tôn (mm) */
  x: number;
  y: number;
  /** Góc xoay đã áp dụng (độ CCW) */
  rotationDeg: number;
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
  thickness: number;
  sheetLength: number;
  sheetWidth: number;
  /** true nếu tấm thuộc nhóm Tôn cuộn (t <= 1.5 mm); false nếu thuộc Tôn tấm rời (t > 1.5 mm) */
  isCoilMode?: boolean;
  /** Chiều dài cắt thực X_end trên tấm (mm) */
  effectiveCutLengthMm?: number;
  /** Tỷ lệ tận dụng thực trên vùng cắt 0..X_end (0..100%) */
  effectiveUtilizationPct?: number;
  placements: NestedPartPlacement[];
  /** Tỷ lệ tận dụng diện tích tôn (0..100%; với Tôn cuộn là hiệu suất thực trên vùng cắt 0..X_end) */
  utilizationPct: number;
  usedAreaMm2: number;
  totalAreaMm2: number;
  /** Kế hoạch đường cắt & mảng tôn thừa đạt ngưỡng tái sử dụng */
  remnantPlan?: SheetRemnantPlan;
  /** Khóa định danh ổn định của tấm trong nhóm độ dày (`${thickness}:${groupIndex}`) */
  orientationKey?: string;
  /** Chế độ xoay thực tế đã áp dụng cho tấm này */
  effectiveRotationMode?: NestingRotationMode;
  /** true nếu tấm này đang dùng chế độ xoay riêng (ghi đè lên chế độ chung) */
  hasOrientationOverride?: boolean;
  /** true nếu tấm này đang khóa bố trí tay từ Chỉnh sửa 2D */
  isManualEdited?: boolean;
  /** true nếu đây là Tấm chờ đệm ở cuối nhóm độ dày đang mở trong Chỉnh sửa 2D (tự xóa khi lưu nếu 0 phôi) */
  isStagingSheet?: boolean;
}

export interface OversizePartAlert {
  itemId: string;
  lsx: string;
  itemNo: string;
  flangeType: Phase1FlangeId;
  partLabel: string;
  barLength: number;
  usableSheetLength: number;
  recommendedSplits: number;
}

export interface NestingGroupSummary {
  thickness: number;
  sheetCount: number;
  partCount: number;
  avgUtilizationPct: number;
  /** true nếu nhóm chạy theo chế độ Tôn cuộn (t <= 1.5 mm) */
  isCoilMode?: boolean;
  /** Bề rộng khổ tôn thực tế áp dụng cho nhóm này (mm) */
  sheetWidth?: number;
  /** Chiều dài khổ tôn thực tế áp dụng cho nhóm này (mm) */
  sheetLength?: number;
  /** Tổng chiều dài cuộn tiêu thụ sum(X_end) (mm) của nhóm Tôn cuộn */
  totalCoilLengthMm?: number;
}

export interface NestingResult {
  config: NestingSheetConfig;
  sheets: NestedSheet[];
  groupSummaries: NestingGroupSummary[];
  oversizeAlerts: OversizePartAlert[];
  totalPartsPlaced: number;
}

// ============================================================================
// LỊCH SỬ VẼ OFFLINE (.json — Kiểu B chọn thư mục PC + fallback IndexedDB)
// ============================================================================

export type HistorySaveSource = 'pdf-single' | 'pdf-batch' | 'pdf-nesting' | 'manual' | 'import';
export type HistoryStorageBackend = 'pc-folder' | 'indexeddb';
export type HistoryPermissionState =
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'unsupported'
  | 'unconfigured';

export interface DrawingHistorySummary {
  itemCount: number;
  totalQuantity: number;
  productLabels: string[];
  lsxList: string[];
}

export interface DrawingHistoryRecord {
  schemaVersion: 1;
  recordKey: string;
  fileName: string;
  lsx: string;
  createdAt: string;
  updatedAt: string;
  /** Ngày lưu theo giờ địa phương YYYY-MM-DD (phục vụ lọc & đồng bộ Google Sheet) */
  savedDate: string;
  saveSource: HistorySaveSource;
  note?: string;
  summary: DrawingHistorySummary;
  exportSnapshot?: {
    pdfOptions?: PdfExportOptions;
    nestingConfig?: NestingSheetConfig;
  };
  /** Lưu nguyên vẹn 100% thông số từng mục (vMaterial, moduleSplit, customEdgeHoles, Bích U, Tai Treo...) */
  items: BatchFlangeItem[];
  /** Metadata sẵn sàng cho tính năng đồng bộ Google Sheet về sau */
  sheetSync?: {
    syncedAt: string | null;
    sheetRowId?: string | null;
  };
}

export interface HistoryStorageStatus {
  fsApiSupported: boolean;
  activeBackend: HistoryStorageBackend;
  hasConfiguredFolder: boolean;
  folderName: string | null;
  permission: HistoryPermissionState;
}

export type HistorySaveOutcome =
  | {
      status: 'saved';
      record: DrawingHistoryRecord;
      backend: HistoryStorageBackend;
      locationLabel: string;
      fellBackFromPcFolder?: boolean;
    }
  | {
      status: 'conflict';
      fileName: string;
      lsx: string;
      backend: HistoryStorageBackend;
      locationLabel: string;
      existingRecord: DrawingHistoryRecord | null;
      suggestedRenameLsx: string;
      fellBackFromPcFolder?: boolean;
    }
  | {
      status: 'error';
      error: string;
    };

// ============================================================================
// MẪU HAY DÙNG (Lưu quy cách kỹ thuật không kèm L×W / D_in / SL / Số mục / LSX)
// ============================================================================

export type TemplateRectSpec = Omit<BichVParams, 'L' | 'W'> | Omit<BichUParams, 'L' | 'W'>;
export type TemplateBarSpec = Omit<ThanhVUParams, 'L'>;
export type TemplateCircularSpec = Omit<VanhVTronParams, 'dIn' | 'bcd'>;
export type TemplateTaiSpec = TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;

export type TemplateSpecParams =
  | TemplateRectSpec
  | TemplateBarSpec
  | TemplateCircularSpec
  | TemplateTaiSpec;

export type TemplateSpecWarningCode =
  | 'fixed-free-holes'
  | 'uneven-module-split'
  | 'fixed-free-notches';

export interface DrawingTemplateRecord {
  schemaVersion: 1;
  templateKey: string;
  fileName: string;
  name: string;
  category: string;
  pinned: boolean;
  note?: string;
  flangeType: Phase1FlangeId;
  vMaterial?: VMaterial;
  spec: TemplateSpecParams;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string | null;
}

export type TemplateSaveOutcome =
  | {
      status: 'saved';
      record: DrawingTemplateRecord;
      backend: HistoryStorageBackend;
      locationLabel: string;
      fellBackFromPcFolder?: boolean;
    }
  | {
      status: 'conflict';
      fileName: string;
      name: string;
      backend: HistoryStorageBackend;
      locationLabel: string;
      existingTemplate: DrawingTemplateRecord | null;
      suggestedRename: string;
      fellBackFromPcFolder?: boolean;
    }
  | {
      status: 'error';
      error: string;
    };

export interface TemplateQuickBatchRow {
  rowId: string;
  itemNo: string;
  L: number | null;
  W: number | null;
  dIn: number | null;
  taiL1: number | null;
  taiL2: number | null;
  taiL3: number | null;
  quantity: number;
  note: string;
}

