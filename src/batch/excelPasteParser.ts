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
import { createDefaultEndChamfer } from '../core/standaloneBarBase';
import type {
  BarShape,
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  DuctType,
  FlangeOrientation,
  HoleMode,
  HoleSpec,
  OuterBarMode,
  Phase1FlangeId,
  TaiTreoBaseShape,
  TaiTreoTuyChonParams,
  TaiTreoUParams,
  TaiTreoVParams,
  ThanhVUParams,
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
    /^v\s*[345]\b/.test(n) ||
    n.startsWith('v ') ||
    n.startsWith('v8') ||
    n.includes('thanh') ||
    n.includes('bich') ||
    n.includes('vanh') ||
    n.includes('tron') ||
    n.includes('lego') ||
    n.includes('tai') ||
    n.includes('tuy chon') ||
    n.includes('tu chon') ||
    n.includes('chuan')
  );
}

function parseFlangeType(raw: string, specRaw = ''): Phase1FlangeId {
  const n = normalizeStr(raw);
  const s = normalizeStr(specRaw);
  if (
    n.includes('thanh v') ||
    n.includes('thanhv') ||
    n.includes('thanh u') ||
    n.includes('thanhu') ||
    n === 'thanh'
  ) {
    return 'thanh-v-u';
  }
  if (
    n.includes('tai') &&
    (n.includes('tuy chon') || n.includes('tu chon') || n.includes('tc') || n.includes('dinh tan'))
  ) {
    return 'tai-treo-tuy-chon';
  }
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
  if (n.includes('yeu cau') || n.includes('custom') || n.includes('tyc') || n.startsWith('yc')) {
    return 'custom';
  }
  return 'standard';
}

function parseCustomHoleParams(raw: string | undefined): {
  customStep: number | null;
  edgeMin: number | null;
  edgeMax: number | null;
} {
  if (!raw) return { customStep: null, edgeMin: null, edgeMax: null };
  const nums = raw.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (nums.length >= 3) {
    const eMin = Math.max(0, nums[1]);
    const eMax = Math.max(eMin, nums[2]);
    return { customStep: Math.max(20, nums[0]), edgeMin: eMin, edgeMax: eMax };
  }
  if (nums.length === 1) {
    return { customStep: Math.max(20, nums[0]), edgeMin: null, edgeMax: null };
  }
  return { customStep: null, edgeMin: null, edgeMax: null };
}

function parseOuterBarMode(raw: string | undefined): OuterBarMode {
  const n = normalizeStr(raw ?? '');
  if (n.includes('ngan') || n.includes('short') || n.includes('w phu')) return 'short';
  if (n.includes('dai') || n.includes('long') || n.includes('l phu')) return 'long';
  return 'auto';
}

function parseSpecialHoleFlags(
  holeModeCol: string | undefined,
  specialCol: string | undefined,
): {
  centerOne: boolean;
  skipCornerHoles: boolean;
  independentCornerHoles: boolean;
} {
  const nm = normalizeStr(holeModeCol ?? '');
  const ns = normalizeStr(specialCol ?? '');
  const centerOne =
    nm.includes('giua') ||
    nm.includes('center') ||
    nm === '1' ||
    ns.includes('giua') ||
    ns.includes('center');
  const skipCornerHoles =
    (ns.includes('bo') && ns.includes('goc')) || ns.includes('skip');
  const independentCornerHoles =
    ns.includes('rieng') || ns.includes('khac') || ns.includes('independent');
  return { centerOne, skipCornerHoles, independentCornerHoles };
}

