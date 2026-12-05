import { CONNECTOR_ERROR_CODES } from '@dw/core/connectors';
import { describe, expect, it } from 'vitest';
import {
  credentialErrorFields,
  cutText,
  decodeCharset,
  EMAIL_API_TEXTS,
  EMAIL_ERRORS,
  EMAIL_TEXTS,
  emailCredentials,
  emailFilter,
  emailIdentity,
  emailPublicInfo,
  filterExternalId,
  formatSize,
  htmlToText,
  isBlockedAddress,
  listAttachments,
  MAX_MAIL_BYTES,
  normalizeFilter,
  pickTextPart,
  resolveMailHost,
  type StructureNode,
  senderMatches,
} from '../src/index.ts';

const SECRET = 'mat-khau-ung-dung-bi-mat';
const creds = {
  preset: 'gmail',
  address: 'BanHang@CongTy.vn',
  password: SECRET,
  imap: { host: 'imap.gmail.com', port: 993 },
  smtp: { host: 'smtp.gmail.com', port: 465 },
};

describe('email credentials (task 4.1, D2)', () => {
  it('accepts a preset and gives identity / public info without the password', () => {
    const parsed = emailCredentials.parse(creds);
    expect(emailIdentity(parsed)).toBe('banhang@congty.vn');
    const info = emailPublicInfo(parsed);
    expect(info).toEqual({
      address: 'banhang@congty.vn',
      imapHost: 'imap.gmail.com',
      smtpHost: 'smtp.gmail.com',
      preset: 'gmail',
    });
    expect(JSON.stringify(info)).not.toContain(SECRET);
  });

  it.each([
    ['SMTP port 25', { smtp: { host: 'smtp.gmail.com', port: 25 } }, 'smtp.port'],
    ['a raw IP', { imap: { host: '10.0.0.5', port: 993 } }, 'imap.host'],
    ['localhost', { imap: { host: 'localhost', port: 993 } }, 'imap.host'],
    ['mail.localhost', { smtp: { host: 'mail.localhost', port: 465 } }, 'smtp.host'],
    ['an unknown field', { bcc: 'x@evil.com' }, '(root)'],
  ])('refuses %s and names the field only', (_label, change, field) => {
    const result = emailCredentials.safeParse({ ...creds, ...change });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(credentialErrorFields(result.error.issues)).toContain(field);
    expect(JSON.stringify(credentialErrorFields(result.error.issues))).not.toContain(SECRET);
  });
});

describe('mail host check (task 4.2, D3)', () => {
  const lookup =
    (...addresses: string[]) =>
    async () =>
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

  it.each([
    '10.0.0.5',
    '127.0.0.1',
    '169.254.169.254',
    '::1',
    '::ffff:192.168.1.1',
    '::ffff:c0a8:101',
    '::',
    '::a00:5',
    '::808:808',
    '0.0.0.0',
    '64:ff9b::a00:5',
    '64:ff9b:1::1',
    '2002:a00:5::1',
    '2001:0:4136:e378::1',
    '2001:db8::1',
    '192.0.0.8',
    '192.0.2.1',
    '198.51.100.7',
    '203.0.113.9',
    '100.64.0.1',
    '172.16.4.4',
    '192.168.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '240.0.0.1',
    'fc00::1',
    'fd12::1',
    'fe80::1',
    'ff02::1',
  ])('blocks %s', async (address) => {
    expect(isBlockedAddress(address)).toBe(true);
    expect(await resolveMailHost('mail.congty.vn', lookup(address))).toEqual({
      ok: false,
      code: 'host_blocked',
    });
  });

  it('blocks when only one of several addresses is internal', async () => {
    const result = await resolveMailHost('mail.congty.vn', lookup('142.250.4.108', '10.0.0.5'));
    expect(result).toEqual({ ok: false, code: 'host_blocked' });
  });

  it('returns the checked IP and the name for TLS when public', async () => {
    expect(
      await resolveMailHost('imap.gmail.com', lookup('142.250.4.108', '2607:f8b0:4023::6c')),
    ).toEqual({ ok: true, ip: '142.250.4.108', servername: 'imap.gmail.com' });
  });

  it('a raw IP host or a failed lookup never connects', async () => {
    expect(await resolveMailHost('8.8.8.8', lookup('8.8.8.8'))).toMatchObject({ ok: false });
    expect(
      await resolveMailHost('mail.congty.vn', async () => {
        throw new Error('ENOTFOUND');
      }),
    ).toEqual({ ok: false, code: 'unavailable' });
  });
});

