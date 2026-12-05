import type { ReviewKeywords } from '@dw/core/review';
import type { ScanContext, ScanFile } from './types.ts';

export const encoder = new TextEncoder();

export const file = (path: string, text: string): ScanFile => ({
  path,
  bytes: encoder.encode(text),
});

export const ctx: ScanContext = {
  memberEmails: ['chu@congty.vn', 'lan.nguyen@gmail.com'],
};

/** The words of design D4 (the connectors package declares the real ones). */
export const KEYWORDS: Readonly<Record<string, ReviewKeywords>> = {
  google_sheets: {
    nouns: ['sheet', 'bảng tính', 'bảng', 'excel', 'file'],
    verbs: {
      write: ['cập nhật', 'ghi', 'nhập liệu', 'thêm dòng', 'điền', 'sửa'],
      draft: ['soạn', 'nháp', 'chuẩn bị'],
      read: ['đọc', 'xem', 'tra', 'tổng hợp', 'tóm tắt', 'báo cáo', 'đối chiếu', 'theo dõi'],
    },
  },
  email: {
    nouns: ['email', 'mail', 'thư', 'hộp thư'],
    verbs: {
      write: ['gửi', 'trả lời', 'phản hồi'],
      draft: ['soạn', 'nháp', 'chuẩn bị'],
      read: ['đọc', 'xem', 'tra', 'tổng hợp', 'tóm tắt', 'báo cáo', 'đối chiếu', 'theo dõi'],
    },
  },
};
