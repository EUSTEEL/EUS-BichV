import {
  createDefaultRectBoltConfig,
  DEFAULT_OVAL_HOLE,
} from '../core/holeDistribution';
import {
  DEFAULT_BEND_NOTCH,
  DEFAULT_MARK_CONFIG,
  DEFAULT_MODULE_SPLIT,
} from '../core/thicknessGeometry';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  DuctType,
  FlangeOrientation,
  Phase1FlangeId,
  VanhVTronParams,
} from '../core/types';

export interface ParsedPasteResult {
  items: BatchFlangeItem[];
  errors: string[];
}

function makeItemId(): string {
  return `item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeStr(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function parseFlangeType(raw: string): Phase1FlangeId {
  const n = normalizeStr(raw);
  if (n.includes('tron') || n.includes('vanh') || n.includes('lego') || n === 'o') {
    return 'vanh-v-tron';
  }
  if (n.includes('bich u') || n === 'u' || n.startsWith('u')) {
    return 'bich-u-vuong';
  }
  return 'bich-v-vuong';
}

function parseDuctType(raw: string): DuctType {
  const n = normalizeStr(raw).replace(/\s+/g, '');
  if (n.includes('120')) return 'EI-120';
  if (n.includes('60')) return 'EI-60';
  if (n.includes('45')) return 'EI-45';
  if (n.includes('30')) return 'EI-30';
  return 'normal';
}

function parseOrientation(raw: string): FlangeOrientation {
  const n = normalizeStr(raw);
  if (n.includes('ngoai') || n.includes('out')) return 'outward';
  return 'inward';
}

function parseWingSpec(raw: string): { wingA: number; wingB: number; lipG?: number } {
  const nums = raw.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  if (nums.length >= 3) {
    return { wingA: nums[0], wingB: nums[1], lipG: nums[2] };
  }
  if (nums.length >= 2) {
    // Quy ước xưởng V80x30: cánh ôm A = 30, cánh lỗ B = 80
    if (nums[0] === 80 && nums[1] === 30) {
      return { wingA: 30, wingB: 80 };
    }
    return { wingA: nums[0], wingB: nums[1] };
  }
  if (nums.length === 1 && nums[0] >= 20) {
    return { wingA: nums[0], wingB: nums[0] };
  }
  return { wingA: 40, wingB: 40 };
}

function parseNum(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/,/g, '.').match(/-?\d+(\.\d+)?/);
  if (!cleaned) return fallback;
  const v = Number(cleaned[0]);
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Phân tích dữ liệu dán hàng loạt từ Excel / Google Sheets (phân cách TAB hoặc dấu chấm phẩy/phẩy).
 */
export function parseExcelPaste(rawText: string, startItemIndex = 1): ParsedPasteResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const items: BatchFlangeItem[] = [];
  const errors: string[] = [];

  lines.forEach((line, lineIdx) => {
    const cols = line.includes('\t')
      ? line.split('\t').map((c) => c.trim())
      : line.includes(';')
        ? line.split(';').map((c) => c.trim())
        : line.split(',').map((c) => c.trim());

    const firstNorm = normalizeStr(cols[0] ?? '');
    const secondNorm = normalizeStr(cols[1] ?? '');
    if (
      firstNorm.includes('muc') ||
      firstNorm.includes('stt') ||
      secondNorm.includes('loai') ||
      secondNorm.includes('kich thuoc')
    ) {
      return;
    }

    if (cols.length < 3) {
      errors.push(`Dòng ${lineIdx + 1}: cần tối thiểu 3 cột (Mục, Loại, Kích thước).`);
      return;
    }

    const itemNo = cols[0] ?? String(startItemIndex + items.length);
    const flangeType = parseFlangeType(cols[1] || 'V');

    const dimCombined = cols[2]?.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    let dim1: number;
    let dim2: number;
    let restOffset: number;

    if (dimCombined) {
      dim1 = Number(dimCombined[1]);
      dim2 = Number(dimCombined[2]);
      restOffset = 3;
    } else {
      dim1 = parseNum(cols[2], flangeType === 'vanh-v-tron' ? 500 : 1000);
      dim2 = parseNum(cols[3], flangeType === 'vanh-v-tron' ? 40 : 500);
      restOffset = 4;
    }

    const specCol = cols[restOffset] ?? '';
    const thicknessCol = cols[restOffset + 1];
    const ductCol = cols[restOffset + 2] ?? '';
    const orientCol = cols[restOffset + 3] ?? '';
    const qtyCol = cols[restOffset + 4];

    const thickness = Math.max(1, parseNum(thicknessCol, 2));
    const quantity = Math.max(1, Math.round(parseNum(qtyCol, 1)));

    if (flangeType === 'vanh-v-tron') {
      const segNum = parseNum(specCol, 3);
      const segments: 1 | 2 | 3 | 4 =
        segNum === 1 ? 1 : segNum === 2 ? 2 : segNum === 4 ? 4 : 3;
      const params: VanhVTronParams = {
        dIn: Math.max(50, dim1),
        rimWidth: Math.max(15, dim2),
        bcd: null,
        thickness,
        holesEnabled: true,
        holeCount: null,
        holeSpec: { ...DEFAULT_OVAL_HOLE },
        segments,
        legoTabWidth: null,
        legoTabDepth: null,
        legoClearance: 0.2,
        mark: { ...DEFAULT_MARK_CONFIG },
      };
      items.push({
        id: makeItemId(),
        flangeType,
        meta: { itemNo, quantity },
        params,
      });
      return;
    }

    const { wingA, wingB, lipG } = parseWingSpec(specCol);
    const ductType = parseDuctType(ductCol);
    const orientation = parseOrientation(orientCol);

    const baseV: BichVParams = {
      L: Math.max(80, dim1),
      W: Math.max(80, dim2),
      wingA,
      wingB,
      thickness,
      ductType,
      orientation,
      customOffset: null,
      holeEdgeOffset: null,
      swapOuterBars: false,
      holes: createDefaultRectBoltConfig(),
      rivet: {
        mode: 'weld',
        diameter: 6,
        maxStep: 100,
      },
      bendNotch: { ...DEFAULT_BEND_NOTCH },
      mark: { ...DEFAULT_MARK_CONFIG },
      moduleSplit: { ...DEFAULT_MODULE_SPLIT },
    };

    if (flangeType === 'bich-u-vuong') {
      const uParams: BichUParams = {
        ...baseV,
        lipG: lipG ?? 10,
        closedCorners: normalizeStr(specCol).includes('kin'),
      };
      items.push({
        id: makeItemId(),
        flangeType,
        meta: { itemNo, quantity },
        params: uParams,
      });
    } else {
      items.push({
        id: makeItemId(),
        flangeType,
        meta: { itemNo, quantity },
        params: baseV,
      });
    }
  });

  return { items, errors };
}

export const SAMPLE_EXCEL_TSV = `Mục\tLoại\tL / D_in\tW / Rộng vành\tQuy cách\tDày (mm)\tHệ ống\tChiều\tSL
33\tV\t1000\t500\tV40x40\t2\tThường\tTrong\t2
34\tV\t1200\t600\tV40x40\t2\tEI-120\tNgoài\t4
35\tU\t800\t400\tU40x40x10\t2\tEI-60\tNgoài\t2
36\tTròn\t500\t40\t3 mảnh\t2\tThường\tNgoài\t2`;