describe('mail text (task 4.4, D6, D9)', () => {
  it('turns HTML into text without scripts, styles or images', () => {
    const text = htmlToText(
      '<html><head><title>x</title><style>p{}</style></head><body><script>alert(1)</script>' +
        '<p>Chào&nbsp;anh,</p><div>Đơn <b>số 12</b> &amp; 13</div><img src="x.png">' +
        '<a href="https://x.vn/don">xem đơn</a><!-- ẩn --></body></html>',
    );
    expect(text).toBe('Chào anh,\n\nĐơn số 12 & 13\nxem đơn (https://x.vn/don)');
    expect(text).not.toMatch(/alert|p\{|x\.png|ẩn/);
  });

  it('decodes windows-1258 Vietnamese', () => {
    // "Tiếng Việt" in windows-1258: base letters + combining tone marks.
    const bytes = Uint8Array.from([
      0x54, 0x69, 0xea, 0xec, 0x6e, 0x67, 0x20, 0x56, 0x69, 0xea, 0xf2, 0x74,
    ]);
    expect(decodeCharset(bytes, 'windows-1258').normalize('NFC')).toBe('Tiếng Việt');
    expect(decodeCharset(Buffer.from('ổn'), 'x-unknown')).toBe('ổn');
  });

  const structure: StructureNode = {
    type: 'multipart/mixed',
    childNodes: [
      {
        type: 'multipart/alternative',
        childNodes: [
          { part: '1.1', type: 'text/html', parameters: { charset: 'utf-8' } },
          { part: '1.2', type: 'text/plain', parameters: { charset: 'windows-1258' } },
        ],
      },
      {
        part: '2',
        type: 'application/pdf',
        disposition: 'attachment',
        dispositionParameters: { filename: 'bao-gia.pdf' },
        size: 240 * 1024,
      },
    ],
  };

  it('prefers text/plain and lists a PDF by name, type and size only', () => {
    expect(pickTextPart(structure)).toEqual({ part: '1.2', html: false, charset: 'windows-1258' });
    expect(listAttachments(structure)).toEqual([
      { name: 'bao-gia.pdf', type: 'application/pdf', size: 240 * 1024 },
    ]);
    expect(formatSize(240 * 1024)).toBe('240 KB');
  });

  it('cuts 100 KB to 32 KB on a character boundary', () => {
    const cut = cutText('ộ'.repeat(40_000));
    expect(cut.cut).toBe(true);
    expect(Buffer.byteLength(cut.text, 'utf8')).toBeLessThanOrEqual(MAX_MAIL_BYTES);
    expect(cut.text).not.toContain('�');
    expect(cutText('ngắn')).toEqual({ text: 'ngắn', cut: false });
  });
});

describe('email filter (task 4.5, D4)', () => {
  const filter = emailFilter.parse({ folder: 'INBOX', senders: ['@b.vn', 'ke@toan.vn'] });

  it('matches exact addresses and exact domains only', () => {
    expect(senderMatches(filter, 'don@b.vn')).toBe(true);
    expect(senderMatches(filter, 'KE@TOAN.VN')).toBe(true);
    expect(senderMatches(filter, 'x@b.vn.evil.com')).toBe(false);
    expect(senderMatches(filter, 'x@sub.b.vn')).toBe(false);
    expect(senderMatches(filter, 'ke@toan.vn.evil.com')).toBe(false);
    expect(senderMatches(filter, null)).toBe(false);
    expect(senderMatches({ folder: 'INBOX', senders: [] }, null)).toBe(true);
  });

  it('gives the same externalId whatever the order or case of senders', () => {
    const a = emailFilter.parse({ folder: 'INBOX', senders: ['@B.vn', 'ke@toan.vn', '@b.vn'] });
    const b = emailFilter.parse({ folder: 'INBOX', senders: ['ke@toan.vn', '@b.vn'] });
    expect(normalizeFilter(a)).toEqual({ folder: 'INBOX', senders: ['@b.vn', 'ke@toan.vn'] });
    expect(filterExternalId(a)).toBe(filterExternalId(b));
    expect(filterExternalId({ folder: 'Sent', senders: [] })).not.toBe(filterExternalId(b));
  });

  it('refuses more than 50 senders or a bad sender', () => {
    expect(
      emailFilter.safeParse({
        folder: 'INBOX',
        senders: Array.from({ length: 51 }, (_, i) => `a${i}@b.vn`),
      }).success,
    ).toBe(false);
    expect(emailFilter.safeParse({ folder: 'INBOX', senders: ['b.vn'] }).success).toBe(false);
  });
});

describe('email texts (task 6.1)', () => {
  it('has a sentence for every error code and none names Google Sheets', () => {
    for (const code of CONNECTOR_ERROR_CODES) expect(EMAIL_ERRORS[code]).toMatch(/\S/);
    const all = JSON.stringify([EMAIL_ERRORS, EMAIL_API_TEXTS, EMAIL_TEXTS.levels]);
    expect(all).not.toContain('Google Sheets');
    expect(EMAIL_TEXTS.levels).toEqual({ read: 'đọc', draft: 'soạn nháp', write: 'gửi thư' });
    expect(EMAIL_API_TEXTS.identityTaken).toBe('Hộp thư này đã được dùng ở nơi khác');
    expect(EMAIL_API_TEXTS.credentialsRejected).toBe(
      'Máy chủ thư không chấp nhận email hoặc mật khẩu này',
    );
    expect(EMAIL_ERRORS.host_blocked).toBe('Máy chủ thư không hợp lệ');
    expect(EMAIL_ERRORS.message_not_found).toBe('Không tìm thấy thư này');
    expect(EMAIL_ERRORS.auth_failed).toBe('Kết nối email cần kiểm tra lại');
  });
});
