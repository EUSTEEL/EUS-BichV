import * as XLSX from 'xlsx';
import { triggerFileDownload } from '../core/fileNaming';

export const EXCEL_TEMPLATE_HEADERS = [
  'LSX',
  'Mục',
  'Loại',
  'L / D / L1',
  'W / Vành / W',
  'Quy cách',
  't',
  'Hệ ống',
  'Quay',
  'SL',
  'Lỗ',
  'Chia lỗ',
  'Lỗ ĐB',
  'Cạnh phủ',
  'Liên kết',
  'Chia mảnh',
  'Ghi chú',
] as const;

export const EXCEL_TEMPLATE_SAMPLE_ROWS: Array<Array<string | number>> = [
  [
    '10016',
    '1',
    'V Chuẩn',
    1000,
    500,
    'V40x40',
    2,
    'Thường',
    'Ngoài',
    2,
    'Oval D8 (10x14)',
    'Tiêu chuẩn',
    '—',
    'Tự động',
    'Hàn',
    'Nguyên',
    'Bích V4 tiêu chuẩn',
  ],
  [
    '10016',
    '2',
    'V Chuẩn',
    1200,
    600,
    'V50x50',
    2,
    'EI-120',
    'Ngoài',
    2,
    'Oval D10 (11x15)',
    'Tiêu chuẩn',
    '—',
    'Tự động',
    'Hàn',
    'Nguyên',
    'EI-120 V5 (mép 10mm)',
  ],
  [
    '10016',
    '3',
    'V8',
    1000,
    500,
    'V80x30',
    3,
    '—',
    'Ngoài',
    2,
    'Oval D8 (10x14)',
    'Tiêu chuẩn',
    '1 lỗ giữa',
    'Tự động',
    'Hàn',
    'Nguyên',
    'Cánh 80x30 nhét trong',
  ],
  [
    '10016',
    '4',
    'Bích U',
    800,
    400,
    'U40x40x10',
    2,
    '—',
    'Ngoài',
    2,
    'Oval D8 (10x14)',
    'Tiêu chuẩn',
    'Bỏ 4 góc',
    'Tự động',
    'Hàn',
    'Nguyên',
    'Gờ 10mm hở 4 góc',
  ],
  [
    '10018',
    '1',
    'Vành Tròn',
    500,
    40,
    '3 mảnh',
    2,
    '—',
    '—',
    2,
    'Oval D8 (10x14)',
    '—',
    '—',
    '—',
    '—',
    '3 mảnh',
    'Khớp Lego 3 mảnh',
  ],
  [
    '10018',
    '2',
    'V Tự Chọn',
    4500,
    600,
    'V35x45',
    2,
    'Thường',
    'Ngoài',
    1,
    'Oval D8 (10x14)',
    'Tiêu chuẩn',
    'Lỗ góc riêng',
    'Ngắn phủ',
    'Tán đinh',
    'L:2 W:1',
    'Chia 2 module chiều L',
  ],
  [
    '10018',
    '3',
    'Tai V',
    45,
    40,
    'L2=45',
    2,
    '—',
    '—',
    20,
    'Oval D10 (11x15)',
    '—',
    '—',
    '—',
    '—',
    '—',
    'Không khắc MARK',
  ],
  [
    '10018',
    '4',
    'Tai U',
    45,
    40,
    'L2=40 L3=45',
    2,
    '—',
    '—',
    10,
    'Oval D10 (11x15)',
    '—',
    '—',
    '—',
    '—',
    '—',
    'Tai treo chữ U',
  ],
];

