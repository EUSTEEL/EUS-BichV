/**
 * Logic thuần (không phụ thuộc React/DOM) cho thao tác trên danh sách Vẽ Hàng Loạt:
 * 1. Nhân bản thành nhánh (+ Nhánh): 5 -> 5.1 -> 5.2 -> 5.3 (giữ nguyên số gốc 5, chèn đúng thứ tự).
 * 2. Sửa hàng loạt (applyBulkEditPatch): chỉ áp dụng các trường được tích chọn, giữ nguyên 100%
 *    trường không chọn (Số mục, L×W, D_in, SL...) và bỏ qua an toàn trường không tương thích họ sản phẩm.
 */

import { isVMaterialFlangeType } from './drawingWizard';
import {
  DEFAULT_BEND_NOTCH,
  isRectFlangeId,
  isStandaloneBarId,
  isV80x30Spec,
} from './thicknessGeometry';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  ConnectionMode,
  CustomEdgeHoleOverride,
  DuctType,
  FlangeOrientation,
  HoleSpec,
  OuterBarMode,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
  VanhVTronParams,
  VMaterial,
} from './types';

// ============================================================================
// 1. + NHÁNH (CHO MỤC 2 ĐẦU / 3 ĐẦU / CHÂN RẼ)
// ============================================================================

/**
 * Tách gốc số mục trước hậu tố nhánh `.k`:
 * - '5'   -> '5'
 * - '5.1' -> '5'
 * - 'A12.2' -> 'A12'
 * - ''    -> fallbackBase (mặc định '1')
 */
export function extractBranchRoot(itemNo: string, fallbackBase = '1'): string {
  const trimmed = itemNo.trim();
  if (!trimmed) {
    return fallbackBase.trim() || '1';
  }
  const match = trimmed.match(/^(.+)\.\d+$/);
  if (match && match[1].trim()) {
    return match[1].trim();
  }
  return trimmed;
}

/**
 * Tìm số nhánh kế tiếp chưa trùng dạng `<root>.<k>` (k >= 1):
 * VD: ['5'] -> '5.1'; ['5', '5.1'] -> '5.2'; ['5', '5.1', '5.3'] -> '5.2'.
 */
export function computeNextBranchItemNo(
  sourceItemNo: string,
  existingItemNos: readonly string[],
  fallbackBase = '1',
): string {
  const root = extractBranchRoot(sourceItemNo, fallbackBase);
  const used = new Set(existingItemNos.map((no) => no.trim().toLowerCase()));
  let k = 1;
  while (used.has(`${root}.${k}`.toLowerCase())) {
    k += 1;
  }
  return `${root}.${k}`;
}

/**
 * Tìm vị trí chèn nhánh mới ngay dưới cụm nhánh liên tiếp của dòng gốc,
 * để khi bấm `+ Nhánh` liên tiếp trên dòng `5`, danh sách giữ đúng thứ tự `5 -> 5.1 -> 5.2 -> 5.3`.
 */
export function findBranchInsertIndex(
  itemNos: readonly string[],
  sourceIndex: number,
  fallbackBase = '1',
  lsxList?: readonly string[],
): number {
  const root = extractBranchRoot(itemNos[sourceIndex] ?? '', fallbackBase);
  const prefix = `${root}.`.toLowerCase();
  const srcLsx = lsxList ? (lsxList[sourceIndex] ?? '').trim() : null;

  let insertAt = sourceIndex + 1;
  while (insertAt < itemNos.length) {
    if (lsxList && (lsxList[insertAt] ?? '').trim() !== srcLsx) {
      break;
    }
    const cand = (itemNos[insertAt] ?? '').trim().toLowerCase();
    if (cand.startsWith(prefix) && /^\d+$/.test(cand.slice(prefix.length))) {
      insertAt += 1;
    } else {
      break;
    }
  }
  return insertAt;
}

/**
 * Nhân bản nguyên quy cách & SL của 1 mục trong Vẽ Hàng Loạt thành nhánh kế tiếp
 * ngay dưới dòng gốc, tuyệt đối không thay đổi số mục gốc.
 */
