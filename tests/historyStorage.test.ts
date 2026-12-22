import { describe, expect, it } from 'vitest';
import {
  buildDrawingHistoryRecord,
  buildHistoryFileName,
  createMemoryHistoryAdapter,
  createPcDirectoryAdapter,
  deleteDrawingHistory,
  exportHistoryBundleJson,
  formatLocalDateYYYYMMDD,
  formatSavedLocationLabel,
  HISTORY_DRAWING_SUBDIR,
  HISTORY_NESTING_SUBDIR,
  type FsPermissionState,
  type HistoryDirectoryHandleLike,
  type HistoryFileHandleLike,
  listDrawingHistory,
  parseHistoryImportPayload,
  parseHistoryRecordJson,
  resolveHistoryCategory,
  sanitizeLsxFileBase,
  saveDrawingHistory,
  serializeHistoryRecordJson,
  suggestNextRenameLsx,
} from '../src/core/historyStorage';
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

interface MockPcDirHandle extends HistoryDirectoryHandleLike {
  files: Map<string, string>;
  subdirs: Map<string, MockPcDirHandle>;
}

/** Tạo mock FileSystemDirectoryHandle in-memory hỗ trợ cả thư mục con (BanVe\, TraiTam\) */
function createMockPcDirectoryHandle(
  name: string,
  options?: {
    initialFiles?: Record<string, string>;
    queryPerm?: FsPermissionState;
    requestPerm?: FsPermissionState;
  },
): MockPcDirHandle {
  const files = new Map<string, string>(Object.entries(options?.initialFiles ?? {}));
  const subdirs = new Map<string, MockPcDirHandle>();
  let currentPerm: FsPermissionState = options?.queryPerm ?? 'granted';

  const makeFileHandle = (fileName: string): HistoryFileHandleLike => ({
    kind: 'file',
    name: fileName,
    async getFile() {
      return {
        async text() {
          const content = files.get(fileName);
          if (content === undefined) {
            throw new Error(`File not found: ${fileName}`);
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

  const node: MockPcDirHandle = {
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
        existing = createMockPcDirectoryHandle(subName, {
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

function buildRichSampleItems(): BatchFlangeItem[] {
  const vParams: BichVParams = {
    ...createDefaultBichVParams(),
    L: 2400,
    W: 1200,
    wingA: 40,
    wingB: 45,
    thickness: 2.5,
    ductType: 'EI-60',
    orientation: 'outward',
    outerBarMode: 'short',
    swapOuterBars: true,
    moduleSplit: {
      count: 2,
      customLengths: [1100, 1300],
      countW: 2,
      customLengthsW: [600, 600],
    },
    holes: {
      ...createDefaultBichVParams().holes,
      mode: 'center-out',
      customStep: 140,
      edgeMin: 45,
      edgeMax: 120,
      customEdgeHoles: {
        top: {
          mode: 'rule',
          rule: {
            enabled: true,
            mode: 'custom',
            customStep: 125,
            edgeMin: 40,
            edgeMax: 110,
            skipCornerHoles: false,
            independentCornerHoles: true,
            cornerHole: {
              shape: 'round',
              diameter: 12,
              ovalWidth: 10,
              ovalLength: 14,
              ovalOrientation: 'along',
            },
            bodyHole: {
              shape: 'oval',
              diameter: 10,
              ovalWidth: 10,
              ovalLength: 14,
              ovalOrientation: 'along',
            },
            holeEdgeOffset: 15,
          },
        },
        left: {
          mode: 'free',
          freeHoles: [
            {
              id: 'fh-1',
              pos: 120,
              role: 'corner',
              spec: {
                shape: 'round',
                diameter: 11,
                ovalWidth: 10,
                ovalLength: 14,
              },
              edgeOffsetY: 18,
            },
            {
              id: 'fh-2',
              pos: 600,
              role: 'body',
              spec: {
                shape: 'oval',
                diameter: 10,
                ovalWidth: 10,
                ovalLength: 16,
                ovalOrientation: 'across',
              },
              edgeOffsetY: null,
            },
          ],
        },
      },
    },
    rivet: { mode: 'rivet', diameter: 4, maxStep: 100 },
    bendNotch: { enabled: true, width: 1.2, depth: 2.2 },
    mark: { enabled: true, height: 8 },
  };

  const uParams: BichUParams = {
    ...createDefaultBichUParams(),
    L: 900,
    W: 450,
    lipG: 12,
    closedCorners: true,
  };

  const ringParams: VanhVTronParams = {
    ...createDefaultVanhVTronParams(),
    dIn: 600,
    rimWidth: 45,
    segments: 3,
    legoTabWidth: 16,
    legoTabDepth: 15,
    legoClearance: 0.25,
  };

  const taiParams: TaiTreoTuyChonParams = {
    baseShape: 'u',
    L1: 50,
    L2: 40,
    L3: 55,
    W: 50,
    thickness: 2,
    kcDinh: 25,
    holesEnabled: true,
    holeSpec: {
      shape: 'oval',
      diameter: 12,
      ovalWidth: 11,
      ovalLength: 15,
      ovalOrientation: 'along',
    },
    tailRivets: {
      diameter: 6,
      count: 3,
      symmetricWidth: false,
      edgeLeft: 9,
      edgeRight: 11,
      lengthAnchor: 'from-bend',
      lengthOffset: 20,
    },
  };

  return [
    {
      id: 'it-1',
      flangeType: 'bich-v-tuy-chon',
      meta: {
        lsx: '10016',
        itemNo: '33',
        quantity: 4,
        note: 'Giao gấp xưởng 2',
        vMaterial: 'hot-dip',
      },
      params: vParams,
    },
    {
      id: 'it-2',
      flangeType: 'bich-u-vuong',
      meta: {
        lsx: '10016',
        itemNo: '34',
        quantity: 2,
        note: 'Kín 4 góc ngoài',
      },
      params: uParams,
    },
    {
      id: 'it-3',
      flangeType: 'vanh-v-tron',
      meta: {
        lsx: '10016',
        itemNo: '35',
        quantity: 1,
        vMaterial: 'electro',
      },
      params: ringParams,
    },
    {
      id: 'it-4',
      flangeType: 'tai-treo-tuy-chon',
      meta: {
        lsx: '10016',
        itemNo: '36',
        quantity: 20,
        note: 'Tai U 3 lỗ tán',
      },
      params: taiParams,
    },
  ];
}

describe('historyStorage — Lịch sử vẽ Offline (.json Kiểu B + fallback IndexedDB)', () => {
  it('Chuẩn hóa tên file <LSX>.json an toàn & gợi ý tên mới không trùng', () => {
    expect(sanitizeLsxFileBase('10016')).toBe('10016');
    expect(buildHistoryFileName('10016')).toBe('10016.json');
    expect(buildHistoryFileName('  LSX 10016 / 02:A*  ')).toBe('LSX-10016-02-A.json');
    expect(buildHistoryFileName('10016.JSON')).toBe('10016.json');
    expect(buildHistoryFileName('CON')).toBe('CON_LSX.json');
    expect(buildHistoryFileName('   ')).toBe('');
    expect(buildHistoryFileName('///???')).toBe('');

    expect(suggestNextRenameLsx('10016', ['10016.json'])).toBe('10016-v2');
    expect(suggestNextRenameLsx('10016', ['10016.json', '10016-V2.json'])).toBe('10016-v3');
    expect(suggestNextRenameLsx('10016-v2', ['10016.json', '10016-v2.json'])).toBe('10016-v3');
  });

  it('Serialize / Parse JSON schemaVersion: 1 bảo toàn 100% thông số phức tạp & chặn JSON lỗi', () => {
    const items = buildRichSampleItems();
    const fixedDate = new Date(2026, 11, 21, 14, 30, 0);
    const record = buildDrawingHistoryRecord({
      lsx: '10016',
      items,
      saveSource: 'pdf-batch',
      note: 'Đơn xưởng Hải Phòng',
      exportSnapshot: {
        pdfOptions: {
          roundSymmetricInteger: true,
          itemsPerPage: 2,
          breakPageOnLsxChange: true,
        },
      },
      now: fixedDate,
    });

    expect(record.schemaVersion).toBe(1);
    expect(record.fileName).toBe('10016.json');
    expect(record.savedDate).toBe(formatLocalDateYYYYMMDD(fixedDate));
    expect(record.summary.itemCount).toBe(4);
    expect(record.summary.totalQuantity).toBe(27);
    expect(record.sheetSync).toEqual({ syncedAt: null });

    const json = serializeHistoryRecordJson(record);
    const parsed = parseHistoryRecordJson(json);
    expect(parsed.error).toBeNull();
    expect(parsed.record).not.toBeNull();
    expect(parsed.record!.schemaVersion).toBe(1);
    expect(parsed.record!.items).toEqual(items);
    expect(parsed.record!.exportSnapshot?.pdfOptions?.itemsPerPage).toBe(2);

    // Kiểm tra chi tiết các trường hay bị rơi rớt
    const restoredV = parsed.record!.items[0];
    expect(restoredV.meta.vMaterial).toBe('hot-dip');
    expect(restoredV.meta.note).toBe('Giao gấp xưởng 2');
    const restoredVParams = restoredV.params as BichVParams;
    expect(restoredVParams.moduleSplit?.countW).toBe(2);
    expect(restoredVParams.moduleSplit?.customLengthsW).toEqual([600, 600]);
    expect(restoredVParams.holes.customEdgeHoles?.top?.mode).toBe('rule');
    expect(restoredVParams.holes.customEdgeHoles?.left?.freeHoles).toHaveLength(2);

    const restoredUParams = parsed.record!.items[1].params as BichUParams;
    expect(restoredUParams.lipG).toBe(12);
    expect(restoredUParams.closedCorners).toBe(true);

    const restoredTaiParams = parsed.record!.items[3].params as TaiTreoTuyChonParams;
    expect(restoredTaiParams.baseShape).toBe('u');
    expect(restoredTaiParams.tailRivets.count).toBe(3);

    // Gói bundle export / import
    const bundleText = exportHistoryBundleJson([record], fixedDate);
    const importedBundle = parseHistoryImportPayload(bundleText);
    expect(importedBundle.error).toBeNull();
    expect(importedBundle.records).toHaveLength(1);
    expect(importedBundle.records[0].items).toEqual(items);

    // JSON hỏng / sai schema / rỗng items
    expect(parseHistoryRecordJson('{broken').record).toBeNull();
    expect(parseHistoryRecordJson(JSON.stringify({ schemaVersion: 2, items })).record).toBeNull();
    expect(parseHistoryRecordJson(JSON.stringify({ schemaVersion: 1, items: [] })).record).toBeNull();
  });

  it('Kiểu B (Thư mục PC): phát hiện trùng file, gợi ý đổi tên, ghi đè giữ createdAt & bỏ qua file lạ', async () => {
    const mockDir = createMockPcDirectoryHandle('LichSuVe_EUS', {
      initialFiles: {
        'readme.txt': 'khong phai json',
        'broken.json': '{not-valid',
      },
    });
    const items = buildRichSampleItems();
    const t1 = new Date(2026, 11, 21, 9, 0, 0);
    const t2 = new Date(2026, 11, 21, 10, 15, 0);

    // Lần 1: lưu mới thành công vào thư mục con BanVe\ trên PC
    const res1 = await saveDrawingHistory(
      { lsx: '10016', items: [items[0]], saveSource: 'pdf-single' },
      { pcHandleOverride: mockDir, now: t1 },
    );
    expect(res1.status).toBe('saved');
    if (res1.status === 'saved') {
      expect(res1.backend).toBe('pc-folder');
      expect(res1.locationLabel).toBe(`LichSuVe_EUS\\${HISTORY_DRAWING_SUBDIR}\\10016`);
      expect(mockDir.subdirs.get(HISTORY_DRAWING_SUBDIR)?.files.has('10016.json')).toBe(true);
    }

    // Lần 2: lưu trùng không overwrite -> conflict
    const res2 = await saveDrawingHistory(
      { lsx: '10016', items, saveSource: 'manual' },
      { pcHandleOverride: mockDir, overwrite: false, now: t2 },
    );
    expect(res2.status).toBe('conflict');
    if (res2.status === 'conflict') {
      expect(res2.fileName).toBe('10016.json');
      expect(res2.suggestedRenameLsx).toBe('10016-v2');
      expect(res2.existingRecord?.summary.itemCount).toBe(1);
    }

    // Lần 3: ghi đè -> giữ nguyên createdAt cũ, cập nhật updatedAt và số mục mới
    const res3 = await saveDrawingHistory(
      { lsx: '10016', items, saveSource: 'manual' },
      { pcHandleOverride: mockDir, overwrite: true, now: t2 },
    );
    expect(res3.status).toBe('saved');
    if (res3.status === 'saved') {
      expect(res3.record.createdAt).toBe(t1.toISOString());
      expect(res3.record.updatedAt).toBe(t2.toISOString());
      expect(res3.record.summary.itemCount).toBe(4);
    }

    // Đọc danh sách từ thư mục PC bỏ qua readme.txt & broken.json an toàn
    const pcAdapter = createPcDirectoryAdapter(mockDir);
    const listed = await pcAdapter.list();
    expect(listed).toHaveLength(1);
    expect(listed[0].lsx).toBe('10016');
  });

  it('Tách 2 thư mục BanVe\\ vs TraiTam\\<LSX>-Nesting.json không xung đột & đọc tương thích ngược file cũ ở gốc', async () => {
    const items = buildRichSampleItems();
    const legacyRecord = buildDrawingHistoryRecord({
      lsx: '99999',
      items: [items[0]],
      saveSource: 'pdf-batch',
      now: new Date(2026, 10, 10, 8, 0, 0),
    });

    const mockDir = createMockPcDirectoryHandle('LichSuVe_EUS', {
      initialFiles: {
        // File lịch sử cũ nằm trực tiếp ở thư mục gốc
        '99999.json': serializeHistoryRecordJson(legacyRecord),
      },
    });

    // Lưu Bản vẽ LSX 10016 -> BanVe\10016.json
    const saveDraw = await saveDrawingHistory(
      { lsx: '10016', items: [items[0], items[1]], saveSource: 'pdf-batch' },
      { pcHandleOverride: mockDir, now: new Date(2026, 11, 21, 9, 0, 0) },
    );
    expect(saveDraw.status).toBe('saved');
    if (saveDraw.status === 'saved') {
      expect(saveDraw.record.fileName).toBe('10016.json');
      expect(saveDraw.locationLabel).toBe('LichSuVe_EUS\\BanVe\\10016');
      expect(mockDir.subdirs.get(HISTORY_DRAWING_SUBDIR)?.files.has('10016.json')).toBe(true);
    }

    // Lưu Trải tấm cùng LSX 10016 -> TraiTam\10016-Nesting.json (KHÔNG conflict, KHÔNG ghi đè Bản vẽ)
    const saveNest = await saveDrawingHistory(
      { lsx: '10016', items, saveSource: 'pdf-nesting' },
      { pcHandleOverride: mockDir, now: new Date(2026, 11, 21, 9, 30, 0) },
    );
    expect(saveNest.status).toBe('saved');
    if (saveNest.status === 'saved') {
      expect(saveNest.record.fileName).toBe('10016-Nesting.json');
      expect(saveNest.locationLabel).toBe('LichSuVe_EUS\\TraiTam\\10016-Nesting');
      expect(mockDir.subdirs.get(HISTORY_NESTING_SUBDIR)?.files.has('10016-Nesting.json')).toBe(true);
      // Bản vẽ cũ trong BanVe\ vẫn nguyên vẹn
      expect(mockDir.subdirs.get(HISTORY_DRAWING_SUBDIR)?.files.has('10016.json')).toBe(true);
    }

    // Nếu lưu trùng Trải tấm 10016 -> báo conflict & gợi ý 10016-v2 (không bị lặp -Nesting)
    const dupNest = await saveDrawingHistory(
      { lsx: '10016', items, saveSource: 'pdf-nesting' },
      { pcHandleOverride: mockDir, overwrite: false },
    );
    expect(dupNest.status).toBe('conflict');
    if (dupNest.status === 'conflict') {
      expect(dupNest.fileName).toBe('10016-Nesting.json');
      expect(dupNest.suggestedRenameLsx).toBe('10016-v2');
      expect(dupNest.locationLabel).toBe('LichSuVe_EUS\\TraiTam\\10016-Nesting');
    }

    // listDrawingHistory đọc gộp đủ cả BanVe\, TraiTam\ và file cũ ở gốc
    const listed = await listDrawingHistory({ pcHandleOverride: mockDir });
    expect(listed.records).toHaveLength(3);
    const summarySet = listed.records.map(
      (r) => `${resolveHistoryCategory(r.saveSource, r.fileName)}:${r.lsx}`,
    );
    expect(summarySet.sort()).toEqual(['drawing:10016', 'drawing:99999', 'nesting:10016']);

    // Xóa riêng bản Trải tấm 10016 không làm mất Bản vẽ 10016
    const delNest = await deleteDrawingHistory('10016-Nesting.json', {
      pcHandleOverride: mockDir,
      category: 'nesting',
    });
    expect(delNest.ok).toBe(true);
    expect(mockDir.subdirs.get(HISTORY_NESTING_SUBDIR)?.files.has('10016-Nesting.json')).toBe(false);
    expect(mockDir.subdirs.get(HISTORY_DRAWING_SUBDIR)?.files.has('10016.json')).toBe(true);

    // Xóa được cả file cũ nằm ở thư mục gốc
    const delLegacy = await deleteDrawingHistory('99999.json', {
      pcHandleOverride: mockDir,
      category: 'drawing',
    });
    expect(delLegacy.ok).toBe(true);
    expect(mockDir.files.has('99999.json')).toBe(false);
  });

  it('Fallback tự động sang Bộ nhớ trình duyệt tách khóa Bản vẽ & Trải tấm, không lộ thuật ngữ kỹ thuật', async () => {
    const items = buildRichSampleItems();
    const fallbackMem = createMemoryHistoryAdapter([], { backend: 'indexeddb' });

    // Trường hợp 1: chưa cấu hình thư mục PC (pcHandleOverride = null) — lưu cả Bản vẽ và Trải tấm cùng LSX 20001
    const noFolderDraw = await saveDrawingHistory(
      { lsx: '20001', items: [items[0]], saveSource: 'manual' },
      { pcHandleOverride: null, fallbackAdapter: fallbackMem },
    );
    expect(noFolderDraw.status).toBe('saved');
    if (noFolderDraw.status === 'saved') {
      expect(noFolderDraw.backend).toBe('indexeddb');
      expect(noFolderDraw.locationLabel).toBe('Bộ nhớ trình duyệt (Bản vẽ) — 20001');
      expect(noFolderDraw.fellBackFromPcFolder).toBe(false);
    }

    const noFolderNest = await saveDrawingHistory(
      { lsx: '20001', items, saveSource: 'pdf-nesting' },
      { pcHandleOverride: null, fallbackAdapter: fallbackMem },
    );
    expect(noFolderNest.status).toBe('saved');
    if (noFolderNest.status === 'saved') {
      expect(noFolderNest.backend).toBe('indexeddb');
      expect(noFolderNest.record.fileName).toBe('20001-Nesting.json');
      expect(noFolderNest.locationLabel).toBe('Bộ nhớ trình duyệt (Trải tấm) — 20001-Nesting');
    }

    // Trường hợp 2: có handle PC nhưng quyền readwrite bị denied -> tự fallback sang Bộ nhớ trình duyệt
    const deniedDir = createMockPcDirectoryHandle('LockedFolder', {
      queryPerm: 'prompt',
      requestPerm: 'denied',
    });
    const deniedRes = await saveDrawingHistory(
      { lsx: '20002', items: [items[1]], saveSource: 'pdf-batch' },
      { pcHandleOverride: deniedDir, fallbackAdapter: fallbackMem, interactivePermission: true },
    );
    expect(deniedRes.status).toBe('saved');
    if (deniedRes.status === 'saved') {
      expect(deniedRes.backend).toBe('indexeddb');
      expect(deniedRes.locationLabel).toBe('Bộ nhớ trình duyệt (Bản vẽ) — 20002');
      expect(deniedRes.fellBackFromPcFolder).toBe(true);
    }

    // List trên fallback adapter đọc đủ cả 3 bản ghi (20001 Bản vẽ, 20001 Trải tấm, 20002 Bản vẽ)
    const listed = await listDrawingHistory({
      pcHandleOverride: deniedDir,
      fallbackAdapter: fallbackMem,
      interactivePermission: false,
    });
    expect(listed.backend).toBe('indexeddb');
    expect(listed.fellBackFromPcFolder).toBe(true);
    expect(listed.records).toHaveLength(3);

    // Kiểm tra formatSavedLocationLabel 100% tiếng Việt phổ thông, không lộ .json / JSON / IndexedDB / schemaVersion
    const labels = [
      formatSavedLocationLabel('pc-folder', 'EUS_History', '10016.json', 'drawing'),
      formatSavedLocationLabel('pc-folder', 'EUS_History', '10016-Nesting.json', 'nesting'),
      formatSavedLocationLabel('indexeddb', 'IndexedDB', '10016.json', 'drawing'),
      formatSavedLocationLabel('indexeddb', 'IndexedDB', '10016-Nesting.json', 'nesting'),
    ];
    expect(labels).toEqual([
      'EUS_History\\BanVe\\10016',
      'EUS_History\\TraiTam\\10016-Nesting',
      'Bộ nhớ trình duyệt (Bản vẽ) — 10016',
      'Bộ nhớ trình duyệt (Trải tấm) — 10016-Nesting',
    ]);
    for (const lbl of labels) {
      expect(lbl).not.toMatch(/json|indexeddb|schemaversion/i);
    }
  });
});