const GUIDE_ROWS: Array<Array<string>> = [
  ['Cột', 'Giá trị hợp lệ', 'Ghi chú'],
  ['LSX', 'Số lệnh sản xuất (VD: 10016, 10018)', 'Có thể gom nhiều LSX trong 1 bảng; PDF tự ngắt trang theo LSX'],
  ['Mục', 'Số mục (VD: 1, 2, 33)', 'Có thể để trống'],
  ['Loại', 'V Chuẩn | V8 | Bích U | Vành Tròn | V Tự Chọn | Tai V | Tai U', 'Hỗ trợ cả tên đầy đủ hoặc viết tắt: V, V8, U, Tròn, Tai treo V, Tai treo U'],
  ['L / D / L1', 'Số (mm)', 'Bích vuông: chiều L; Vành tròn: D trong; Tai treo: phần lỗ L1'],
  ['W / Rộng vành / W tai', 'Số (mm)', 'Bích vuông: chiều W; Vành tròn: rộng vành; Tai treo: rộng tai W'],
  ['Quy cách', 'V30x30 / V40x40 / V50x50 / V80x30 / U40x40x10 / 3 mảnh / L2=45 / L2=40 L3=45', 'Với Bích U có thể thêm chữ "kín" (VD: U40x40x10 kín)'],
  ['t', '1.5 | 2 | 2.5 | 3 | 4 | 5...', 'Trải tấm tự gom nhóm duy nhất theo Độ dày tôn t'],
  ['Hệ ống', 'Thường | EI-30 | EI-45 | EI-60 | EI-120', 'Áp dụng cho V Chuẩn & V Tự Chọn (EI-120 hỗ trợ V4 và V5)'],
  ['Quay', 'Ngoài | Trong', 'Áp dụng cho nhóm Bích vuông'],
  ['SL', 'Số nguyên >= 1', 'Số lượng bộ cần gia công'],
  ['Lỗ', 'Không đột | Oval D8 (10x14) | Oval D10 (11x15) | Oval D12 (13x17) | Tròn Ø10 | Tròn Ø12', 'Bảng lỗ theo Cài đặt chung toàn App'],
  ['Chia lỗ', 'Tiêu chuẩn | Theo yêu cầu | YC 150/40-100', 'Khi chọn Theo yêu cầu có thể kèm Bước/Min-Max hoặc nhập trực tiếp trên web'],
  ['Lỗ ĐB', '— | Bỏ 4 góc | 1 lỗ giữa | Lỗ góc riêng', 'Có thể kết hợp bằng dấu phẩy (VD: "Bỏ 4 góc" hoặc "Lỗ góc riêng")'],
  ['Cạnh phủ', 'Tự động | Dài phủ | Ngắn phủ', 'Tự động ưu tiên 1 theo chiều không chia mảnh, ưu tiên 2 theo ngưỡng Cài đặt'],
  ['Liên kết', 'Hàn | Tán đinh', 'Áp dụng cho nhóm Bích vuông'],
  ['Chia mảnh', 'Nguyên | Chia 2 | Chia 3 | L:2 W:2 | 3 mảnh', 'Bích vuông chia L (và W ở V Tự Chọn); Vành tròn chia 1..4 mảnh Lego'],
  ['Ghi chú', 'Văn bản tự do', 'Hiển thị trên bảng LSX'],
];

/**
 * Tạo workbook Excel mẫu (.xlsx) chuẩn Bảng LSX v2.1 (17 cột).
 */
export function buildExcelTemplateWorkbook(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  const sheetData: Array<Array<string | number>> = [
    [...EXCEL_TEMPLATE_HEADERS],
    ...EXCEL_TEMPLATE_SAMPLE_ROWS,
  ];
  const wsData = XLSX.utils.aoa_to_sheet(sheetData);
  wsData['!cols'] = [
    { wch: 10 }, // LSX
    { wch: 7 },  // Mục
    { wch: 13 }, // Loại
    { wch: 12 }, // L / D / L1
    { wch: 13 }, // W / Vành / W
    { wch: 15 }, // Quy cách
    { wch: 7 },  // t
    { wch: 10 }, // Hệ ống
    { wch: 10 }, // Quay
    { wch: 7 },  // SL
    { wch: 18 }, // Lỗ
    { wch: 14 }, // Chia lỗ
    { wch: 15 }, // Lỗ ĐB
    { wch: 12 }, // Cạnh phủ
    { wch: 11 }, // Liên kết
    { wch: 12 }, // Chia mảnh
    { wch: 24 }, // Ghi chú
  ];
  XLSX.utils.book_append_sheet(wb, wsData, 'Danh sach LSX');

  const wsGuide = XLSX.utils.aoa_to_sheet(GUIDE_ROWS);
  wsGuide['!cols'] = [{ wch: 22 }, { wch: 62 }, { wch: 56 }];
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Huong dan');

  return wb;
}

export function buildExcelTemplateArrayBuffer(): ArrayBuffer {
  const wb = buildExcelTemplateWorkbook();
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return out;
}

export function exportExcelTemplateFile(): string {
  const filename = 'EUS-BichV-Mau-LSX.xlsx';
  const buf = buildExcelTemplateArrayBuffer();
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerFileDownload(blob, filename, blob.type);
  return filename;
}
