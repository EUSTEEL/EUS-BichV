import {
  createDefaultRectBoltConfig,
  DEFAULT_ACCESSORY_OVAL_HOLE,
  DEFAULT_OVAL_HOLE,
  DEFAULT_ROUND_HOLE,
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
  HoleMode,
  HoleSpec,
  Phase1FlangeId,
  TaiTreoUParams,
  TaiTreoVParams,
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

function looksLikeFlangeType(raw: string): boolean {
  const n = normalizeStr(raw);
  if (!n) return false;
  return (
    n === 'v' ||
    n === 'u' ||
    n === 'o' ||
    n.startsWith('v ') ||
    n.startsWith('v8') ||
    n.includes('bich') ||
    n.includes('vanh') ||
    n.includes('tron') ||
    n.includes('lego') ||
    n.includes('tai') ||
    n.includes('tuy chon') ||
    n.includes('chuan')
  );
}

function parseFlangeType(raw: string, specRaw = ''): Phase1FlangeId {
  const n = normalizeStr(raw);
  const s = normalizeStr(specRaw);
  if (n.includes('tai') && (n.includes(' u') || n.endsWith('u') || n.includes('taiu'))) {
    return 'tai-treo-u';
  }
  if (n.includes('tai')) {
    return 'tai-treo-v';
  }
  if (n.includes('tron') || n.includes('vanh') || n.includes('lego') || n === 'o') {
    return 'vanh-v-tron';
  }
  if (n.includes('v8') || n.includes('80x30') || n.includes('80*30')) {
    return 'bich-v8';
  }
  if (n.includes('tuy chon') || n.includes('tu chon') || n.includes('custom')) {
    return 'bich-v-tuy-chon';
  }
  if (n.includes('bich u') || n === 'u' || n.startsWith('u')) {
    return 'bich-u-vuong';
  }
  if (s.includes('80x30') || s.includes('80*30') || s.includes('30x80')) {
    return 'bich-v8';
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
  if (n.includes('trong') || n.includes('in')) return 'inward';
  return 'outward';
}

function parseWingSpec(raw: string): { wingA: number; wingB: number; lipG?: number } {
  const nums = raw.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  if (nums.length >= 3) {
    return { wingA: nums[0], wingB: nums[1], lipG: nums[2] };
  }
  if (nums.length >= 2) {
    if (nums[0] === 80 && nums[1] === 30) {
      return { wingA: 30, wingB: 80 };
    }
    return { wingA: nums[0], wingB: nums[1] };
  }
  if (nums.length === 1 && nums[0] >= 20) {
    return { wingA: nums[0], wingB: nums[0] };
  }
  const n = normalizeStr(raw);
  if (n === 'v3') return { wingA: 30, wingB: 30 };
  if (n === 'v5') return { wingA: 50, wingB: 50 };
  if (n === 'v8') return { wingA: 30, wingB: 80 };
  return { wingA: 40, wingB: 40 };
}

function parseHoleCol(
  raw: string | undefined,
  defaultSpec: HoleSpec,
): { enabled: boolean; spec: HoleSpec } {
  if (!raw || raw.trim() === '' || raw.trim() === '—' || raw.trim() === '-') {
    return { enabled: true, spec: { ...defaultSpec } };
  }
  const n = normalizeStr(raw);
  if (n.includes('khong') || n === '0' || n === 'tat' || n === 'off' || n === 'no') {
    return { enabled: false, spec: { ...defaultSpec } };
  }
  if (n.includes('tron') || n.includes('round') || (n.includes('o') && !n.includes('oval') && !n.includes('x'))) {
    const m = raw.match(/\d+(\.\d+)?/);
    const d = m ? Math.max(4, Number(m[0])) : 12;
    return { enabled: true, spec: { ...DEFAULT_ROUND_HOLE, diameter: d } };
  }
  if (n.includes('d12') || n.includes('13x17') || n.includes('13×17')) {
    return { enabled: true, spec: { ...DEFAULT_OVAL_HOLE, ovalWidth: 13, ovalLength: 17 } };
  }
  if (n.includes('d10') || n.includes('11x15') || n.includes('11×15')) {
    return { enabled: true, spec: { ...DEFAULT_OVAL_HOLE, ovalWidth: 11, ovalLength: 15 } };
  }
  if (n.includes('d8') || n.includes('10x14') || n.includes('10×14')) {
    return { enabled: true, spec: { ...DEFAULT_OVAL_HOLE, ovalWidth: 10, ovalLength: 14 } };
  }
  const pair = raw.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
  if (pair) {
    const a = Number(pair[1]);
    const b = Number(pair[2]);
    return {
      enabled: true,
      spec: {
        ...DEFAULT_OVAL_HOLE,
        ovalWidth: Math.min(a, b),
        ovalLength: Math.max(a, b),
      },
    };
  }
  return { enabled: true, spec: { ...defaultSpec } };
}

function parseHoleMode(raw: string | undefined): HoleMode {
  const n = normalizeStr(raw ?? '');
  if (n.includes('giua') || n.includes('center') || n === '1') return 'center-one';
  if (n.includes('yeu cau') || n.includes('custom') || n.includes('tyc')) return 'custom';
  return 'standard';
}

function parseNum(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/,/g, '.').match(/-?\d+(\.\d+)?/);
  if (!cleaned) return fallback;
  const v = Number(cleaned[0]);
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Phân tích dữ liệu dán hàng loạt từ Excel / Google Sheets (TAB / `;` / `,`).
 * Tự nhận diện cả mẫu mới 16 cột (có cột `LSX` ở đầu, khớp file `.xlsx` mẫu)
 * lẫn mẫu rút gọn 9 cột cũ (`Mục | Loại | L | W | ...`) cho đủ 7 loại sản phẩm.
 */
export function parseExcelPaste(
  rawText: string,
  startItemIndex = 1,
  defaultLsx = '',
): ParsedPasteResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const items: BatchFlangeItem[] = [];
  const errors: string[] = [];
  let headerHasLsx: boolean | null = null;

  lines.forEach((line, lineIdx) => {
    const cols = line.includes('\t')
      ? line.split('\t').map((c) => c.trim())
      : line.includes(';')
        ? line.split(';').map((c) => c.trim())
        : line.split(',').map((c) => c.trim());

    const c0 = normalizeStr(cols[0] ?? '');
    const c1 = normalizeStr(cols[1] ?? '');
    const c2 = normalizeStr(cols[2] ?? '');

    if (
      c0.includes('lsx') ||
      c0.includes('muc') ||
      c0.includes('stt') ||
      c1.includes('loai') ||
      c2.includes('loai')
    ) {
      if (c0.includes('lsx') || c2.includes('loai')) {
        headerHasLsx = true;
      } else {
        headerHasLsx = false;
      }
      return;
    }

    if (cols.length < 3) {
      errors.push(`Dòng ${lineIdx + 1}: cần tối thiểu 3 cột (Mục, Loại, Kích thước).`);
      return;
    }

    // Tự phát hiện dòng có cột LSX ở đầu hay không
    const hasLsxCol =
      headerHasLsx !== null
        ? headerHasLsx
        : !looksLikeFlangeType(cols[1] ?? '') && looksLikeFlangeType(cols[2] ?? '');

    const colShift = hasLsxCol ? 1 : 0;
    const rowLsx = hasLsxCol ? (cols[0] ?? '').trim() : defaultLsx.trim();
    const itemNo = (cols[colShift] ?? '').trim() || String(startItemIndex + items.length);
    const typeRaw = cols[colShift + 1] || 'V';

    const dimColRaw = cols[colShift + 2] ?? '';
    const dimCombined = dimColRaw.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
    let dim1: number;
    let dim2: number;
    let restOffset: number;

    if (dimCombined) {
      dim1 = Number(dimCombined[1]);
      dim2 = Number(dimCombined[2]);
      restOffset = colShift + 3;
    } else {
      dim1 = parseNum(cols[colShift + 2], 1000);
      dim2 = parseNum(cols[colShift + 3], 500);
      restOffset = colShift + 4;
    }

    const specCol = cols[restOffset] ?? '';
    const thicknessCol = cols[restOffset + 1];
    const ductCol = cols[restOffset + 2] ?? '';
    const orientCol = cols[restOffset + 3] ?? '';
    const qtyCol = cols[restOffset + 4];
    const holeCol = cols[restOffset + 5];
    const holeModeCol = cols[restOffset + 6];
    const connCol = cols[restOffset + 7];
    const splitLCol = cols[restOffset + 8];
    const col9 = cols[restOffset + 9];
    const col10 = cols[restOffset + 10];
    const col9Norm = normalizeStr(col9 ?? '');
    const isLegacyMat =
      col9Norm.includes('ton') || col9Norm.includes('inox') || col9Norm.includes('thep');
    const rawNote = isLegacyMat ? col10 : col9;

    const flangeType = parseFlangeType(typeRaw, specCol);
    const thickness = Math.max(1, parseNum(thicknessCol, 2));
    const quantity = Math.max(1, Math.round(parseNum(qtyCol, 1)));
    const note = rawNote && rawNote.trim() && rawNote.trim() !== '—' ? rawNote.trim() : undefined;

    const meta = {
      lsx: rowLsx || undefined,
      itemNo,
      quantity,
      note,
    };

    if (flangeType === 'tai-treo-v') {
      const l2Match = specCol.match(/l2\s*=?\s*(\d+(?:\.\d+)?)/i);
      const allNums = specCol.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
      const L1 = Math.max(10, dim1 > 0 ? dim1 : 45);
      const W = Math.max(12, dim2 > 0 ? dim2 : 40);
      const L2 = Math.max(10, l2Match ? Number(l2Match[1]) : (allNums[0] ?? 45));
      const holeParsed = parseHoleCol(holeCol, DEFAULT_ACCESSORY_OVAL_HOLE);
      const params: TaiTreoVParams = {
        L1,
        L2,
        W,
        thickness,
        kcDinh: null,
        holesEnabled: holeParsed.enabled,
        holeSpec: holeParsed.spec,
      };
      items.push({ id: makeItemId(), flangeType, meta, params });
      return;
    }

    if (flangeType === 'tai-treo-u') {
      const l2Match = specCol.match(/l2\s*=?\s*(\d+(?:\.\d+)?)/i);
      const l3Match = specCol.match(/l3\s*=?\s*(\d+(?:\.\d+)?)/i);
      const allNums = specCol.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
      const L1 = Math.max(10, dim1 > 0 ? dim1 : 45);
      const W = Math.max(12, dim2 > 0 ? dim2 : 40);
      const L2 = Math.max(2, l2Match ? Number(l2Match[1]) : (allNums[0] ?? 40));
      const L3 = Math.max(10, l3Match ? Number(l3Match[1]) : (allNums[1] ?? 45));
      const holeParsed = parseHoleCol(holeCol, DEFAULT_ACCESSORY_OVAL_HOLE);
      const params: TaiTreoUParams = {
        L1,
        L2,
        L3,
        W,
        thickness,
        kcDinh: null,
        holesEnabled: holeParsed.enabled,
        holeSpec: holeParsed.spec,
      };
      items.push({ id: makeItemId(), flangeType, meta, params });
      return;
    }

    if (flangeType === 'vanh-v-tron') {
      const segNum = parseNum(specCol, 3);
      const segments: 1 | 2 | 3 | 4 =
        segNum === 1 ? 1 : segNum === 2 ? 2 : segNum === 4 ? 4 : 3;
      const holeParsed = parseHoleCol(holeCol, DEFAULT_OVAL_HOLE);
      const params: VanhVTronParams = {
        dIn: Math.max(50, dim1 || 500),
        rimWidth: Math.max(15, dim2 || 40),
        bcd: null,
        thickness,
        holesEnabled: holeParsed.enabled,
        holeCount: null,
        holeSpec: holeParsed.spec,
        segments,
        legoTabWidth: null,
        legoTabDepth: null,
        legoClearance: 0.2,
        mark: { ...DEFAULT_MARK_CONFIG },
      };
      items.push({ id: makeItemId(), flangeType, meta, params });
      return;
    }

    const parsedWings = parseWingSpec(specCol);
    const wingA = flangeType === 'bich-v8' ? 30 : parsedWings.wingA;
    const wingB = flangeType === 'bich-v8' ? 80 : parsedWings.wingB;
    const ductType: DuctType =
      flangeType === 'bich-v8' || flangeType === 'bich-u-vuong'
        ? 'normal'
        : parseDuctType(ductCol);
    const orientation = parseOrientation(orientCol);

    const holeParsed = parseHoleCol(holeCol, DEFAULT_OVAL_HOLE);
    const holeMode = parseHoleMode(holeModeCol);
    const isRivet = normalizeStr(connCol ?? '').includes('tan');
    const splitCount = Math.max(1, Math.min(8, Math.round(parseNum(splitLCol, 1))));

    const holesCfg = createDefaultRectBoltConfig();
    holesCfg.enabled = holeParsed.enabled;
    holesCfg.mode = holeMode;
    holesCfg.bodyHole = { ...holeParsed.spec };
    holesCfg.cornerHole = { ...holeParsed.spec };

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
      // Mặc định tự đặt L là thanh lọt lòng (swapOuterBars = true) khi chia module L >= 2
      swapOuterBars: splitCount >= 2,
      holes: holesCfg,
      rivet: {
        mode: isRivet ? 'rivet' : 'weld',
        diameter: 6,
        maxStep: 100,
      },
      bendNotch: { ...DEFAULT_BEND_NOTCH },
      mark: { ...DEFAULT_MARK_CONFIG },
      moduleSplit: {
        ...DEFAULT_MODULE_SPLIT,
        count: splitCount,
        customLengths: [],
      },
    };

    if (flangeType === 'bich-u-vuong') {
      const uParams: BichUParams = {
        ...baseV,
        lipG: parsedWings.lipG ?? 10,
        closedCorners: normalizeStr(specCol).includes('kin'),
      };
      items.push({ id: makeItemId(), flangeType, meta, params: uParams });
    } else {
      items.push({ id: makeItemId(), flangeType, meta, params: baseV });
    }
  });

  return { items, errors };
}

