import { getProductDisplayLabel } from './drawingWizard';
import type {
  BatchFlangeItem,
  DrawingHistoryRecord,
  DrawingHistorySummary,
  HistoryPermissionState,
  HistorySaveOutcome,
  HistorySaveSource,
  HistoryStorageBackend,
  HistoryStorageStatus,
  NestingSheetConfig,
  PdfExportOptions,
  Phase1FlangeId,
} from './types';

export const HISTORY_SCHEMA_VERSION = 1 as const;
export const HISTORY_BUNDLE_VERSION = 1 as const;
export const HISTORY_IDB_NAME = 'EUS_BICHV_HISTORY_DB';
export const HISTORY_IDB_VERSION = 1;
const HANDLES_STORE = 'handles';
const RECORDS_STORE = 'records';
const PC_DIR_HANDLE_KEY = 'pc-history-dir';

export const INDEXEDDB_LOCATION_PREFIX = 'Bộ nhớ trình duyệt';

const VALID_FLANGE_IDS = new Set<Phase1FlangeId>([
  'bich-v-vuong',
  'bich-v8',
  'bich-u-vuong',
  'bich-v-tuy-chon',
  'vanh-v-tron',
  'tai-treo-v',
  'tai-treo-u',
  'tai-treo-tuy-chon',
]);

const WINDOWS_RESERVED_BASES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

// ============================================================================
// Minimal File System Access API interfaces (an toàn TypeScript DOM strict)
// ============================================================================

export type FsPermissionMode = 'read' | 'readwrite';
export type FsPermissionState = 'granted' | 'denied' | 'prompt';

