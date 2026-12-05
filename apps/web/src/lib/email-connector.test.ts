import { describe, expect, it } from 'vitest';
import {
  credentialFields,
  domainOf,
  emailCredentialsText,
  emailFormFrom,
  emailFormReady,
  emptyEmailForm,
  filterOf,
  isOutside,
  parseRecipients,
  parseSenders,
  wholeMailbox,
  withPreset,
} from './email-connector.ts';

describe('email form (change add-connector-email D11)', () => {
  it('a preset fills its servers; "Khác" keeps what was typed', () => {
    const gmail = emptyEmailForm();
    expect(gmail).toMatchObject({ imapHost: 'imap.gmail.com', smtpHost: 'smtp.gmail.com' });
    const zoho = withPreset(gmail, 'zoho');
    expect(zoho).toMatchObject({ preset: 'zoho', imapHost: 'imap.zoho.com', smtpPort: 465 });
    const other = withPreset({ ...zoho, imapHost: 'mail.congty.vn' }, 'other');
    expect(other).toMatchObject({ preset: 'other', imapHost: 'mail.congty.vn' });
  });

  it('sends the credentials once as JSON, trimmed; username only when typed', () => {
    const form = {
      ...emptyEmailForm('other'),
      address: ' banhang@congty.vn ',
      password: ' p w ',
      imapHost: 'imap.congty.vn ',
      smtpHost: 'smtp.congty.vn',
      smtpPort: 587 as const,
    };
    expect(JSON.parse(emailCredentialsText(form))).toEqual({
      preset: 'other',
      address: 'banhang@congty.vn',
      password: ' p w ',
      imap: { host: 'imap.congty.vn', port: 993 },
      smtp: { host: 'smtp.congty.vn', port: 587 },
    });
    expect(JSON.parse(emailCredentialsText({ ...form, username: 'bh' })).username).toBe('bh');
  });

  it('is ready only with address, password and both servers', () => {
    const form = { ...emptyEmailForm(), address: 'a@b.vn' };
    expect(emailFormReady(form)).toBe(false);
    expect(emailFormReady({ ...form, password: 'x' })).toBe(true);
    expect(emailFormReady({ ...form, password: 'x', smtpHost: ' ' })).toBe(false);
  });

  it('"Đổi mật khẩu" starts from what the API shows, never a password', () => {
    const form = emailFormFrom({
      address: 'banhang@congty.vn',
      imapHost: 'imap.gmail.com',
      smtpHost: 'smtp.gmail.com',
      preset: 'gmail',
    });
    expect(form).toMatchObject({ preset: 'gmail', address: 'banhang@congty.vn', password: '' });
    expect(emailFormFrom({ preset: 'yahoo' }).preset).toBe('other');
  });

  it('names the credential fields a 400 points at', () => {
    expect(
      credentialFields(['credentials.imap.host', 'config.folder', 'credentials.imap.host']),
    ).toEqual(['imap.host']);
  });
});

describe('email filters', () => {
  it('parses senders: lines, commas, semicolons; lower-case, no duplicates', () => {
    expect(parseSenders('Dathang@MinhPhat.vn\n@battrang.vn; @battrang.vn, ')).toEqual({
      senders: ['dathang@minhphat.vn', '@battrang.vn'],
      invalid: [],
    });
    expect(parseSenders('minhphat.vn, @x').invalid).toEqual(['minhphat.vn', '@x']);
  });

  it('reads a stored filter, or null when the config is not one', () => {
    expect(filterOf({ folder: 'INBOX', senders: ['@a.vn', 3] })).toEqual({
      folder: 'INBOX',
      senders: ['@a.vn'],
    });
    expect(filterOf(null)).toBeNull();
    expect(filterOf({ folder: 'INBOX' })).toBeNull();
  });

  it('the whole mailbox is an \\All folder with no sender', () => {
    expect(wholeMailbox(['\\All'], [])).toBe(true);
    expect(wholeMailbox(['\\All'], ['@a.vn'])).toBe(false);
    expect(wholeMailbox([], [])).toBe(false);
  });
});

describe('email approvals', () => {
  it('marks recipients outside the mailbox domain', () => {
    expect(domainOf('Ban.Hang@CongTy.vn')).toBe('congty.vn');
    expect(domainOf('none')).toBe('');
    expect(isOutside('khach@minhphat.vn', 'banhang@congty.vn')).toBe(true);
    expect(isOutside('ke.toan@CONGTY.vn', 'banhang@congty.vn')).toBe(false);
    expect(isOutside('a@b.vn', 'no-domain')).toBe(false);
  });

  it('turns the edited To / Cc text into a list', () => {
    expect(parseRecipients(' A@x.vn, b@y.vn;c@z.vn  ')).toEqual(['a@x.vn', 'b@y.vn', 'c@z.vn']);
    expect(parseRecipients('  ')).toEqual([]);
  });
});
