import type { ScriptErrorCode } from './script-limits.ts';
import {
  SCRIPT_INPUT_MAX_FILES,
  SCRIPT_RUN_MAX_MS,
  SCRIPT_RUNS_PER_TASK,
  SCRIPT_TRIALS_PER_REVIEW,
} from './script-limits.ts';

/** Vietnamese sentences of skill script runs (change add-skill-scripts task 2.1). */
export const SCRIPT_ERROR_TEXTS: Readonly<Record<ScriptErrorCode, string>> = {
  sandbox_unavailable:
    'Chưa chạy được script với mô hình hiện tại: chỉ mô hình của Anthropic chạy được script.',
  no_sandbox_price: 'Chưa có giá chạy script nên chưa chạy được. Hãy báo quản trị platform.',
  no_model_price: 'Chưa có giá cho mô hình nên chưa chạy được script. Hãy báo quản trị platform.',
  insufficient_credit: 'Hết credit nên không chạy được script. Hãy nạp thêm credit.',
  input_too_large: `File đầu vào quá giới hạn: tối đa ${SCRIPT_INPUT_MAX_FILES} file, tổng 10 MB.`,
  script_not_found: 'Không có script này trong version kỹ năng.',
  script_timeout: `Script chạy quá ${SCRIPT_RUN_MAX_MS / 1000} giây nên đã bị dừng.`,
  stopped: 'Lần chạy đã bị dừng.',
  output_too_large: 'File kết quả quá giới hạn (tối đa 10 file, tổng 20 MB) nên không lấy về.',
  execution_time_exceeded: 'Lệnh trong sandbox chạy quá thời gian cho phép của nhà cung cấp.',
  tool_error: 'Công cụ chạy code của nhà cung cấp báo lỗi. Xem nhật ký để biết mã lỗi.',
  provider_error: 'Nhà cung cấp mô hình báo lỗi khi chạy script.',
  interrupted: 'Lần chạy bị gián đoạn (hệ thống khởi động lại) và không chạy tiếp.',
};

/** Errors the worker's model sees from run_skill_script (spec skill-scripts). */
export const SCRIPT_TOOL_TEXTS = {
  probationSampleOnly: 'Nhân viên số thử việc chỉ chạy script với dữ liệu mẫu của kỹ năng.',
  notScriptReviewed: 'Version kỹ năng này chưa qua kiểm duyệt script nên chưa chạy được.',
  tooManyRuns: `Đã chạy script tối đa ${SCRIPT_RUNS_PER_TASK} lần trong việc này.`,
  sendLinkHint: 'Gửi link tải cho người giao việc bằng [[file:<id>]].',
  /** `load_skill` of a skill with scripts (D5). */
  scriptsHeading: '## Script',
  canRun: 'Chạy script bằng công cụ run_skill_script.',
  probationNote:
    'Bạn đang thử việc: chỉ chạy script với file có sẵn trong gói kỹ năng (packageInputs), không gửi file tự viết hay yêu cầu riêng.',
  modelUnavailable: 'Script của kỹ năng này chưa chạy được với mô hình hiện tại.',
  /** Tool result (D5). */
  status: {
    succeeded: 'Script chạy xong.',
    timed_out: 'Script chạy quá thời gian nên đã bị dừng.',
    stopped: 'Lần chạy đã bị dừng.',
    output_too_large: 'File kết quả quá giới hạn (tối đa 10 file, tổng 20 MB) nên không lấy về.',
    failed: 'Script không chạy được.',
  },
  outputsHeading: 'File kết quả:',
  noOutputs: 'Không có file kết quả.',
  logHeading: 'Nhật ký (4 KB cuối):',
} as const;

/** Trial-run refusals on the review screen (D8). */
export const SCRIPT_TRIAL_TEXTS = {
  limitReached: `Đã chạy thử tối đa ${SCRIPT_TRIALS_PER_REVIEW} lần cho lần kiểm duyệt này.`,
  alreadyRunning: 'Đang có một lần chạy thử. Hãy chờ xong hoặc dừng nó.',
  badTrialFile: 'File giả không hợp lệ: chỉ nhận file dữ liệu (không nhận .py), tối đa 10 MB.',
  noScriptConditions: 'Lần kiểm duyệt này không có script cần chạy thử.',
  /** Fixed request of a probation run (D5): no free-form text reaches the sandbox. */
  probationInstruction: 'Chạy script với các file mẫu đã chọn.',
} as const;

/** Download of a script run's file (D8, spec data-retention). */
export const SCRIPT_FILE_TEXTS = {
  expired: 'Không tải được: file đã quá 90 ngày nên đã bị xoá.',
} as const;