export interface HistoryWritableStreamLike {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

export interface HistoryFileHandleLike {
  readonly kind: 'file';
  readonly name: string;
  getFile: () => Promise<{ text: () => Promise<string> }>;
  createWritable: () => Promise<HistoryWritableStreamLike>;
}

export interface HistoryDirectoryHandleLike {
  readonly kind: 'directory';
  readonly name: string;
  getFileHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<HistoryFileHandleLike>;
  getDirectoryHandle?: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<HistoryDirectoryHandleLike>;
  removeEntry: (name: string) => Promise<void>;
  values: () => AsyncIterable<HistoryFileHandleLike | { readonly kind: string; readonly name: string }>;
  queryPermission?: (descriptor?: { mode?: FsPermissionMode }) => Promise<FsPermissionState>;
  requestPermission?: (descriptor?: { mode?: FsPermissionMode }) => Promise<FsPermissionState>;
}

interface StoredPcDirEntry {
  key: string;
  handle: HistoryDirectoryHandleLike;
  folderName: string;
  updatedAt: string;
}

export interface HistoryStorageAdapter {
  readonly backend: HistoryStorageBackend;
  readonly locationName: string;
  exists: (fileName: string) => Promise<boolean>;
  read: (fileName: string) => Promise<DrawingHistoryRecord | null>;
  save: (record: DrawingHistoryRecord) => Promise<void>;
  list: () => Promise<DrawingHistoryRecord[]>;
  remove: (fileName: string) => Promise<void>;
}

export interface BuildHistoryRecordInput {
  lsx: string;
  items: BatchFlangeItem[];
  saveSource: HistorySaveSource;
  note?: string;
  exportSnapshot?: {
    pdfOptions?: PdfExportOptions;
    nestingConfig?: NestingSheetConfig;
  };
  existingRecord?: DrawingHistoryRecord | null;
  now?: Date;
}

export interface SaveHistoryOptions {
  overwrite?: boolean;
  interactivePermission?: boolean;
  /** Override adapter/handle phục vụ kiểm thử đơn vị độc lập */
  adapter?: HistoryStorageAdapter;
  pcHandleOverride?: HistoryDirectoryHandleLike | null;
  fallbackAdapter?: HistoryStorageAdapter;
  now?: Date;
}

export interface ListHistoryOptions {
  interactivePermission?: boolean;
  adapter?: HistoryStorageAdapter;
  pcHandleOverride?: HistoryDirectoryHandleLike | null;
  fallbackAdapter?: HistoryStorageAdapter;
}

export interface HistoryBundlePayload {
  bundleVersion: 1;
  app: 'EUS-BichV';
  exportedAt: string;
  records: DrawingHistoryRecord[];
}

// ============================================================================
// 1. HÀM THUẦN: Chuẩn hóa tên file LSX, Serialize / Parse JSON v1
// ============================================================================

/** Chuẩn hóa mã LSX thành tên file gốc an toàn trên Windows/macOS/Linux (không kèm .json) */
export function sanitizeLsxFileBase(rawLsx: string): string {
  const stripped = rawLsx
    .trim()
    .replace(/\.json$/i, '')
    .replace(/[\x00-\x1f\x7f]+/g, '')
    .replace(/[<>:"/\\|?*\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');

  if (!stripped) return '';
  const safeBase = WINDOWS_RESERVED_BASES.test(stripped) ? `${stripped}_LSX` : stripped;
  return safeBase.slice(0, 80).replace(/[-.]+$/g, '');
}

/** Tạo tên file chuẩn hóa `<LSX>.json` (trả về `''` nếu mã LSX không có ký tự hợp lệ) */
export function buildHistoryFileName(rawLsx: string): string {
  const base = sanitizeLsxFileBase(rawLsx);
  return base ? `${base}.json` : '';
}

/** Chuẩn hóa khóa định danh bản ghi (không phân biệt hoa/thường để khớp Windows & IndexedDB) */
export function normalizeHistoryRecordKey(rawNameOrLsx: string): string {
  return sanitizeLsxFileBase(rawNameOrLsx).toLowerCase();
}

/** Gợi ý mã LSX/tên file kế tiếp khi bị trùng (VD `10016` -> `10016-v2` -> `10016-v3`) */
export function suggestNextRenameLsx(rawLsx: string, existingFileNames: string[]): string {
  const base = sanitizeLsxFileBase(rawLsx) || 'LSX';
  const existingKeys = new Set(
    existingFileNames
      .map((n) => normalizeHistoryRecordKey(n))
      .filter((k) => k.length > 0),
  );

  const match = base.match(/^(.*?)-v(\d+)$/i);
  const root = match && match[1] ? match[1] : base;
  let version = match ? Math.max(2, Number(match[2]) + 1) : 2;

  while (version < 9999) {
    const candidate = `${root}-v${version}`;
    if (!existingKeys.has(normalizeHistoryRecordKey(candidate))) {
      return candidate;
    }
    version += 1;
  }
  return `${root}-${Date.now().toString(36)}`;
}

/** Chuẩn hóa ngày địa phương YYYY-MM-DD (phục vụ lọc ngày & xuất Google Sheet) */
export function formatLocalDateYYYYMMDD(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/** Định dạng chuỗi hiển thị rõ vị trí đã lưu cho popup xác nhận */
export function formatSavedLocationLabel(
  backend: HistoryStorageBackend,
  locationName: string,
  fileName: string,
): string {
  if (backend === 'pc-folder') {
    const cleanDir = locationName.trim() || 'Thư mục PC';
    return `${cleanDir}\\${fileName}`;
  }
  return `${INDEXEDDB_LOCATION_PREFIX} — ${fileName}`;
}

/** Tổng hợp thông tin tóm tắt danh sách mục cho bảng lịch sử & Google Sheet */
export function buildHistorySummary(
  items: BatchFlangeItem[],
  fallbackLsx = '',
): DrawingHistorySummary {
  const productSet = new Set<string>();
  const lsxSet = new Set<string>();
  let totalQuantity = 0;

  for (const it of items) {
    totalQuantity += Math.max(1, Number(it.meta?.quantity) || 1);
    productSet.add(getProductDisplayLabel(it.flangeType, it.params));
    const itemLsx = (it.meta?.lsx ?? '').trim();
    if (itemLsx) lsxSet.add(itemLsx);
  }
  const cleanFallback = fallbackLsx.trim();
  if (lsxSet.size === 0 && cleanFallback) {
    lsxSet.add(cleanFallback);
  }

  return {
    itemCount: items.length,
    totalQuantity,
    productLabels: Array.from(productSet),
    lsxList: Array.from(lsxSet),
  };
}

/** Dựng đối tượng `DrawingHistoryRecord` chuẩn `schemaVersion: 1`, clone sâu 100% thông số từng mục */
export function buildDrawingHistoryRecord(input: BuildHistoryRecordInput): DrawingHistoryRecord {
  const trimmedLsx = input.lsx.trim();
  const fileName = buildHistoryFileName(trimmedLsx);
  if (!fileName) {
    throw new Error('Mã LSX không hợp lệ để đặt tên file lịch sử.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('Không có mục nào để lưu lịch sử vẽ.');
  }

  const now = input.now ?? new Date();
  const isoNow = now.toISOString();
  const clonedItems: BatchFlangeItem[] = structuredClone(input.items).map((it) => ({
    ...it,
    meta: {
      ...it.meta,
      lsx: (it.meta?.lsx ?? '').trim() || trimmedLsx,
    },
  }));

  const summary = buildHistorySummary(clonedItems, trimmedLsx);

  return {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    recordKey: normalizeHistoryRecordKey(fileName),
    fileName,
    lsx: trimmedLsx,
    createdAt: input.existingRecord?.createdAt ?? isoNow,
    updatedAt: isoNow,
    savedDate: formatLocalDateYYYYMMDD(now),
    saveSource: input.saveSource,
    ...(input.note !== undefined ? { note: input.note } : {}),
    summary,
    ...(input.exportSnapshot
      ? { exportSnapshot: structuredClone(input.exportSnapshot) }
      : {}),
    items: clonedItems,
    sheetSync: input.existingRecord?.sheetSync
      ? structuredClone(input.existingRecord.sheetSync)
      : { syncedAt: null },
  };
}

export function serializeHistoryRecordJson(record: DrawingHistoryRecord): string {
  return JSON.stringify(record, null, 2);
}

export function exportHistoryBundleJson(
  records: DrawingHistoryRecord[],
  now: Date = new Date(),
): string {
  const payload: HistoryBundlePayload = {
    bundleVersion: HISTORY_BUNDLE_VERSION,
    app: 'EUS-BichV',
    exportedAt: now.toISOString(),
    records: structuredClone(records),
  };
  return JSON.stringify(payload, null, 2);
}

function isValidBatchItemShape(raw: unknown): raw is BatchFlangeItem {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.flangeType !== 'string' || !VALID_FLANGE_IDS.has(obj.flangeType as Phase1FlangeId)) {
    return false;
  }
  if (!obj.meta || typeof obj.meta !== 'object') return false;
  if (!obj.params || typeof obj.params !== 'object') return false;
  return true;
}

const VALID_SAVE_SOURCES = new Set<HistorySaveSource>([
  'pdf-single',
  'pdf-batch',
  'pdf-nesting',
  'manual',
  'import',
]);

function normalizeParsedRecordObject(
  raw: unknown,
  fallbackFileName?: string,
): { record: DrawingHistoryRecord | null; error: string | null } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { record: null, error: 'Cấu trúc File Vẽ không hợp lệ.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== HISTORY_SCHEMA_VERSION) {
    return {
      record: null,
      error: 'Phiên bản File Vẽ không được hỗ trợ.',
    };
  }
  if (!Array.isArray(obj.items) || obj.items.length === 0) {
    return { record: null, error: 'File Vẽ không chứa mục bản vẽ nào.' };
  }

  const validItems: BatchFlangeItem[] = [];
  for (let i = 0; i < obj.items.length; i += 1) {
    const rawItem = obj.items[i];
    if (!isValidBatchItemShape(rawItem)) {
      return {
        record: null,
        error: `Mục thứ ${i + 1} trong File Vẽ thiếu thông tin hợp lệ.`,
      };
    }
    const cloned = structuredClone(rawItem);
    if (typeof cloned.id !== 'string' || !cloned.id.trim()) {
      cloned.id = `hist-${i + 1}`;
    }
    if (typeof cloned.meta.itemNo !== 'string') {
      cloned.meta.itemNo = String(cloned.meta.itemNo ?? '');
    }
    cloned.meta.quantity = Math.max(1, Number(cloned.meta.quantity) || 1);
    validItems.push(cloned);
  }

  const rawLsx =
    typeof obj.lsx === 'string' && obj.lsx.trim()
      ? obj.lsx.trim()
      : fallbackFileName
        ? sanitizeLsxFileBase(fallbackFileName)
        : (validItems[0].meta.lsx ?? '').trim();

  const fileName =
    typeof obj.fileName === 'string' && buildHistoryFileName(obj.fileName)
      ? buildHistoryFileName(obj.fileName)
      : buildHistoryFileName(rawLsx || fallbackFileName || 'LSX');

  if (!fileName) {
    return { record: null, error: 'Không xác định được tên File Vẽ hoặc mã LSX hợp lệ.' };
  }

  const lsx = rawLsx || sanitizeLsxFileBase(fileName);
  const nowIso = new Date().toISOString();
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim() ? obj.createdAt : nowIso;
  const updatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim() ? obj.updatedAt : createdAt;
  const parsedDate = new Date(updatedAt);
  const savedDate =
    typeof obj.savedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.savedDate)
      ? obj.savedDate
      : Number.isNaN(parsedDate.getTime())
        ? formatLocalDateYYYYMMDD()
        : formatLocalDateYYYYMMDD(parsedDate);

  const saveSource: HistorySaveSource =
    typeof obj.saveSource === 'string' && VALID_SAVE_SOURCES.has(obj.saveSource as HistorySaveSource)
      ? (obj.saveSource as HistorySaveSource)
      : 'import';

  const summary = buildHistorySummary(validItems, lsx);

  const record: DrawingHistoryRecord = {
    schemaVersion: HISTORY_SCHEMA_VERSION,
    recordKey: normalizeHistoryRecordKey(fileName),
    fileName,
    lsx,
    createdAt,
    updatedAt,
    savedDate,
    saveSource,
    ...(typeof obj.note === 'string' ? { note: obj.note } : {}),
    summary,
    ...(obj.exportSnapshot && typeof obj.exportSnapshot === 'object'
      ? {
          exportSnapshot: structuredClone(
            obj.exportSnapshot as DrawingHistoryRecord['exportSnapshot'],
          ),
        }
      : {}),
    items: validItems,
    sheetSync:
      obj.sheetSync && typeof obj.sheetSync === 'object'
        ? structuredClone(obj.sheetSync as NonNullable<DrawingHistoryRecord['sheetSync']>)
        : { syncedAt: null },
  };

  return { record, error: null };
}

/** Đọc & xác thực 1 file lịch sử `<LSX>.json` chuẩn `schemaVersion: 1` */
export function parseHistoryRecordJson(
  jsonText: string,
  fallbackFileName?: string,
): { record: DrawingHistoryRecord | null; error: string | null } {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return normalizeParsedRecordObject(parsed, fallbackFileName);
  } catch {
    return {
      record: null,
      error: 'Không thể đọc nội dung File Vẽ. Vui lòng kiểm tra lại tệp đã chọn.',
    };
  }
}

/** Đọc file nhập lịch sử (hỗ trợ cả File Vẽ đơn lẫn file sao lưu nhiều bản ghi) */
export function parseHistoryImportPayload(
  jsonText: string,
  fallbackFileName?: string,
): { records: DrawingHistoryRecord[]; error: string | null } {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object') {
      return { records: [], error: 'File Vẽ không hợp lệ.' };
    }
    const obj = parsed as Record<string, unknown>;
    if (obj.bundleVersion === HISTORY_BUNDLE_VERSION && Array.isArray(obj.records)) {
      const records: DrawingHistoryRecord[] = [];
      for (let i = 0; i < obj.records.length; i += 1) {
        const res = normalizeParsedRecordObject(obj.records[i]);
        if (res.record) {
          records.push(res.record);
        }
      }
      if (records.length === 0) {
        return { records: [], error: 'File sao lưu không có bản ghi hợp lệ nào.' };
      }
      return { records, error: null };
    }
    const single = normalizeParsedRecordObject(parsed, fallbackFileName);
    if (single.error || !single.record) {
      return { records: [], error: single.error ?? 'File Vẽ không hợp lệ.' };
    }
    return { records: [single.record], error: null };
  } catch {
    return {
      records: [],
      error: 'Không thể đọc nội dung File Vẽ. Vui lòng kiểm tra lại tệp đã chọn.',
    };
  }
}

