import { describe, expect, it } from 'vitest';
import { vi } from '../i18n/vi.ts';
import { ApiError } from './api.ts';
import {
  type ConnectionView,
  connectorErrorMessage,
  type GrantView,
  grantableResources,
  keyFields,
  type ResourceView,
  serviceAccountEmail,
  sharedWith,
} from './connectors.ts';

const resource = (id: string): ResourceView => ({
  id,
  externalId: `g-${id}`,
  title: `File ${id}`,
  addedByName: 'Lan',
  createdAt: '2026-12-01T00:00:00.000Z',
  grantCount: 0,
});

const grant = (resourceId: string): GrantView => ({
  resourceId,
  connectorKey: 'google_sheets',
  title: `File ${resourceId}`,
  level: 'read',
  grantedByName: 'Lan',
  updatedAt: '2026-12-01T00:00:00.000Z',
});

const connection: ConnectionView = {
  status: 'active',
  configured: true,
  publicInfo: { serviceAccountEmail: 'dw@acme.iam.gserviceaccount.com', projectId: 'acme' },
  checkedAt: '2026-12-01T00:00:00.000Z',
  files: 0,
  grants: 0,
};

describe('connectors helpers (task 7.1)', () => {
  it('reads the service account email, empty when not connected', () => {
    expect(serviceAccountEmail(connection)).toBe('dw@acme.iam.gserviceaccount.com');
    expect(serviceAccountEmail(null)).toBe('');
  });

  it('offers only files the worker holds no grant on', () => {
    const offered = grantableResources([resource('a'), resource('b'), resource('c')], [grant('b')]);
    expect(offered.map((file) => file.id)).toEqual(['a', 'c']);
  });

  it('names key fields without the credentials prefix; none means not JSON', () => {
    expect(keyFields(['credentials.private_key', 'credentials.client_email'])).toEqual([
      'private_key',
      'client_email',
    ]);
    expect(keyFields(['credentials'])).toEqual([]);
  });

  it('rebuilds the not-shared sentence with the email from details', () => {
    const error = new ApiError(422, 'NOT_SHARED', {
      serviceAccountEmail: 'dw@acme.iam.gserviceaccount.com',
    });
    expect(connectorErrorMessage(error)).toBe(
      'Hãy chia sẻ file cho dw@acme.iam.gserviceaccount.com rồi thử lại.',
    );
    expect(sharedWith({ serviceAccountEmail: 'not an email' })).toBeNull();
  });

  it('a bad key names the fields only; a paste that is not JSON says so', () => {
    const bad = new ApiError(400, 'VALIDATION_ERROR', [
      { path: 'credentials.private_key', message: 'invalid' },
    ]);
    expect(connectorErrorMessage(bad)).toBe('Khoá thiếu hoặc sai các trường: private_key.');
    const notJson = new ApiError(400, 'VALIDATION_ERROR', [
      { path: 'credentials', message: 'not JSON' },
    ]);
    expect(connectorErrorMessage(notJson)).toBe('Nội dung dán vào không phải file khoá JSON.');
  });

  it('other codes use the shared error sentences', () => {
    expect(connectorErrorMessage(new ApiError(400, 'NOT_A_LINK'))).toBe(
      'Link này không phải link Google Sheets.',
    );
    expect(connectorErrorMessage(new TypeError('fetch failed'))).toBe(
      'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.',
    );
  });
});

describe('connectorErrorMessage for email (change add-connector-email D11)', () => {
  it('uses the email sentence of a code before the shared one', () => {
    expect(connectorErrorMessage(new ApiError(422, 'CREDENTIALS_REJECTED'), 'email')).toBe(
      vi['connectors.email.error.CREDENTIALS_REJECTED'],
    );
    expect(connectorErrorMessage(new ApiError(422, 'CANNOT_OPEN'), 'email')).toBe(
      vi['connectors.email.error.CANNOT_OPEN'],
    );
  });

  it('never applies the Sheets key-field sentence to email', () => {
    const bad = new ApiError(400, 'VALIDATION_ERROR', [
      { path: 'credentials.password', message: 'invalid' },
    ]);
    expect(connectorErrorMessage(bad, 'email')).not.toContain('Khoá');
  });
});