export function cloneItemAsBranch(
  items: readonly BatchFlangeItem[],
  sourceId: string,
  makeNewId: () => string,
): { nextItems: BatchFlangeItem[]; createdItem: BatchFlangeItem; insertIndex: number } | null {
  const sourceIndex = items.findIndex((it) => it.id === sourceId);
  if (sourceIndex < 0) return null;

  const src = items[sourceIndex];
  const srcLsx = (src.meta.lsx ?? '').trim();
  const fallbackBase = String(sourceIndex + 1);
  const sameLsxNos = items
    .filter((it) => (it.meta.lsx ?? '').trim() === srcLsx)
    .map((it) => it.meta.itemNo);

  const nextItemNo = computeNextBranchItemNo(src.meta.itemNo, sameLsxNos, fallbackBase);
  const insertIndex = findBranchInsertIndex(
    items.map((it) => it.meta.itemNo),
    sourceIndex,
    fallbackBase,
    items.map((it) => it.meta.lsx ?? ''),
  );

  const createdItem: BatchFlangeItem = {
    id: makeNewId(),
    flangeType: src.flangeType,
    meta: {
      ...src.meta,
      lsx: srcLsx,
      itemNo: nextItemNo,
    },
    params: structuredClone(src.params),
  };

  const nextItems = [
    ...items.slice(0, insertIndex),
    createdItem,
    ...items.slice(insertIndex),
  ];

  return { nextItems, createdItem, insertIndex };
}

// ============================================================================
// 2. SỬA HÀNG LOẠT (BULK EDIT) — CHỈ ÁP TRƯỜNG ĐÃ TÍCH, AN TOÀN ĐA HỌ SẢN PHẨM
// ============================================================================

export interface BulkEditPatch {
  /** Gán Mã LSX (mọi họ) */
  lsx?: string;
  /** Gán Độ Dày mm (mọi họ) */
  thickness?: number;
  /** Gán Vật Liệu V (chỉ nhóm Bích V & Vành V tròn) */
  vMaterial?: VMaterial;
  /** Gán Chiều quay (chỉ Bích vuông: V3/V4/V5, V8, V tùy chọn, Bích U) */
  orientation?: FlangeOrientation;
  /** Gán Hệ bích (chỉ Bích V chuẩn & Bích V tùy chọn) */
  ductType?: DuctType;
  /** Gán quy cách V3/V4/V5 (chỉ Bích V chuẩn) */
  standardWingPreset?: 'v3' | 'v4' | 'v5';
  /** Gán thông số Bích U (chỉ Bích U: cánh A×B, gờ bẻ G, Hở/Kín 4 góc ngoài) */
  uSpec?: {
    wingA?: number;
    wingB?: number;
    lipG?: number;
    closedCorners?: boolean;
  };
  /** Bật/tắt Đột Lỗ (mọi họ) */
  holesEnabled?: boolean;
  /** Gán loại lỗ đột thân (mọi họ; đồng bộ lỗ góc với Bích vuông nếu không bật lỗ góc riêng) */
  holeSpec?: HoleSpec;
  /** Gán kiểu chia lỗ (chỉ Bích vuông) */
  rectHoleDistribution?: {
    mode: 'standard' | 'custom' | 'center-out';
    customStep: number | null;
    edgeMin: number | null;
    edgeMax: number | null;
  };
  /** Gán Lỗ tùy chọn (chỉ Bích vuông) */
  rectSpecialHoles?: {
    skipCornerHoles: boolean;
    independentCornerHoles: boolean;
    cornerHole?: HoleSpec;
    centerOne: boolean;
    cornerHolesOnly: boolean;
  };
  /** Gán Vị trí tim lỗ cách mép ngoài (mm) hoặc null = mặc định (chỉ Bích vuông) */
  holeEdgeOffset?: number | null;
  /** Gán Cạnh phủ (chỉ Bích vuông) */
  outerBarMode?: OuterBarMode;
  /** Gán Gia Công Hàn / Tán đinh (chỉ Bích vuông) */
  rivet?: {
    mode: ConnectionMode;
    diameter?: number;
  };
  /** Bật/tắt Khấu Chấn (chỉ Bích vuông) */
  bendNotchEnabled?: boolean;
  /** Chia mảnh chiều L đều (chỉ Bích vuông) */
  moduleSplitLCount?: number;
  /** Chia mảnh Lego (chỉ Vành V tròn) */
  circularSegments?: 1 | 2 | 3 | 4;
  /** Ghi chú: thay thế hoặc nối thêm (mọi họ) */
  note?: {
    mode: 'replace' | 'append';
    text: string;
  };
}