function sortHistoryRecordsDesc(records: DrawingHistoryRecord[]): DrawingHistoryRecord[] {
  return [...records].sort((a, b) => {
    const tA = Date.parse(a.updatedAt) || 0;
    const tB = Date.parse(b.updatedAt) || 0;
    if (tB !== tA) return tB - tA;
    return a.lsx.localeCompare(b.lsx, 'vi');
  });
}

// ============================================================================
// 2. INDEXEDDB HELPERS (Lưu FileSystemDirectoryHandle + Fallback Records)
// ============================================================================

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openHistoryDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('Trình duyệt không hỗ trợ bộ nhớ lưu trữ cục bộ.'));
      return;
    }
    const req = indexedDB.open(HISTORY_IDB_NAME, HISTORY_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HANDLES_STORE)) {
        db.createObjectStore(HANDLES_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(RECORDS_STORE)) {
        db.createObjectStore(RECORDS_STORE, { keyPath: 'recordKey' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Không thể mở bộ nhớ trình duyệt.'));
  });
}

async function idbGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openHistoryDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('Lỗi đọc bộ nhớ trình duyệt.'));
    tx.oncomplete = () => db.close();
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openHistoryDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error('Lỗi đọc danh sách từ bộ nhớ trình duyệt.'));
    tx.oncomplete = () => db.close();
  });
}