export const SAMPLE_EXCEL_TSV = `LSX\tMục\tLoại\tL / D trong / L1\tW / Rộng vành / W tai\tQuy cách\tDày (mm)\tHệ ống\tChiều quay\tSL\tLỗ đột\tChia lỗ\tLiên kết\tChia L
10016\t1\tV Chuẩn\t1000\t500\tV40x40\t2\tThường\tNgoài\t2\tOval D8 (10x14)\tTiêu chuẩn\tHàn\t1
10016\t2\tV Chuẩn\t1200\t600\tV50x50\t2\tEI-120\tNgoài\t2\tOval D10 (11x15)\tTiêu chuẩn\tHàn\t1
10016\t3\tV8\t1000\t500\tV80x30\t3\t—\tNgoài\t2\tOval D8 (10x14)\t1 lỗ giữa\tHàn\t1
10016\t4\tBích U\t800\t400\tU40x40x10\t2\t—\tNgoài\t2\tOval D8 (10x14)\tTiêu chuẩn\tHàn\t1
10018\t1\tVành tròn\t500\t40\t3 mảnh\t2\t—\t—\t2\tOval D8 (10x14)\t—\t—\t1
10018\t2\tTai treo V\t45\t40\tL2=45\t2\t—\t—\t20\tOval D10 (11x15)\t—\t—\t1
10018\t3\tTai treo U\t45\t40\tL2=40 L3=45\t2\t—\t—\t10\tOval D10 (11x15)\t—\t—\t1`;