export interface BulkEditApplyResult {
  nextItems: BatchFlangeItem[];
  updatedCount: number;
  skippedIncompatibleCount: number;
  conflictWarnings: string[];
}

const STANDARD_WING_MAP: Record<'v3' | 'v4' | 'v5', { a: number; b: number }> = {
  v3: { a: 30, b: 30 },
  v4: { a: 40, b: 40 },
  v5: { a: 50, b: 50 },
};

/**
 * Áp dụng `BulkEditPatch` lên tập `targetIds`:
 * - Tuyệt đối không sửa `itemNo`, `L`, `W`, `dIn`, `quantity`.
 * - Trường không tương thích họ sản phẩm được bỏ qua an toàn, không gây hỏng kiểu dữ liệu.
 * - Phát hiện và báo cảnh báo xung đột kỹ thuật (VD: EI-120 với V3, tim lỗ vượt cánh B mới).
 */
export function applyBulkEditPatch(
  items: readonly BatchFlangeItem[],
  targetIds: readonly string[],
  patch: BulkEditPatch,
): BulkEditApplyResult {
  const idSet = new Set(targetIds);
  let updatedCount = 0;
  let skippedIncompatibleCount = 0;
  const conflictWarnings: string[] = [];

  const nextItems = items.map((item) => {
    if (!idSet.has(item.id)) return item;

    let touched = false;
    let wingBChanged = false;
    const nextMeta = { ...item.meta };
    const nextParams = structuredClone(item.params);
    const itemLabel = item.meta.itemNo?.trim()
      ? `Mục ${item.meta.itemNo.trim()}`
      : 'Mục chưa đánh số';

    const isRect = isRectFlangeId(item.flangeType);
    const isBar = isStandaloneBarId(item.flangeType);
    const supportsRectHoles = isRect || isBar;
    const isCirc = item.flangeType === 'vanh-v-tron';
    const isU = item.flangeType === 'bich-u-vuong';
    const isStdV = item.flangeType === 'bich-v-vuong';
    const supportsDuct = item.flangeType === 'bich-v-vuong' || item.flangeType === 'bich-v-tuy-chon';

    // 1. Mã LSX (mọi họ)
    if (patch.lsx !== undefined) {
      nextMeta.lsx = patch.lsx.trim();
      touched = true;
    }

    // 2. Độ Dày (mọi họ)
    if (patch.thickness !== undefined && Number.isFinite(patch.thickness) && patch.thickness > 0) {
      nextParams.thickness = patch.thickness;
      touched = true;
    }

    // 3. Vật Liệu V (nhóm Bích V, Vành V tròn & Thanh V rời — ẩn với Thanh U)
    if (patch.vMaterial !== undefined && isVMaterialFlangeType(item.flangeType, item.params)) {
      nextMeta.vMaterial = patch.vMaterial === 'default' ? undefined : patch.vMaterial;
      touched = true;
    }

    // 4. Chiều quay (chỉ Bích vuông)
    if (patch.orientation !== undefined && isRect) {
      (nextParams as BichVParams).orientation = patch.orientation;
      touched = true;
    }

    // 5. Hệ bích (chỉ Bích V chuẩn & Bích V tùy chọn)
    if (patch.ductType !== undefined && supportsDuct) {
      (nextParams as BichVParams).ductType = patch.ductType;
      touched = true;
    }

    // 6. Quy cách cánh V3/V4/V5 (chỉ Bích V chuẩn)
    if (patch.standardWingPreset !== undefined && isStdV) {
      const dims = STANDARD_WING_MAP[patch.standardWingPreset];
      const vp = nextParams as BichVParams;
      if (vp.wingB !== dims.b) wingBChanged = true;
      vp.wingA = dims.a;
      vp.wingB = dims.b;
      touched = true;
    }

    // 7. Quy cách Bích U: Cánh A×B, Gờ bẻ G, Hở/Kín 4 góc ngoài (chỉ Bích U)
    if (patch.uSpec !== undefined && isU) {
      const up = nextParams as BichUParams;
      let uTouched = false;
      if (patch.uSpec.wingA !== undefined && Number.isFinite(patch.uSpec.wingA) && patch.uSpec.wingA >= 15) {
        up.wingA = patch.uSpec.wingA;
        uTouched = true;
      }
      if (patch.uSpec.wingB !== undefined && Number.isFinite(patch.uSpec.wingB) && patch.uSpec.wingB >= 15) {
        if (up.wingB !== patch.uSpec.wingB) wingBChanged = true;
        up.wingB = patch.uSpec.wingB;
        uTouched = true;
      }
      if (patch.uSpec.lipG !== undefined && Number.isFinite(patch.uSpec.lipG) && patch.uSpec.lipG >= 4) {
        up.lipG = patch.uSpec.lipG;
        uTouched = true;
      }
      if (patch.uSpec.closedCorners !== undefined) {
        up.closedCorners = patch.uSpec.closedCorners;
        uTouched = true;
      }
      if (uTouched) touched = true;
    }

    // 8. Đột Lỗ bật/tắt (mọi họ)
    if (patch.holesEnabled !== undefined) {
      if (supportsRectHoles) {
        const rp = nextParams as BichVParams | ThanhVUParams;
        rp.holes.enabled = patch.holesEnabled;
        if (!patch.holesEnabled) {
          // A4: Tắt đột lỗ hàng loạt -> xóa luôn ghi đè riêng từng cạnh tránh bật lại ngoài ý muốn
          rp.holes.customEdgeHoles = undefined;
        }
      } else if (isCirc) {
        (nextParams as VanhVTronParams).holesEnabled = patch.holesEnabled;
      } else {
        (nextParams as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams).holesEnabled =
          patch.holesEnabled;
      }
      touched = true;
    }

    // 9. Loại lỗ đột thân (mọi họ)
    if (patch.holeSpec !== undefined) {
      const clonedSpec: HoleSpec = { ...patch.holeSpec };
      if (supportsRectHoles) {
        const rp = nextParams as BichVParams | ThanhVUParams;
        if (patch.holesEnabled === undefined) {
          rp.holes.enabled = true;
        }
        rp.holes.bodyHole = { ...rp.holes.bodyHole, ...clonedSpec };
        if (!rp.holes.independentCornerHoles) {
          rp.holes.cornerHole = { ...rp.holes.bodyHole };
        }
        // A4: Đồng bộ cỡ lỗ xuống các cạnh đang ghi đè riêng (nếu không sắp bị xóa ở bước 10/11)
        if (
          rp.holes.customEdgeHoles &&
          patch.holesEnabled !== false &&
          patch.rectHoleDistribution === undefined &&
          patch.rectSpecialHoles === undefined
        ) {
          for (const key of Object.keys(rp.holes.customEdgeHoles) as Array<
            keyof typeof rp.holes.customEdgeHoles
          >) {
            const ov: CustomEdgeHoleOverride | undefined = rp.holes.customEdgeHoles[key];
            if (!ov) continue;
            if (ov.mode === 'rule' && ov.rule) {
              ov.rule.bodyHole = { ...ov.rule.bodyHole, ...clonedSpec };
              if (!ov.rule.independentCornerHoles) {
                ov.rule.cornerHole = { ...ov.rule.bodyHole };
              }
            } else if (ov.mode === 'free' && ov.freeHoles) {
              ov.freeHoles = ov.freeHoles.map((fh) => ({
                ...fh,
                spec: { ...fh.spec, ...clonedSpec },
              }));
            }
          }
        }
      } else if (isCirc) {
        const cp = nextParams as VanhVTronParams;
        if (patch.holesEnabled === undefined) {
          cp.holesEnabled = true;
        }
        cp.holeSpec = { ...cp.holeSpec, ...clonedSpec };
      } else {
        const tp = nextParams as TaiTreoVParams | TaiTreoUParams | TaiTreoTuyChonParams;
        if (patch.holesEnabled === undefined) {
          tp.holesEnabled = true;
        }
        tp.holeSpec = { ...tp.holeSpec, ...clonedSpec };
      }
      touched = true;
    }

    // 10. Kiểu chia lỗ (Bích vuông & Thanh V/U rời)
    if (patch.rectHoleDistribution !== undefined && supportsRectHoles) {
      const rp = nextParams as BichVParams | ThanhVUParams;
      if (patch.holesEnabled === undefined) {
        rp.holes.enabled = true;
      }
      rp.holes.cornerHolesOnly = false;
      rp.holes.mode = patch.rectHoleDistribution.mode;
      rp.holes.customStep = patch.rectHoleDistribution.customStep;
      rp.holes.edgeMin = patch.rectHoleDistribution.edgeMin;
      rp.holes.edgeMax = patch.rectHoleDistribution.edgeMax;
      // A4: Ghi đè kiểu chia lỗ toàn bích -> xóa cấu hình ghi đè cũ từng cạnh để đồng bộ
      rp.holes.customEdgeHoles = undefined;
      touched = true;
    }

    // 11. Lỗ tùy chọn (Bích vuông & Thanh V/U rời)
    if (patch.rectSpecialHoles !== undefined && supportsRectHoles) {
      const rp = nextParams as BichVParams | ThanhVUParams;
      const sp = patch.rectSpecialHoles;
      if (patch.holesEnabled === undefined) {
        rp.holes.enabled = true;
      }
      if (sp.cornerHolesOnly && patch.rectHoleDistribution !== undefined) {
        conflictWarnings.push(
          `${itemLabel}: "Chỉ có lỗ góc" đã ghi đè cấu hình "Kiểu chia lỗ".`,
        );
      }
      if (sp.cornerHolesOnly) {
        rp.holes.cornerHolesOnly = true;
        rp.holes.skipCornerHoles = false;
        rp.holes.independentCornerHoles = false;
        rp.holes.customEdgeHoles = undefined;
        rp.holes.cornerHole = { ...rp.holes.bodyHole };
        if (rp.holes.mode === 'center-one') {
          rp.holes.mode = 'standard';
        }
      } else {
        rp.holes.cornerHolesOnly = false;
        rp.holes.skipCornerHoles = sp.skipCornerHoles;
        rp.holes.independentCornerHoles = sp.independentCornerHoles;
        rp.holes.customEdgeHoles = undefined;
        if (sp.independentCornerHoles && sp.cornerHole) {
          rp.holes.cornerHole = { ...rp.holes.cornerHole, ...sp.cornerHole };
        } else if (!sp.independentCornerHoles) {
          rp.holes.cornerHole = { ...rp.holes.bodyHole };
        }
        if (sp.centerOne) {
          rp.holes.mode = 'center-one';
        } else if (rp.holes.mode === 'center-one') {
          rp.holes.mode = 'standard';
        }
      }
      touched = true;
    }

    // 12. Vị trí tim lỗ (Bích vuông & Thanh V/U rời)
    if (patch.holeEdgeOffset !== undefined && supportsRectHoles) {
      const rp = nextParams as BichVParams | ThanhVUParams;
      rp.holeEdgeOffset = patch.holeEdgeOffset;
      if (
        patch.holeEdgeOffset !== null &&
        (patch.holeEdgeOffset <= 2 || patch.holeEdgeOffset >= rp.wingB - 2)
      ) {
        conflictWarnings.push(
          `${itemLabel}: Tim lỗ (${patch.holeEdgeOffset} mm) vượt biên cánh lỗ B=${rp.wingB} mm (cần trong khoảng 2..${rp.wingB - 2} mm).`,
        );
      }
      touched = true;
    } else if (wingBChanged && isRect) {
      // A2: Khi thu nhỏ cánh B hàng loạt mà tim lỗ cũ vượt biên -> tự đặt về mặc định + cảnh báo
      const rp = nextParams as BichVParams;
      if (
        rp.holeEdgeOffset !== null &&
        (rp.holeEdgeOffset <= 2 || rp.holeEdgeOffset >= rp.wingB - 2)
      ) {
        const oldOffset = rp.holeEdgeOffset;
        rp.holeEdgeOffset = null;
        conflictWarnings.push(
          `${itemLabel}: Tim lỗ cũ (${oldOffset} mm) vượt biên cánh B=${rp.wingB} mm — đã tự đặt về mặc định.`,
        );
      }
    }

    // A8: Cảnh báo xung đột EI-120 Quay Ngoài khi cánh không phải V40×40 / V50×50 (trừ V80×30)
    if (
      supportsDuct &&
      (patch.ductType !== undefined ||
        patch.orientation !== undefined ||
        patch.standardWingPreset !== undefined)
    ) {
      const vp = nextParams as BichVParams;
      if (
        vp.orientation === 'outward' &&
        vp.ductType === 'EI-120' &&
        !isV80x30Spec(vp.wingA, vp.wingB)
      ) {
        const validEi120 =
          (vp.wingA === 40 && vp.wingB === 40) || (vp.wingA === 50 && vp.wingB === 50);
        if (!validEi120) {
          conflictWarnings.push(
            `${itemLabel}: EI-120 Quay Ngoài yêu cầu V40×40 hoặc V50×50 (hiện đang là V${vp.wingA}×${vp.wingB}).`,
          );
        }
      }
    }

    // 13. Cạnh phủ (chỉ Bích vuông)
    if (patch.outerBarMode !== undefined && isRect) {
      const rp = nextParams as BichVParams;
      rp.outerBarMode = patch.outerBarMode;
      rp.swapOuterBars = false;
      touched = true;
    }

    // 14. Gia Công Hàn / Tán đinh (Bích vuông & Thanh V/U rời)
    if (patch.rivet !== undefined && supportsRectHoles) {
      const rp = nextParams as BichVParams | ThanhVUParams;
      rp.rivet = {
        ...rp.rivet,
        mode: patch.rivet.mode,
        ...(patch.rivet.diameter !== undefined && Number.isFinite(patch.rivet.diameter) && patch.rivet.diameter >= 2
          ? { diameter: patch.rivet.diameter }
          : {}),
      };
      touched = true;
    }

    // 15. Khấu Chấn (Bích vuông & Thanh V/U rời)
    if (patch.bendNotchEnabled !== undefined && supportsRectHoles) {
      const rp = nextParams as BichVParams | ThanhVUParams;
      rp.bendNotch = {
        ...(rp.bendNotch ?? DEFAULT_BEND_NOTCH),
        enabled: patch.bendNotchEnabled,
      };
      touched = true;
    }

    // 16. Chia mảnh chiều L đều (chỉ Bích vuông)
    if (patch.moduleSplitLCount !== undefined && isRect) {
      const rp = nextParams as BichVParams;
      const cnt = Math.max(1, Math.min(4, Math.round(patch.moduleSplitLCount)));
      rp.moduleSplit = {
        ...(rp.moduleSplit ?? {
          count: 1,
          customLengths: [],
          countW: 1,
          customLengthsW: [],
        }),
        count: cnt,
        customLengths: [],
      };
      touched = true;
    }

    // 17. Chia mảnh Lego (chỉ Vành V tròn)
    if (patch.circularSegments !== undefined && isCirc) {
      (nextParams as VanhVTronParams).segments = patch.circularSegments;
      touched = true;
    }

    // 18. Ghi chú (mọi họ)
    if (patch.note !== undefined) {
      const cleanText = patch.note.text.trim();
      if (patch.note.mode === 'replace') {
        nextMeta.note = cleanText;
      } else if (cleanText) {
        const cur = (nextMeta.note ?? '').trim();
        nextMeta.note = cur ? `${cur} · ${cleanText}` : cleanText;
      }
      touched = true;
    }

    if (!touched) {
      skippedIncompatibleCount += 1;
      return item;
    }

    updatedCount += 1;
    return {
      ...item,
      meta: nextMeta,
      params: nextParams,
    };
  });

  return { nextItems, updatedCount, skippedIncompatibleCount, conflictWarnings };
}