async function idbPut<T>(storeName: string, value: T): Promise<void> {
  const db = await openHistoryDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Lỗi lưu vào bộ nhớ trình duyệt.'));
    };
  });
}

async function idbDelete(storeName: string, key: IDBValidKey): Promise<void> {
  const db = await openHistoryDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Lỗi xóa bản ghi khỏi bộ nhớ trình duyệt.'));
    };
  });
}

// ============================================================================
// 3. FILE SYSTEM ACCESS API (Kiểu B — Thư mục cố định trên PC)
// ============================================================================

type WindowWithDirPicker = Window & {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: FsPermissionMode;
  }) => Promise<HistoryDirectoryHandleLike>;
};

export function isFileSystemAccessSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as WindowWithDirPicker).showDirectoryPicker === 'function';
}

export async function getSavedPcDirectoryEntry(): Promise<StoredPcDirEntry | null> {
  if (!hasIndexedDb()) return null;
  try {
    const entry = await idbGet<StoredPcDirEntry>(HANDLES_STORE, PC_DIR_HANDLE_KEY);
    if (!entry || !entry.handle) return null;
    return entry;
  } catch {
    return null;
  }
}

export async function savePcDirectoryHandle(handle: HistoryDirectoryHandleLike): Promise<void> {
  const entry: StoredPcDirEntry = {
    key: PC_DIR_HANDLE_KEY,
    handle,
    folderName: handle.name || 'Thư mục lưu trên máy tính',
    updatedAt: new Date().toISOString(),
  };
  await idbPut(HANDLES_STORE, entry);
}

