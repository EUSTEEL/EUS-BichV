import { describe, expect, it } from 'vitest';
import {
  isWizardReadyToPreview,
  isWizardReadyToSave,
} from '../src/core/drawingWizard';
import { createDefaultGlobalSettings } from '../src/core/globalSettings';
import type {
  FsPermissionState,
  HistoryDirectoryHandleLike,
  HistoryFileHandleLike,
} from '../src/core/historyStorage';
import {
  buildBatchItemsFromTemplate,
  buildDrawingTemplateRecord,
  buildTemplateFileName,
  createEmptyQuickBatchRow,
  createMemoryTemplateAdapter,
  createWizardStateFromTemplate,
  deleteDrawingTemplate,
  detectTemplateWarnings,
  duplicateDrawingTemplate,
  exportTemplatesBundleJson,
  formatTemplateLocationLabel,
  formatTemplateSpecDetails,
  importTemplatesToStorage,
  incrementTemplateUsage,
  listDrawingTemplates,
  normalizeTemplateKey,
  parseTemplateImportPayload,
  parseTemplateRecordJson,
  sanitizeTemplateFileBase,
  saveDrawingTemplate,
  serializeTemplateRecordJson,
  suggestNextTemplateName,
  TEMPLATE_SUBDIR_NAME,
  updateDrawingTemplate,
} from '../src/core/templateStorage';
import type {
  BatchFlangeItem,
  BichUParams,
  BichVParams,
  TaiTreoTuyChonParams,
  VanhVTronParams,
} from '../src/core/types';
import { createDefaultBichUParams } from '../src/flanges/bich-u-vuong/calculator';
import { createDefaultBichVParams } from '../src/flanges/bich-v-vuong/calculator';
import { createDefaultVanhVTronParams } from '../src/flanges/vanh-v-tron/calculator';

interface MockDirNode extends HistoryDirectoryHandleLike {
  files: Map<string, string>;
  subdirs: Map<string, MockDirNode>;
}

/** Tạo mock FileSystemDirectoryHandle hỗ trợ cả thư mục con (MauHayDung\) để test Kiểu B trên Node/Vitest */
function createMockPcDirectoryWithSubdirs(
  name: string,
  options?: {
    initialFiles?: Record<string, string>;
    queryPerm?: FsPermissionState;
    requestPerm?: FsPermissionState;
  },
): MockDirNode {
  const files = new Map<string, string>(Object.entries(options?.initialFiles ?? {}));
  const subdirs = new Map<string, MockDirNode>();
  let currentPerm: FsPermissionState = options?.queryPerm ?? 'granted';

  const makeFileHandle = (fileName: string): HistoryFileHandleLike => ({
    kind: 'file',
    name: fileName,
    async getFile() {
      return {
        async text() {
          const content = files.get(fileName);
          if (content === undefined) {
            throw new Error(`NotFoundError: ${fileName}`);
          }
          return content;
        },
      };
    },
    async createWritable() {
      let buffer = '';
      return {
        async write(data: string) {
          buffer += data;
        },
        async close() {
          files.set(fileName, buffer);
        },
      };
    },
  });

  const node: MockDirNode = {
    kind: 'directory',
    name,
    files,
    subdirs,
    async queryPermission() {
      return currentPerm;
    },
    async requestPermission() {
      currentPerm = options?.requestPerm ?? 'granted';
      return currentPerm;
    },
    async getFileHandle(fileName: string, opts?: { create?: boolean }) {
      if (!files.has(fileName)) {
        if (!opts?.create) {
          throw new Error(`NotFoundError: ${fileName}`);
        }
        files.set(fileName, '');
      }
      return makeFileHandle(fileName);
    },
    async getDirectoryHandle(subName: string, opts?: { create?: boolean }) {
      let existing = subdirs.get(subName);
      if (!existing) {
        if (!opts?.create) {
          throw new Error(`NotFoundError: ${subName}`);
        }
        existing = createMockPcDirectoryWithSubdirs(subName, {
          queryPerm: currentPerm,
          requestPerm: options?.requestPerm,
        });
        subdirs.set(subName, existing);
      }
      return existing;
    },
    async removeEntry(fileName: string) {
      files.delete(fileName);
    },
    async *values() {
      for (const fileName of files.keys()) {
        yield makeFileHandle(fileName);
      }
      for (const sub of subdirs.values()) {
        yield sub;
      }
    },
  };
  return node;
}

