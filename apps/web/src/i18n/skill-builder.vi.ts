/**
 * Skill builder (change add-skill-builder-vi D7, D11): api error codes (`error.*`, upper case)
 * and the codes the runner stores in the session (`builder.error.*`, lower case), so the
 * screen of change 14b shows them in Vietnamese.
 */
export const skillBuilderVi = {
  'error.CREDIT_EXHAUSTED': 'Công ty đã hết credit.',
  'error.DAILY_CAP': 'Hôm nay bạn đã dùng hết {maxVndPerDay}đ cho trình tạo kỹ năng.',
  'error.SESSION_CAP': 'Phiên này đã dùng hết {maxVnd}đ.',
  'error.TRIAL_CAP': 'Đã chạy thử {maxTrials} lần trong phiên này.',
  'error.BUSY': 'Trợ lý đang làm, chờ xong rồi gửi.',
  'error.NOT_STARTED': 'Bấm bắt đầu trước khi gửi câu trả lời.',
  'error.ALREADY_STARTED': 'Trợ lý đã bắt đầu phiên này.',
  'error.EDIT_FILES_LOCKED': 'Phiên sửa chỉ sửa SKILL.md.',
  'error.TOO_MANY_FILES': 'Tối đa {max} file đi kèm.',
  'error.TEST_DATA_LIMIT': 'Tối đa {max} bộ dữ liệu giả.',
  'error.TEST_DATA_TOO_LARGE': 'Các bộ dữ liệu giả tối đa 8 KB tất cả.',
  'error.TEST_DATA_NOT_FOUND': 'Không tìm thấy bộ dữ liệu giả này.',
  'error.SKILL_CHANGED': 'Kỹ năng đã có bản mới hơn, mở lại để sửa trên bản mới.',

  'builder.error.session_cap': 'Phiên này đã dùng hết hạn mức tiền. Vẫn sửa tay và lưu được.',
  'builder.error.daily_cap':
    'Hôm nay bạn đã dùng hết hạn mức cho trình tạo kỹ năng. Vẫn sửa tay và lưu được.',
  'builder.error.trial_cap': 'Đã hết lượt chạy thử của phiên này.',
  'builder.error.credit_exhausted': 'Công ty đã hết credit. Vẫn sửa tay và lưu được.',
  'builder.error.reply_error': 'Trợ lý trả lời chưa đúng mẫu, bản nháp giữ nguyên. Gửi lại nhé.',
  'builder.error.model_error': 'Không gọi được trợ lý lúc này. Thử lại sau ít phút.',
  'builder.note.scripts_not_run': 'Chạy script chưa hỗ trợ khi chạy thử.',
  'builder.stop.answer': 'Đã trả lời',
  'builder.stop.max_steps': 'Dừng vì vượt số bước',
  'builder.stop.max_seconds': 'Dừng vì quá thời gian',
  'builder.stop.max_charge': 'Dừng vì chạm trần chi phí mỗi lần chạy',
  'builder.stop.session_cap': 'Dừng vì phiên đã dùng hết hạn mức tiền',
  'builder.stop.daily_cap': 'Dừng vì hết hạn mức hôm nay',
  'builder.stop.credit_exhausted': 'Dừng vì công ty hết credit',
  'builder.stop.error': 'Dừng vì có lỗi',
} as const;