export async function disconnectPcHistoryDirectory(): Promise<HistoryStorageStatus> {
  if (hasIndexedDb()) {
    try {
      await idbDelete(HANDLES_STORE, PC_DIR_HANDLE_KEY);
    } catch {
      // Bỏ qua nếu chưa từng lưu
    }
  }
  return getHistoryStorageStatus();
}

export async function queryPcDirectoryPermission(
  handle: HistoryDirectoryHandleLike,
  mode: FsPermissionMode = 'readwrite',
): Promise<FsPermissionState> {
  try {
    if (typeof handle.queryPermission === 'function') {
      return await handle.queryPermission({ mode });
    }
    return 'granted';
  } catch {
    return 'denied';
  }
}

/** Kiểm tra và (khi interactive = true trong user gesture) xin lại quyền readwrite trên thư mục PC */
export async function ensurePcDirectoryPermission(
  handle: HistoryDirectoryHandleLike,
  interactive: boolean,
  mode: FsPermissionMode = 'readwrite',
): Promise<FsPermissionState> {
  const current = await queryPcDirectoryPermission(handle, mode);
  if (current === 'granted') return 'granted';
  if (!interactive) return current;
  if (typeof handle.requestPermission === 'function') {
    try {
      return await handle.requestPermission({ mode });
    } catch {
      return 'denied';
    }
  }
  return current;
}

export type PcSubDirectoryResolution =
  | { status: 'ok'; handle: HistoryDirectoryHandleLike }
  | { status: 'not-found' }
  | { status: 'unsupported-or-error' };

/** Mở (hoặc tự tạo nếu create=true) thư mục con bên trong thư mục lưu trên máy tính */
export async function resolvePcSubDirectoryHandle(
  parentHandle: HistoryDirectoryHandleLike,
  subDirName: string,
  create: boolean,
): Promise<PcSubDirectoryResolution> {
  if (typeof parentHandle.getDirectoryHandle !== 'function') {
    return { status: 'unsupported-or-error' };
  }
  try {
    const subHandle = await parentHandle.getDirectoryHandle(subDirName, { create });
    return { status: 'ok', handle: subHandle };
  } catch (err) {
    if (
      !create &&
      ((err instanceof DOMException && err.name === 'NotFoundError') ||
        (err instanceof Error && /NotFound/i.test(err.name + ' ' + err.message)))
    ) {
      return { status: 'not-found' };
    }
    return { status: 'unsupported-or-error' };
  }
}

