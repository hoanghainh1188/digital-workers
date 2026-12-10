import { signupInput } from '@dw/core/schemas';
import { describe, expect, it } from 'vitest';
import { ApiError } from './api.ts';
import {
  apiErrorMessage,
  fieldErrorMessage,
  fromZodIssues,
  missingSectionsOf,
  toFieldErrors,
} from './form-errors.ts';

const valid = {
  companyName: 'Gốm An Phú',
  name: 'Nguyễn An',
  email: 'an@example.com',
  password: 'gom an phu bat trang',
};

function errorsFor(input: object) {
  const result = signupInput.safeParse({ ...valid, ...input });
  return result.success ? {} : toFieldErrors(fromZodIssues(result.error.issues));
}

describe('Zod error → Vietnamese field message', () => {
  it('short password', () => {
    expect(errorsFor({ password: 'abcdefgh1' })).toEqual({
      password: 'Mật khẩu cần ít nhất 10 ký tự.',
    });
  });

  it('common password', () => {
    expect(errorsFor({ password: '1234567890' }).password).toBe(
      'Mật khẩu này quá dễ đoán. Hãy chọn cụm từ khác.',
    );
  });

  it('empty company name uses the field-specific text', () => {
    expect(errorsFor({ companyName: '' })).toEqual({ companyName: 'Nhập tên công ty.' });
  });

  it('invalid email and phone', () => {
    expect(errorsFor({ email: 'not-an-email', phone: 'abc' })).toEqual({
      email: 'Email chưa đúng định dạng.',
      phone: 'Số điện thoại chưa đúng.',
    });
  });

  it('keeps only the first message per field and handles API details', () => {
    expect(
      toFieldErrors([
        { path: 'password', message: 'password_too_short' },
        { path: 'password', message: 'password_common' },
      ]),
    ).toEqual({ password: 'Mật khẩu cần ít nhất 10 ký tự.' });
  });

  it('unknown codes fall back to a generic message', () => {
    expect(fieldErrorMessage('x', 'weird_code')).toBe('Giá trị chưa hợp lệ.');
  });

  describe('invitation quota (0.2 #143)', () => {
    it('quota exceeded with a retry time names the Vietnam time', () => {
      const error = new ApiError(429, 'INVITATION_QUOTA_EXCEEDED', {
        retryAfter: '2026-11-29T03:05:00.000Z',
      });
      const text = apiErrorMessage(error);
      expect(text).toContain('Gửi tiếp được từ');
      expect(text).toContain('10:05');
      expect(text).toMatch(/29.11/);
    });

    it('quota exceeded without a retry time asks to send fewer', () => {
      expect(
        apiErrorMessage(new ApiError(429, 'INVITATION_QUOTA_EXCEEDED', { retryAfter: null })),
      ).toBe('Công ty đã gửi đủ số lời mời cho phép trong 24 giờ. Bớt số người hoặc thử lại sau.');
    });

    it('resend limited: too soon vs. used up', () => {
      expect(
        apiErrorMessage(
          new ApiError(429, 'INVITATION_RESEND_LIMITED', {
            retryAfter: '2026-11-29T03:05:00.000Z',
          }),
        ),
      ).toContain('Gửi lại được từ');
      expect(
        apiErrorMessage(new ApiError(429, 'INVITATION_RESEND_LIMITED', { retryAfter: null })),
      ).toBe('Lời mời này đã gửi lại đủ 3 lần. Huỷ lời mời rồi mời lại nếu cần.');
    });
  });
});

describe('missingSectionsOf (change add-skill-builder-ui D7)', () => {
  it('reads the sections of a 422 missing_sections, in order', () => {
    const error = new ApiError(422, 'missing_sections', {
      count: 2,
      sections: ['Các bước', 'Kết quả trả về'],
    });
    expect(missingSectionsOf(error)).toEqual(['Các bước', 'Kết quả trả về']);
  });

  it('null for other errors and for details without sections', () => {
    expect(missingSectionsOf(new ApiError(409, 'DRAFT_CHANGED'))).toBeNull();
    expect(missingSectionsOf(new ApiError(422, 'missing_sections', { count: 1 }))).toBeNull();
    expect(missingSectionsOf(new Error('x'))).toBeNull();
  });
});
