/**
 * Fixed replies a bot sends on a chat app (change add-channel-telegram design D8). Never
 * model output, never cost credit. Vietnamese only, kept here, not in adapters (CLAUDE.md).
 */

export const CHANNEL_TEXTS = {
  linkInstructions: (input: { workerName: string; code: string | null; linkUrl: string }) =>
    input.code
      ? `Chào bạn, mình là ${input.workerName}. Để mình nhận việc từ bạn, hãy ghép tài khoản: vào ${input.linkUrl} và nhập mã ${input.code} trong 10 phút.`
      : `Chào bạn, mình là ${input.workerName}. Bạn đã xin nhiều mã ghép trong giờ qua; hãy dùng mã gần nhất hoặc thử lại sau ít phút tại ${input.linkUrl}.`,
  linkInGroup: (botUsername: string) =>
    `Bạn chưa ghép tài khoản. Hãy nhắn riêng cho @${botUsername} để ghép.`,
  linkConfirmed: (input: { memberName: string; maskedEmail: string; app?: 'Telegram' | 'Zalo' }) =>
    `Đã ghép tài khoản ${input.app ?? 'Telegram'} này với ${input.memberName} (${input.maskedEmail}). Không phải bạn? Hãy báo Admin của công ty.`,
  groupNotRegistered: (workerName: string) =>
    `Nhóm này chưa được đăng ký cho ${workerName}. Admin của công ty cần đăng ký nhóm trên web.`,
  textOnly: () => 'Mình chưa đọc được file, ảnh hay tin thoại. Vui lòng gửi văn bản.',
  /** Zalo drops the words sent with a link (change add-channel-zalo-dm D3). */
  zaloLinkMessage: () =>
    'Zalo không gửi kèm lời nhắn khi tin có link. Vui lòng gõ yêu cầu không kèm link, hoặc gửi qua web chat.',
  /** Zalo does not resend a message the webhook failed on (D2): ask the person to. */
  receiveFailed: () => 'Có lỗi khi nhận tin, vui lòng gửi lại.',
  sentPrivately: (memberName: string) => `Đã gửi riêng cho ${memberName}.`,
  sentPrivatelyInPart: (memberName: string) =>
    `Đã gửi riêng cho ${memberName} nhưng chưa gửi được hết. Vui lòng hỏi lại.`,
  cannotSendPrivately: (botUsername: string) =>
    `Không gửi riêng được. Hãy nhắn riêng cho @${botUsername} rồi hỏi lại.`,
} as const;

/** "nguyen.a@congty.vn" → "ng***@congty.vn" for the link confirmation. */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}