/** Mở hộp thoại chọn thư mục lưu trên máy tính và lưu handle vào IndexedDB */
export async function pickPcHistoryDirectory(): Promise<{
  folderName: string;
  status: HistoryStorageStatus;
} | null> {
  if (!isFileSystemAccessSupported()) {
    throw new Error('Trình duyệt này không hỗ trợ chọn thư mục lưu trực tiếp trên máy tính.');
  }
  const picker = (window as WindowWithDirPicker).showDirectoryPicker!;
  try {
    const handle = await picker({ id: 'eus-bichv-history', mode: 'readwrite' });
    const perm = await ensurePcDirectoryPermission(handle, true, 'readwrite');
    if (perm !== 'granted') {
      throw new Error('Chưa được cấp quyền đọc/ghi cho thư mục đã chọn.');
    }
    await savePcDirectoryHandle(handle);
    const status = await getHistoryStorageStatus();
    return { folderName: handle.name || 'Thư mục lưu trên máy tính', status };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

/** Cấp lại quyền thư mục PC đã lưu (bắt buộc gọi từ thao tác bấm chuột của người dùng) */
export async function reconnectPcHistoryDirectoryPermission(): Promise<HistoryStorageStatus> {
  const saved = await getSavedPcDirectoryEntry();
  if (!saved) return getHistoryStorageStatus();
  await ensurePcDirectoryPermission(saved.handle, true, 'readwrite');
  return getHistoryStorageStatus();
}

export async function getHistoryStorageStatus(): Promise<HistoryStorageStatus> {
  const fsApiSupported = isFileSystemAccessSupported();
  if (!fsApiSupported) {
    return {
      fsApiSupported: false,
      activeBackend: 'indexeddb',
      hasConfiguredFolder: false,
      folderName: null,
      permission: 'unsupported',
    };
  }
  const saved = await getSavedPcDirectoryEntry();
  if (!saved) {
    return {
      fsApiSupported: true,
      activeBackend: 'indexeddb',
      hasConfiguredFolder: false,
      folderName: null,
      permission: 'unconfigured',
    };
  }
  const perm = await queryPcDirectoryPermission(saved.handle, 'readwrite');
  const permission: HistoryPermissionState = perm;
  return {
    fsApiSupported: true,
    activeBackend: perm === 'granted' ? 'pc-folder' : 'indexeddb',
    hasConfiguredFolder: true,
    folderName: saved.folderName || saved.handle.name || 'Thư mục PC',
    permission,
  };
}

// ============================================================================
// 4. STORAGE ADAPTERS (PC Directory / IndexedDB / In-Memory cho Unit Test)
// ============================================================================

async function findActualFileNameInDir(
  dirHandle: HistoryDirectoryHandleLike,
  targetFileName: string,
): Promise<string | null> {
  const targetLower = targetFileName.toLowerCase();
  try {
    for await (const entry of dirHandle.values()) {
      if (entry.kind === 'file' && entry.name.toLowerCase() === targetLower) {
        return entry.name;
      }
    }
  } catch {
    // Fallback sang getFileHandle trực tiếp nếu values() không khả dụng
  }
  try {
    await dirHandle.getFileHandle(targetFileName, { create: false });
    return targetFileName;
  } catch {
    return null;
  }
}

export function createPcDirectoryAdapter(
  dirHandle: HistoryDirectoryHandleLike,
): HistoryStorageAdapter {
  const locationName = dirHandle.name || 'Thư mục PC';
  return {
    backend: 'pc-folder',
    locationName,
    async exists(fileName: string): Promise<boolean> {
      const actual = await findActualFileNameInDir(dirHandle, fileName);
      return actual !== null;
    },
    async read(fileName: string): Promise<DrawingHistoryRecord | null> {
      const actual = await findActualFileNameInDir(dirHandle, fileName);
      if (!actual) return null;
      try {
        const fh = await dirHandle.getFileHandle(actual, { create: false });
        const file = await fh.getFile();
        const text = await file.text();
        const parsed = parseHistoryRecordJson(text, actual);
        return parsed.record;
      } catch {
        return null;
      }
    },
    async save(record: DrawingHistoryRecord): Promise<void> {
      const existingActual = await findActualFileNameInDir(dirHandle, record.fileName);
      const targetName = existingActual ?? record.fileName;
      const fh = await dirHandle.getFileHandle(targetName, { create: true });
      const writable = await fh.createWritable();
      await writable.write(serializeHistoryRecordJson(record));
      await writable.close();
    },
    async list(): Promise<DrawingHistoryRecord[]> {
      const records: DrawingHistoryRecord[] = [];
      for await (const entry of dirHandle.values()) {
        if (entry.kind !== 'file' || !entry.name.toLowerCase().endsWith('.json')) {
          continue;
        }
        try {
          const fh = entry as HistoryFileHandleLike;
          const file = await fh.getFile();
          const text = await file.text();
          const parsed = parseHistoryRecordJson(text, entry.name);
          if (parsed.record) {
            records.push(parsed.record);
          }
        } catch {
          // Bỏ qua file lạ hoặc file JSON hỏng trong thư mục PC
        }
      }
      return sortHistoryRecordsDesc(records);
    },
    async remove(fileName: string): Promise<void> {
      const actual = await findActualFileNameInDir(dirHandle, fileName);
      if (!actual) return;
      await dirHandle.removeEntry(actual);
    },
  };
}

export function createIndexedDbHistoryAdapter(): HistoryStorageAdapter {
  return {
    backend: 'indexeddb',
    locationName: INDEXEDDB_LOCATION_PREFIX,
    async exists(fileName: string): Promise<boolean> {
      const key = normalizeHistoryRecordKey(fileName);
      if (!key) return false;
      const found = await idbGet<DrawingHistoryRecord>(RECORDS_STORE, key);
      return Boolean(found);
    },
    async read(fileName: string): Promise<DrawingHistoryRecord | null> {
      const key = normalizeHistoryRecordKey(fileName);
      if (!key) return null;
      const found = await idbGet<DrawingHistoryRecord>(RECORDS_STORE, key);
      if (!found) return null;
      const normalized = normalizeParsedRecordObject(found, found.fileName);
      return normalized.record;
    },
    async save(record: DrawingHistoryRecord): Promise<void> {
      const clean: DrawingHistoryRecord = {
        ...structuredClone(record),
        recordKey: normalizeHistoryRecordKey(record.fileName),
      };
      await idbPut(RECORDS_STORE, clean);
    },
    async list(): Promise<DrawingHistoryRecord[]> {
      const rawList = await idbGetAll<DrawingHistoryRecord>(RECORDS_STORE);
      const records: DrawingHistoryRecord[] = [];
      for (const item of rawList) {
        const parsed = normalizeParsedRecordObject(item, item?.fileName);
        if (parsed.record) records.push(parsed.record);
      }
      return sortHistoryRecordsDesc(records);
    },
    async remove(fileName: string): Promise<void> {
      const key = normalizeHistoryRecordKey(fileName);
      if (!key) return;
      await idbDelete(RECORDS_STORE, key);
    },
  };
}

/** Adapter bộ nhớ tạm phục vụ unit test độc lập và fallback cuối cùng nếu môi trường khóa IDB */
export function createMemoryHistoryAdapter(
  initialRecords: DrawingHistoryRecord[] = [],
  options?: { backend?: HistoryStorageBackend; locationName?: string },
): HistoryStorageAdapter {
  const backend: HistoryStorageBackend = options?.backend ?? 'indexeddb';
  const locationName =
    options?.locationName ??
    (backend === 'pc-folder' ? 'MockFolder' : INDEXEDDB_LOCATION_PREFIX);
  const store = new Map<string, DrawingHistoryRecord>();
  for (const r of initialRecords) {
    store.set(normalizeHistoryRecordKey(r.fileName), structuredClone(r));
  }

  return {
    backend,
    locationName,
    async exists(fileName: string): Promise<boolean> {
      return store.has(normalizeHistoryRecordKey(fileName));
    },
    async read(fileName: string): Promise<DrawingHistoryRecord | null> {
      const found = store.get(normalizeHistoryRecordKey(fileName));
      return found ? structuredClone(found) : null;
    },
    async save(record: DrawingHistoryRecord): Promise<void> {
      store.set(normalizeHistoryRecordKey(record.fileName), structuredClone(record));
    },
    async list(): Promise<DrawingHistoryRecord[]> {
      return sortHistoryRecordsDesc(Array.from(store.values()).map((r) => structuredClone(r)));
    },
    async remove(fileName: string): Promise<void> {
      store.delete(normalizeHistoryRecordKey(fileName));
    },
  };
}

const sessionFallbackMemoryAdapter = createMemoryHistoryAdapter([], {
  backend: 'indexeddb',
  locationName: INDEXEDDB_LOCATION_PREFIX,
});

function getDefaultFallbackAdapter(customFallback?: HistoryStorageAdapter): HistoryStorageAdapter {
  if (customFallback) return customFallback;
  if (hasIndexedDb()) return createIndexedDbHistoryAdapter();
  return sessionFallbackMemoryAdapter;
}

export async function resolveActiveHistoryAdapter(options?: {
  interactivePermission?: boolean;
  adapter?: HistoryStorageAdapter;
  pcHandleOverride?: HistoryDirectoryHandleLike | null;
  fallbackAdapter?: HistoryStorageAdapter;
}): Promise<{
  adapter: HistoryStorageAdapter;
  fellBackFromPcFolder: boolean;
}> {
  if (options?.adapter) {
    return { adapter: options.adapter, fellBackFromPcFolder: false };
  }

  let pcHandle: HistoryDirectoryHandleLike | null = null;
  if (options && 'pcHandleOverride' in options) {
    pcHandle = options.pcHandleOverride ?? null;
  } else if (isFileSystemAccessSupported()) {
    const saved = await getSavedPcDirectoryEntry();
    pcHandle = saved?.handle ?? null;
  }

  if (pcHandle) {
    const perm = await ensurePcDirectoryPermission(
      pcHandle,
      Boolean(options?.interactivePermission),
      'readwrite',
    );
    if (perm === 'granted') {
      return {
        adapter: createPcDirectoryAdapter(pcHandle),
        fellBackFromPcFolder: false,
      };
    }
    return {
      adapter: getDefaultFallbackAdapter(options?.fallbackAdapter),
      fellBackFromPcFolder: true,
    };
  }

  return {
    adapter: getDefaultFallbackAdapter(options?.fallbackAdapter),
    fellBackFromPcFolder: false,
  };
}

// ============================================================================
// 5. NGHIỆP VỤ LƯU / ĐỌC / XÓA / NHẬP LỊCH SỬ VẼ
// ============================================================================

export async function saveHistoryRecordWithAdapter(
  adapter: HistoryStorageAdapter,
  input: Omit<BuildHistoryRecordInput, 'existingRecord'>,
  options?: {
    overwrite?: boolean;
    fellBackFromPcFolder?: boolean;
    now?: Date;
  },
): Promise<HistorySaveOutcome> {
  const fileName = buildHistoryFileName(input.lsx);
  if (!fileName) {
    return {
      status: 'error',
      error: 'Mã LSX không hợp lệ. Vui lòng nhập mã LSX chứa ít nhất 1 ký tự chữ hoặc số.',
    };
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return {
      status: 'error',
      error: 'Chưa có mục bản vẽ nào để lưu lịch sử.',
    };
  }

  try {
    const locationLabel = formatSavedLocationLabel(adapter.backend, adapter.locationName, fileName);
    const alreadyExists = await adapter.exists(fileName);
    const existingRecord = alreadyExists ? await adapter.read(fileName) : null;

    if (alreadyExists && !options?.overwrite) {
      const allRecords = await adapter.list();
      const existingNames = Array.from(
        new Set([fileName, ...allRecords.map((r) => r.fileName)]),
      );
      return {
        status: 'conflict',
        fileName,
        lsx: input.lsx.trim(),
        backend: adapter.backend,
        locationLabel,
        existingRecord,
        suggestedRenameLsx: suggestNextRenameLsx(input.lsx, existingNames),
        fellBackFromPcFolder: options?.fellBackFromPcFolder,
      };
    }

    const record = buildDrawingHistoryRecord({
      ...input,
      existingRecord: options?.overwrite ? existingRecord : null,
      now: options?.now ?? input.now,
    });
    await adapter.save(record);

    return {
      status: 'saved',
      record,
      backend: adapter.backend,
      locationLabel,
      fellBackFromPcFolder: options?.fellBackFromPcFolder,
    };
  } catch (err) {
    return {
      status: 'error',
      error:
        err instanceof Error ? err.message : 'Không thể lưu lịch sử vẽ vào kho lưu trữ.',
    };
  }
}

export async function saveDrawingHistory(
  input: Omit<BuildHistoryRecordInput, 'existingRecord'>,
  options?: SaveHistoryOptions,
): Promise<HistorySaveOutcome> {
  const resolved = await resolveActiveHistoryAdapter({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  const outcome = await saveHistoryRecordWithAdapter(resolved.adapter, input, {
    overwrite: options?.overwrite,
    fellBackFromPcFolder: resolved.fellBackFromPcFolder,
    now: options?.now,
  });

  // Nếu ghi vào thư mục PC gặp lỗi hệ thống bất ngờ, tự fallback an toàn sang IndexedDB để không mất dữ liệu
  if (
    outcome.status === 'error' &&
    resolved.adapter.backend === 'pc-folder' &&
    !options?.adapter
  ) {
    const fallback = getDefaultFallbackAdapter(options?.fallbackAdapter);
    return saveHistoryRecordWithAdapter(fallback, input, {
      overwrite: options?.overwrite,
      fellBackFromPcFolder: true,
      now: options?.now,
    });
  }

  return outcome;
}

export async function listDrawingHistory(options?: ListHistoryOptions): Promise<{
  records: DrawingHistoryRecord[];
  backend: HistoryStorageBackend;
  locationName: string;
  fellBackFromPcFolder: boolean;
}> {
  const resolved = await resolveActiveHistoryAdapter({
    interactivePermission: options?.interactivePermission ?? false,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  try {
    const records = await resolved.adapter.list();
    return {
      records,
      backend: resolved.adapter.backend,
      locationName: resolved.adapter.locationName,
      fellBackFromPcFolder: resolved.fellBackFromPcFolder,
    };
  } catch {
    if (resolved.adapter.backend === 'pc-folder' && !options?.adapter) {
      const fallback = getDefaultFallbackAdapter(options?.fallbackAdapter);
      const records = await fallback.list();
      return {
        records,
        backend: fallback.backend,
        locationName: fallback.locationName,
        fellBackFromPcFolder: true,
      };
    }
    return {
      records: [],
      backend: resolved.adapter.backend,
      locationName: resolved.adapter.locationName,
      fellBackFromPcFolder: resolved.fellBackFromPcFolder,
    };
  }
}

export async function deleteDrawingHistory(
  fileName: string,
  options?: ListHistoryOptions,
): Promise<{ ok: boolean; error?: string }> {
  const resolved = await resolveActiveHistoryAdapter({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  try {
    await resolved.adapter.remove(fileName);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Không thể xóa bản ghi lịch sử.',
    };
  }
}

export async function importHistoryRecordsToStorage(
  records: DrawingHistoryRecord[],
  options?: {
    overwrite?: boolean;
    interactivePermission?: boolean;
    adapter?: HistoryStorageAdapter;
    pcHandleOverride?: HistoryDirectoryHandleLike | null;
    fallbackAdapter?: HistoryStorageAdapter;
  },
): Promise<{
  importedCount: number;
  renamedCount: number;
  backend: HistoryStorageBackend;
  locationName: string;
}> {
  const resolved = await resolveActiveHistoryAdapter({
    interactivePermission: options?.interactivePermission ?? true,
    adapter: options?.adapter,
    ...(options && 'pcHandleOverride' in options
      ? { pcHandleOverride: options.pcHandleOverride }
      : {}),
    fallbackAdapter: options?.fallbackAdapter,
  });

  let importedCount = 0;
  let renamedCount = 0;

  for (const rawRec of records) {
    const exists = await resolved.adapter.exists(rawRec.fileName);
    let targetRecord = structuredClone(rawRec);
    if (exists && !options?.overwrite) {
      const current = await resolved.adapter.list();
      const nextLsx = suggestNextRenameLsx(
        rawRec.lsx,
        current.map((r) => r.fileName),
      );
      const nextFileName = buildHistoryFileName(nextLsx);
      targetRecord = {
        ...targetRecord,
        lsx: nextLsx,
        fileName: nextFileName,
        recordKey: normalizeHistoryRecordKey(nextFileName),
      };
      renamedCount += 1;
    }
    await resolved.adapter.save(targetRecord);
    importedCount += 1;
  }

  return {
    importedCount,
    renamedCount,
    backend: resolved.adapter.backend,
    locationName: resolved.adapter.locationName,
  };
}