function makeRichBichVItem(): BatchFlangeItem {
  const params: BichVParams = {
    ...createDefaultBichVParams(),
    L: 2400,
    W: 1200,
    wingA: 40,
    wingB: 40,
    thickness: 2.5,
    ductType: 'EI-60',
    orientation: 'outward',
    outerBarMode: 'short',
    swapOuterBars: true,
    holeEdgeOffset: 14,
    rivet: { mode: 'rivet', diameter: 4, maxStep: 90 },
    moduleSplit: {
      count: 2,
      customLengths: [1100, 1300],
      countW: 1,
      customLengthsW: [],
    },
    holes: {
      ...createDefaultBichVParams().holes,
      mode: 'center-out',
      customStep: 140,
      edgeMin: 45,
      edgeMax: 120,
      customEdgeHoles: {
        left: {
          mode: 'free',
          freeHoles: [
            {
              id: 'fh-1',
              pos: 150,
              role: 'body',
              spec: {
                shape: 'round',
                diameter: 12,
                ovalWidth: 10,
                ovalLength: 14,
              },
              edgeOffsetY: 16,
            },
          ],
        },
      },
    },
  };

  return {
    id: 'item-v-1',
    flangeType: 'bich-v-vuong',
    meta: {
      lsx: '10099',
      itemNo: '33',
      quantity: 12,
      note: 'Đơn hàng cũ không được lọt vào spec',
      vMaterial: 'hot-dip',
    },
    params,
  };
}

function makeBichUClosedItem(): BatchFlangeItem {
  const params: BichUParams = {
    ...createDefaultBichUParams(),
    L: 1600,
    W: 800,
    wingA: 40,
    wingB: 40,
    lipG: 12,
    closedCorners: true,
    thickness: 2,
    orientation: 'outward',
  };
  return {
    id: 'item-u-1',
    flangeType: 'bich-u-vuong',
    meta: { lsx: '10099', itemNo: '34', quantity: 6 },
    params,
  };
}

function makeCircularItem(): BatchFlangeItem {
  const params: VanhVTronParams = {
    ...createDefaultVanhVTronParams(),
    dIn: 600,
    rimWidth: 45,
    bcd: 645, // Cố tình điền bcd cố định để kiểm tra phải bị loại bỏ khi tạo mẫu
    thickness: 3,
    segments: 3,
    legoClearance: 0.25,
  };
  return {
    id: 'item-c-1',
    flangeType: 'vanh-v-tron',
    meta: { lsx: '10099', itemNo: '35', quantity: 4, vMaterial: 'electro' },
    params,
  };
}

function makeTaiTuyChonItem(): BatchFlangeItem {
  const params: TaiTreoTuyChonParams = {
    baseShape: 'u',
    L1: 50,
    L2: 35,
    L3: 60,
    W: 50,
    thickness: 2,
    kcDinh: 25,
    holesEnabled: true,
    holeSpec: {
      shape: 'oval',
      diameter: 12,
      ovalWidth: 11,
      ovalLength: 16,
      ovalOrientation: 'along',
    },
    tailRivets: {
      diameter: 6,
      count: 3,
      symmetricWidth: true,
      edgeLeft: 10,
      edgeRight: 10,
      lengthAnchor: 'from-end',
      lengthOffset: 30,
    },
  };
  return {
    id: 'item-t-1',
    flangeType: 'tai-treo-tuy-chon',
    meta: { lsx: '10099', itemNo: '36', quantity: 50 },
    params,
  };
}