function parseModuleSplitCol(raw: string | undefined): { count: number; countW: number } {
  if (!raw) return { count: 1, countW: 1 };
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '—' || trimmed === '-') return { count: 1, countW: 1 };
  const n = normalizeStr(trimmed);
  if (n.includes('nguyen') || n.includes('khong chia')) return { count: 1, countW: 1 };

  const matchL = trimmed.match(/L\s*[:=]?\s*(\d+)/i);
  const matchW = trimmed.match(/W\s*[:=]?\s*(\d+)/i);
  if (matchL || matchW) {
    return {
      count: Math.max(1, Math.min(8, matchL ? Number(matchL[1]) : 1)),
      countW: Math.max(1, Math.min(8, matchW ? Number(matchW[1]) : 1)),
    };
  }
  const pair = trimmed.match(/(\d+)\s*[x×*]\s*(\d+)/i);
  if (pair) {
    return {
      count: Math.max(1, Math.min(8, Number(pair[1]))),
      countW: Math.max(1, Math.min(8, Number(pair[2]))),
    };
  }
  const singleNum = trimmed.match(/(\d+)/);
  if (singleNum) {
    return {
      count: Math.max(1, Math.min(8, Number(singleNum[1]))),
      countW: 1,
    };
  }
  return { count: 1, countW: 1 };
}

function looksLikeConnectionCol(raw: string | undefined): boolean {
  const n = normalizeStr(raw ?? '');
  return n.includes('han') || n.includes('tan') || n.includes('rivet') || n.includes('weld');
}