describe('Mẫu hay dùng (templateStorage.ts)', () => {
  it('Chuẩn hóa tên File Mẫu an toàn từ tiếng Việt có dấu, ký tự đặc biệt & tên cấm Windows', () => {
    expect(sanitizeTemplateFileBase('V4 Quay Ngoài EI-60 · Tán đinh')).toBe(
      'V4-Quay-Ngoai-EI-60-Tan-dinh',
    );
    expect(buildTemplateFileName('Bích U 40×40×10 / Kín góc')).toBe(
      'Bich-U-40-40-10-Kin-goc.json',
    );
    expect(buildTemplateFileName('CON')).toBe('CON_Mau.json');
    expect(buildTemplateFileName('NUL')).toBe('NUL_Mau.json');
    expect(buildTemplateFileName('   ***   ')).toBe('');

    // Khóa trùng tên không phân biệt hoa/thường & dấu tiếng Việt
    expect(normalizeTemplateKey('V4 Quay Ngoài EI-60')).toBe(
      normalizeTemplateKey('v4 quay ngoai ei-60'),
    );

    expect(
      suggestNextTemplateName('V4 EI-60', ['V4 EI-60', 'V4 EI-60 (2)']),
    ).toBe('V4 EI-60 (3)');
  });

  it('Round-trip giữ 100% quy cách kỹ thuật nhưng LOẠI SẠCH L, W, dIn, bcd, SL, số mục, LSX', () => {
    const vTpl = buildDrawingTemplateRecord({
      name: 'V4 EI-60 Nhúng Nóng',
      category: 'Chống cháy EI',
      pinned: true,
      note: 'Chuẩn tầng hầm',
      sourceItem: makeRichBichVItem(),
    });
    const vText = serializeTemplateRecordJson(vTpl);
    const vParsed = parseTemplateRecordJson(vText, vTpl.fileName);

    expect(vParsed.error).toBeNull();
    expect(vParsed.record).not.toBeNull();
    const recV = vParsed.record!;
    const rawSpecV = recV.spec as unknown as Record<string, unknown>;
    expect('L' in rawSpecV).toBe(false);
    expect('W' in rawSpecV).toBe(false);
    expect(vText).not.toContain('"lsx"');
    expect(vText).not.toContain('"itemNo"');
    expect(vText).not.toContain('"quantity"');
    expect(vText).not.toContain('10099');
    expect(recV.vMaterial).toBe('hot-dip');
    expect((recV.spec as Omit<BichVParams, 'L' | 'W'>).ductType).toBe('EI-60');
    expect((recV.spec as Omit<BichVParams, 'L' | 'W'>).rivet.mode).toBe('rivet');
    expect((recV.spec as Omit<BichVParams, 'L' | 'W'>).holes.customEdgeHoles?.left?.mode).toBe(
      'free',
    );
    expect((recV.spec as Omit<BichVParams, 'L' | 'W'>).moduleSplit?.customLengths).toEqual([
      1100, 1300,
    ]);

    // Vành V tròn: phải loại bỏ cả dIn và bcd cố định
    const cTpl = buildDrawingTemplateRecord({
      name: 'Vành tròn 3 mảnh bản 45',
      sourceItem: makeCircularItem(),
    });
    const cText = serializeTemplateRecordJson(cTpl);
    const cParsed = parseTemplateRecordJson(cText, cTpl.fileName);
    expect(cParsed.record).not.toBeNull();
    const rawSpecC = cParsed.record!.spec as unknown as Record<string, unknown>;
    expect('dIn' in rawSpecC).toBe(false);
    expect('bcd' in rawSpecC).toBe(false);
    expect(cParsed.record!.vMaterial).toBe('electro');
    expect((cParsed.record!.spec as Omit<VanhVTronParams, 'dIn' | 'bcd'>).segments).toBe(3);

    // Bích U Kín 4 góc
    const uTpl = buildDrawingTemplateRecord({
      name: 'Bích U 40x40x12 Kín góc',
      sourceItem: makeBichUClosedItem(),
    });
    const uRaw = uTpl.spec as unknown as Record<string, unknown>;
    expect('L' in uRaw).toBe(false);
    expect('W' in uRaw).toBe(false);
    expect((uTpl.spec as Omit<BichUParams, 'L' | 'W'>).closedCorners).toBe(true);
    expect((uTpl.spec as Omit<BichUParams, 'L' | 'W'>).lipG).toBe(12);

    // Tai Treo tùy chọn giữ đủ thông số hình học & đinh tán cánh ôm
    const tTpl = buildDrawingTemplateRecord({
      name: 'Tai Treo U 3 đinh tán',
      sourceItem: makeTaiTuyChonItem(),
    });
    const tParsed = parseTemplateRecordJson(serializeTemplateRecordJson(tTpl));
    expect((tParsed.record!.spec as TaiTreoTuyChonParams).tailRivets.count).toBe(3);
    expect((tParsed.record!.spec as TaiTreoTuyChonParams).L3).toBe(60);
  });

  it('detectTemplateWarnings phát hiện đúng Sửa lỗ tự do và Chia đoạn không đều', () => {
    const vWithWarnings = buildDrawingTemplateRecord({
      name: 'Mẫu có cảnh báo',
      sourceItem: makeRichBichVItem(),
    });
    expect(detectTemplateWarnings(vWithWarnings)).toEqual([
      'fixed-free-holes',
      'uneven-module-split',
    ]);

    const cleanU = buildDrawingTemplateRecord({
      name: 'Mẫu sạch',
      sourceItem: makeBichUClosedItem(),
    });
    expect(detectTemplateWarnings(cleanU)).toEqual([]);
  });

  it('createWizardStateFromTemplate nạp sẵn quy cách nhưng để trống L×W / D_in (giữ "Vẽ là phải chọn")', () => {
    const settings = createDefaultGlobalSettings();

    const vTpl = buildDrawingTemplateRecord({
      name: 'V4 EI-60',
      sourceItem: makeRichBichVItem(),
    });
    const wizV = createWizardStateFromTemplate(vTpl, '10123', settings);
    expect(wizV.L).toBeNull();
    expect(wizV.W).toBeNull();
    expect(wizV.expandedStep).toBe('dimensions');
    expect(wizV.ductType).toBe('EI-60');
    expect(wizV.vMaterial).toBe('hot-dip');
    expect(wizV.fabricationChoice).toBe('rivet');
    expect(isWizardReadyToPreview(wizV)).toBe(false);
    expect(isWizardReadyToSave(wizV)).toBe(false);

    // Ngay khi người dùng nhập L & W -> sẵn sàng dựng hình & lưu
    wizV.L = 1000;
    wizV.W = 500;
    expect(isWizardReadyToPreview(wizV)).toBe(true);
    expect(isWizardReadyToSave(wizV)).toBe(true);

    const cTpl = buildDrawingTemplateRecord({
      name: 'Vành tròn 3 mảnh',
      sourceItem: makeCircularItem(),
    });
    const wizC = createWizardStateFromTemplate(cTpl, '10123', settings);
    expect(wizC.dIn).toBeNull();
    expect(wizC.bcd).toBeNull();
    expect(wizC.rimWidth).toBe(45);
    expect(wizC.segments).toBe(3);
    expect(wizC.expandedStep).toBe('dimensions');
    expect(isWizardReadyToPreview(wizC)).toBe(false);
  });

  it('buildBatchItemsFromTemplate dựng đúng danh sách mục cho Bích chữ nhật, Vành tròn và Tai Treo tùy chọn', () => {
    let seq = 1;
    const makeId = () => `batch-${seq++}`;

    // 1. Bích chữ nhật
    const vTpl = buildDrawingTemplateRecord({
      name: 'V4 EI-60',
      sourceItem: makeRichBichVItem(),
    });
    const rectRows = [
      { ...createEmptyQuickBatchRow(vTpl, 'r1', '1'), L: 800, W: 400, quantity: 3, note: 'Tầng 1' },
      { ...createEmptyQuickBatchRow(vTpl, 'r2', '2'), L: 40, W: 400, quantity: 2, note: 'Lỗi L<80' },
      { ...createEmptyQuickBatchRow(vTpl, 'r3', '3'), L: 1200, W: 600, quantity: 5, note: '' },
    ];
    const builtRect = buildBatchItemsFromTemplate(vTpl, rectRows, { lsx: '10555', makeId });
    expect(builtRect).toHaveLength(2);
    expect((builtRect[0].params as BichVParams).L).toBe(800);
    expect((builtRect[0].params as BichVParams).W).toBe(400);
    expect((builtRect[0].params as BichVParams).ductType).toBe('EI-60');
    expect(builtRect[0].meta).toEqual({
      lsx: '10555',
      itemNo: '1',
      quantity: 3,
      note: 'Tầng 1',
      vMaterial: 'hot-dip',
    });

    // 2. Vành V tròn
    const cTpl = buildDrawingTemplateRecord({
      name: 'Vành tròn 3 mảnh',
      sourceItem: makeCircularItem(),
    });
    const circRows = [
      { ...createEmptyQuickBatchRow(cTpl, 'c1', '10'), dIn: 500, quantity: 2 },
      { ...createEmptyQuickBatchRow(cTpl, 'c2', '11'), dIn: 900, quantity: 4 },
    ];
    const builtCirc = buildBatchItemsFromTemplate(cTpl, circRows, { lsx: '10555', makeId });
    expect(builtCirc).toHaveLength(2);
    expect((builtCirc[0].params as VanhVTronParams).dIn).toBe(500);
    expect((builtCirc[0].params as VanhVTronParams).bcd).toBeNull();
    expect((builtCirc[1].params as VanhVTronParams).dIn).toBe(900);

    // 3. Tai Treo tùy chọn có sửa nhanh chiều dài L3
    const tTpl = buildDrawingTemplateRecord({
      name: 'Tai Treo U',
      sourceItem: makeTaiTuyChonItem(),
    });
    const taiRows = [
      { ...createEmptyQuickBatchRow(tTpl, 't1', '20'), taiL3: 75, quantity: 20, note: 'Đuôi dài' },
    ];
    const builtTai = buildBatchItemsFromTemplate(tTpl, taiRows, { lsx: '10555', makeId });
    expect(builtTai).toHaveLength(1);
    expect((builtTai[0].params as TaiTreoTuyChonParams).L3).toBe(75);
    // Đảm bảo không làm biến đổi spec gốc của mẫu
    expect((tTpl.spec as TaiTreoTuyChonParams).L3).toBe(60);
  });

  it('Tự tạo thư mục con MauHayDung\\ trên PC folder (không ghi lẫn gốc) + CRUD & trùng tên', async () => {
    const pcRoot = createMockPcDirectoryWithSubdirs('DuLieuEUS', {
      initialFiles: { '10016.json': '{"schemaVersion":1}' },
    });

    // Chưa có thư mục con MauHayDung -> list trả rỗng nhưng vẫn là pc-folder
    const initial = await listDrawingTemplates({ pcHandleOverride: pcRoot });
    expect(initial.backend).toBe('pc-folder');
    expect(initial.fellBackFromPcFolder).toBe(false);
    expect(initial.records).toEqual([]);
    expect(pcRoot.subdirs.has(TEMPLATE_SUBDIR_NAME)).toBe(false);

    // Lưu mẫu đầu tiên -> tự tạo thư mục con MauHayDung\
    const saved1 = await saveDrawingTemplate(
      { name: 'V4 EI-60 Chuẩn', sourceItem: makeRichBichVItem(), pinned: false },
      { pcHandleOverride: pcRoot },
    );
    expect(saved1.status).toBe('saved');
    expect(pcRoot.subdirs.has(TEMPLATE_SUBDIR_NAME)).toBe(true);
    expect(pcRoot.files.size).toBe(1); // Thư mục gốc vẫn chỉ có file lịch sử 10016.json
    const subDir = pcRoot.subdirs.get(TEMPLATE_SUBDIR_NAME)!;
    expect(subDir.files.has('V4-EI-60-Chuan.json')).toBe(true);

    // Lưu trùng tên (khác hoa/thường & bỏ dấu) -> cảnh báo conflict
    const dup = await saveDrawingTemplate(
      { name: 'v4 ei-60 chuan', sourceItem: makeBichUClosedItem() },
      { pcHandleOverride: pcRoot },
    );
    expect(dup.status).toBe('conflict');
    if (dup.status === 'conflict') {
      expect(dup.suggestedRename).toBe('v4 ei-60 chuan (2)');
      expect(dup.existingTemplate?.name).toBe('V4 EI-60 Chuẩn');
    }

    // Tăng số lần dùng & Ghim & Đổi tên
    if (saved1.status === 'saved') {
      const used = await incrementTemplateUsage(saved1.record, { pcHandleOverride: pcRoot });
      expect(used.usageCount).toBe(1);

      const renamed = await updateDrawingTemplate(
        used,
        { name: 'V4 EI-60 Đặc Biệt', pinned: true, note: 'Đã cập nhật' },
        { pcHandleOverride: pcRoot },
      );
      expect(renamed.status).toBe('saved');
      expect(subDir.files.has('V4-EI-60-Chuan.json')).toBe(false);
      expect(subDir.files.has('V4-EI-60-Dac-Biet.json')).toBe(true);

      if (renamed.status === 'saved') {
        expect(renamed.record.pinned).toBe(true);
        expect(renamed.record.usageCount).toBe(1);

        // Nhân bản
        const copied = await duplicateDrawingTemplate(renamed.record, {
          pcHandleOverride: pcRoot,
        });
        expect(copied.status).toBe('saved');
        if (copied.status === 'saved') {
          expect(copied.record.name).toBe('V4 EI-60 Đặc Biệt (2)');
          expect(copied.record.usageCount).toBe(0);
          expect(copied.record.pinned).toBe(false);
        }

        // Xóa
        const del = await deleteDrawingTemplate(renamed.record.fileName, {
          pcHandleOverride: pcRoot,
        });
        expect(del.ok).toBe(true);
      }
    }

    const after = await listDrawingTemplates({ pcHandleOverride: pcRoot });
    expect(after.records).toHaveLength(1);
    expect(after.records[0].name).toBe('V4 EI-60 Đặc Biệt (2)');
  });

  it('Tự động fallback sang Bộ nhớ trình duyệt khi chưa chọn thư mục PC hoặc bị từ chối quyền', async () => {
    const fallback = createMemoryTemplateAdapter();

    // 1. Chưa chọn thư mục PC
    const res1 = await saveDrawingTemplate(
      { name: 'Mẫu trình duyệt', sourceItem: makeBichUClosedItem() },
      { pcHandleOverride: null, fallbackAdapter: fallback },
    );
    expect(res1.status).toBe('saved');
    if (res1.status === 'saved') {
      expect(res1.backend).toBe('indexeddb');
      expect(res1.fellBackFromPcFolder).toBe(false);
      expect(res1.locationLabel).toContain('Bộ nhớ trình duyệt');
    }

    // 2. Có thư mục PC nhưng bị từ chối quyền
    const deniedPc = createMockPcDirectoryWithSubdirs('DuLieuEUS', {
      queryPerm: 'denied',
      requestPerm: 'denied',
    });
    const res2 = await saveDrawingTemplate(
      { name: 'Mẫu fallback', sourceItem: makeCircularItem() },
      { pcHandleOverride: deniedPc, fallbackAdapter: fallback },
    );
    expect(res2.status).toBe('saved');
    if (res2.status === 'saved') {
      expect(res2.backend).toBe('indexeddb');
      expect(res2.fellBackFromPcFolder).toBe(true);
    }

    const listed = await listDrawingTemplates({
      pcHandleOverride: deniedPc,
      fallbackAdapter: fallback,
    });
    expect(listed.fellBackFromPcFolder).toBe(true);
    expect(listed.records).toHaveLength(2);
  });

  it('Xuất bộ mẫu & Nhập File Mẫu tự đổi tên khi trùng, thông báo không lộ thuật ngữ kỹ thuật', async () => {
    const adapter = createMemoryTemplateAdapter();
    const t1 = buildDrawingTemplateRecord({
      name: 'V4 Chuẩn',
      sourceItem: makeRichBichVItem(),
    });
    const t2 = buildDrawingTemplateRecord({
      name: 'Vành tròn 3 mảnh',
      sourceItem: makeCircularItem(),
    });
    await adapter.save(t1);

    const bundleText = exportTemplatesBundleJson([t1, t2]);
    const parsed = parseTemplateImportPayload(bundleText);
    expect(parsed.error).toBeNull();
    expect(parsed.records).toHaveLength(2);

    const imp = await importTemplatesToStorage(parsed.records, { adapter, overwrite: false });
    expect(imp.importedCount).toBe(2);
    expect(imp.renamedCount).toBe(1);

    const all = await adapter.list();
    expect(all.map((x) => x.name).sort()).toEqual([
      'V4 Chuẩn',
      'V4 Chuẩn (2)',
      'Vành tròn 3 mảnh',
    ]);

    // Kiểm tra thông báo lỗi & nhãn vị trí không lộ JSON / schemaVersion / IndexedDB
    const bad1 = parseTemplateRecordJson('khong phai du lieu hop le');
    const bad2 = parseTemplateRecordJson('{"schemaVersion": 99}');
    const loc = formatTemplateLocationLabel('indexeddb', 'Bộ nhớ trình duyệt', 'mau.json');
    for (const msg of [bad1.error ?? '', bad2.error ?? '', loc]) {
      expect(msg).not.toMatch(/json|schemaversion|indexeddb/i);
    }
  });

  it('formatTemplateSpecDetails hiển thị đầy đủ P, Min, Max cho mẫu dùng "Từ tâm ra biên"', () => {
    const rec = buildDrawingTemplateRecord({
      name: 'V4 Từ tâm ra biên đủ Min Max',
      sourceItem: makeRichBichVItem(), // mode: 'center-out', customStep: 140, edgeMin: 45, edgeMax: 120
    });
    const details = formatTemplateSpecDetails(rec);
    const holeRow = details.find((d) => d.label === 'Đột lỗ');
    expect(holeRow).toBeDefined();
    expect(holeRow!.value).toContain('Từ tâm ra biên (P=140 · Min=45 · Max=120)');

    // Trường hợp chỉ nhập Min hoặc chỉ nhập Max vẫn hiển thị gọn đúng thực tế
    const onlyMinItem = makeRichBichVItem();
    (onlyMinItem.params as BichVParams).holes = {
      ...(onlyMinItem.params as BichVParams).holes,
      mode: 'center-out',
      customStep: 150,
      edgeMin: 20,
      edgeMax: null,
    };
    const recOnlyMin = buildDrawingTemplateRecord({
      name: 'V4 Chỉ có Min',
      sourceItem: onlyMinItem,
    });
    const onlyMinRow = formatTemplateSpecDetails(recOnlyMin).find((d) => d.label === 'Đột lỗ');
    expect(onlyMinRow?.value).toContain('Từ tâm ra biên (P=150 · Min=20)');
  });
});