function looksLikeSpecialOrOuterCol(col7: string | undefined, col8: string | undefined): boolean {
  const n7 = normalizeStr(col7 ?? '');
  const n8 = normalizeStr(col8 ?? '');
  return (
    n7.includes('goc') ||
    n7.includes('giua') ||
    n7.includes('rieng') ||
    n8.includes('tu dong') ||
    n8.includes('dai') ||
    n8.includes('ngan') ||
    n8.includes('phu')
  );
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
 * Hỗ trợ:
 * - Mẫu mới v2.1 (17 cột có `Lỗ ĐB`, `Cạnh phủ`, `Chia mảnh`, `Ghi chú`)
 * - Mẫu 15 cột v2.0 & mẫu rút gọn 9 cột cũ cho đủ 7 loại sản phẩm.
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
  let headerFormat: 'v21-17' | 'v20-15' | null = null;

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
      c0.includes('so muc') ||
      c0.includes('stt') ||
      c1.includes('loai') ||
      c1.includes('san pham') ||
      c2.includes('loai') ||
      c2.includes('san pham')
    ) {
      if (c0.includes('lsx') || c2.includes('loai') || c2.includes('san pham')) {
        headerHasLsx = true;
      } else {
        headerHasLsx = false;
      }
      const normJoined = normalizeStr(cols.join(' '));
      if (
        normJoined.includes('lo db') ||
        normJoined.includes('lo tuy chon') ||
        normJoined.includes('canh phu') ||
        normJoined.includes('chia manh') ||
        normJoined.includes('chia doan') ||
        normJoined.includes('gia cong')
      ) {
        headerFormat = 'v21-17';
      } else {
        headerFormat = 'v20-15';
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

    const col7 = cols[restOffset + 7];
    const col8 = cols[restOffset + 8];
    const col9 = cols[restOffset + 9];
    const col10 = cols[restOffset + 10];
    const col11 = cols[restOffset + 11];

    const isV21 =
      headerFormat === 'v21-17' ||
      (headerFormat === null &&
        (looksLikeSpecialOrOuterCol(col7, col8) ||
          looksLikeConnectionCol(col9) ||
          cols.length >= restOffset + 12));

    const specialHoleCol = isV21 ? col7 : undefined;
    const outerBarCol = isV21 ? col8 : undefined;
    const connCol = isV21 ? col9 : col7;
    const splitCol = isV21 ? col10 : col8;

    let rawNote = isV21 ? col11 : col9;
    if (!isV21) {
      const col9Norm = normalizeStr(col9 ?? '');
      const isLegacyMat =
        col9Norm.includes('ton') || col9Norm.includes('inox') || col9Norm.includes('thep');
      rawNote = isLegacyMat ? col10 : col9;
    }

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

    if (flangeType === 'tai-treo-tuy-chon') {
      const specNorm = normalizeStr(specCol);
      const typeNorm = normalizeStr(typeRaw);
      const l2Match = specCol.match(/l2\s*=?\s*(\d+(?:\.\d+)?)/i);
      const l3Match = specCol.match(/l3\s*=?\s*(\d+(?:\.\d+)?)/i);
      const baseShape: TaiTreoBaseShape =
        specNorm.includes('dang u') || typeNorm.includes('dang u') || Boolean(l3Match) ? 'u' : 'v';
      const allNums = specCol.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
      const L1 = Math.max(10, dim1 > 0 ? dim1 : 45);
      const W = Math.max(12, dim2 > 0 ? dim2 : 40);
      const L2 = Math.max(
        baseShape === 'u' ? 2 : 10,
        l2Match ? Number(l2Match[1]) : baseShape === 'u' ? 40 : (allNums[0] ?? 45),
      );
      const L3 = Math.max(10, l3Match ? Number(l3Match[1]) : (allNums[1] ?? 45));
      const tailLen = baseShape === 'u' ? L3 : L2;
      const holeParsed = parseHoleCol(holeCol, DEFAULT_ACCESSORY_OVAL_HOLE);
      const rivetMatch = `${specCol} ${holeModeCol ?? ''}`.match(
        /(\d+)\s*[x×*]\s*[ØDd]?\s*(\d+(?:\.\d+)?)/i,
      );
      const rivetCount = rivetMatch ? Math.max(2, Math.round(Number(rivetMatch[1]))) : 2;
      const rivetDia = rivetMatch ? Math.max(3, Math.min(12, Number(rivetMatch[2]))) : 6;
      const params: TaiTreoTuyChonParams = {
        baseShape,
        L1,
        L2,
        L3,
        W,
        thickness,
        kcDinh: null,
        holesEnabled: holeParsed.enabled,
        holeSpec: holeParsed.spec,
        tailRivets: {
          diameter: rivetDia,
          count: rivetCount,
          symmetricWidth: true,
          edgeLeft: 10,
          edgeRight: 10,
          lengthAnchor: 'from-end',
          lengthOffset: Number((tailLen / 2).toFixed(1)),
        },
      };
      items.push({ id: makeItemId(), flangeType, meta, params });
      return;
    }

    if (flangeType === 'vanh-v-tron') {
      const hasSpecSeg = /\d/.test(specCol);
      const segNum = parseNum(hasSpecSeg ? specCol : splitCol, 3);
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

    const effectiveSpecRaw =
      specCol.trim() && specCol.trim() !== '—' && specCol.trim() !== '-' ? specCol : typeRaw;
    const parsedWings = parseWingSpec(effectiveSpecRaw);
    const wingA = flangeType === 'bich-v8' ? 30 : parsedWings.wingA;
    const wingB = flangeType === 'bich-v8' ? 80 : parsedWings.wingB;
    const ductType: DuctType =
      flangeType === 'bich-v8' || flangeType === 'bich-u-vuong'
        ? 'normal'
        : parseDuctType(ductCol);
    const orientation = parseOrientation(orientCol);

    const holeParsed = parseHoleCol(holeCol, DEFAULT_OVAL_HOLE);
    const baseHoleMode = parseHoleMode(holeModeCol);
    const specialFlags = parseSpecialHoleFlags(holeModeCol, specialHoleCol);
    const holeMode: HoleMode = specialFlags.centerOne ? 'center-one' : baseHoleMode;
    const customHoleNums =
      holeMode === 'custom'
        ? parseCustomHoleParams(holeModeCol)
        : { customStep: null, edgeMin: null, edgeMax: null };
    const outerBarMode = parseOuterBarMode(outerBarCol);
    const isRivet = normalizeStr(connCol ?? '').includes('tan');
    const splitParsed = parseModuleSplitCol(splitCol);

    const holesCfg = createDefaultRectBoltConfig();
    holesCfg.enabled = holeParsed.enabled;
    holesCfg.mode = holeMode;
    holesCfg.customStep = customHoleNums.customStep;
    holesCfg.edgeMin = customHoleNums.edgeMin;
    holesCfg.edgeMax = customHoleNums.edgeMax;
    holesCfg.skipCornerHoles = specialFlags.skipCornerHoles;
    holesCfg.independentCornerHoles = specialFlags.independentCornerHoles;
    holesCfg.bodyHole = { ...holeParsed.spec };
    holesCfg.cornerHole = { ...holeParsed.spec };

    if (flangeType === 'thanh-v-u') {
      const typeNorm = normalizeStr(typeRaw);
      const specNorm = normalizeStr(specCol);
      const barShape: BarShape =
        typeNorm.includes('thanh u') ||
        typeNorm.includes('thanhu') ||
        specNorm.startsWith('u') ||
        parsedWings.lipG !== undefined
          ? 'u'
          : 'v';
      const barParams: ThanhVUParams = {
        barShape,
        L: Math.max(40, dim1),
        wingA: parsedWings.wingA,
        wingB: parsedWings.wingB,
        lipG: barShape === 'u' ? (parsedWings.lipG ?? 10) : 10,
        thickness,
        holeEdgeOffset: null,
        holes: holesCfg,
        rivet: {
          mode: isRivet ? 'rivet' : 'weld',
          diameter: 4,
          maxStep: 100,
        },
        bendNotch: { ...DEFAULT_BEND_NOTCH },
        endChamfers: { left: createDefaultEndChamfer(), right: createDefaultEndChamfer() },
        freeNotches: [],
      };
      items.push({ id: makeItemId(), flangeType, meta, params: barParams });
      return;
    }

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
      outerBarMode,
      holes: holesCfg,
      rivet: {
        mode: isRivet ? 'rivet' : 'weld',
        diameter: 4,
        maxStep: 100,
      },
      bendNotch: { ...DEFAULT_BEND_NOTCH },
      mark: { ...DEFAULT_MARK_CONFIG },
      moduleSplit: {
        ...DEFAULT_MODULE_SPLIT,
        count: splitParsed.count,
        customLengths: [],
        countW: flangeType === 'bich-v-tuy-chon' ? splitParsed.countW : 1,
        customLengthsW: [],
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

export const SAMPLE_EXCEL_TSV = `LSX\tMục\tLoại\tL / D / L1\tW / Vành / W\tQuy cách\tt\tHệ ống\tQuay\tSL\tLỗ\tChia lỗ\tLỗ ĐB\tCạnh phủ\tLiên kết\tChia mảnh\tGhi chú
10016\t1\tV Chuẩn\t1000\t500\tV40x40\t2\tThường\tNgoài\t2\tOval D8 (10x14)\tTiêu chuẩn\t—\tTự động\tHàn\tNguyên\tBích V4 tiêu chuẩn
10016\t2\tV Tự Chọn\t4500\t600\tV35x45\t2\tThường\tNgoài\t1\tOval D8 (10x14)\tTiêu chuẩn\tLỗ góc riêng\tNgắn phủ\tTán đinh\tL:2 W:1\tChia 2 module L
10016\t3\tV8\t1000\t500\tV80x30\t3\t—\tNgoài\t2\tOval D8 (10x14)\tTiêu chuẩn\t1 lỗ giữa\tTự động\tHàn\tNguyên\tCánh 80x30
10016\t4\tBích U\t800\t400\tU40x40x10\t2\t—\tNgoài\t2\tOval D8 (10x14)\tTiêu chuẩn\tBỏ 4 góc\tTự động\tHàn\tNguyên\tGờ 10mm hở 4 góc
10018\t1\tVành tròn\t500\t40\t3 mảnh\t2\t—\t—\t2\tOval D8 (10x14)\t—\t—\t—\t—\t3 mảnh\tKhớp Lego 3 mảnh
10018\t2\tTai treo V\t45\t40\tL2=45\t2\t—\t—\t20\tOval D10 (11x15)\t—\t—\t—\t—\t—\tKhông khắc MARK
10018\t3\tTai treo U\t45\t40\tL2=40 L3=45\t2\t—\t—\t10\tOval D10 (11x15)\t—\t—\t—\t—\t—\tTai treo chữ U`;
