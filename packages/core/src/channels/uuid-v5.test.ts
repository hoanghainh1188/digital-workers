import { describe, expect, it } from 'vitest';
import { CHANNEL_MESSAGE_NAMESPACE, uuidV5 } from './uuid-v5.ts';

describe('uuidV5', () => {
  it('matches the RFC 9562 example (DNS namespace, "www.example.com")', () => {
    expect(uuidV5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
  });

  it('is stable per name and differs between names', () => {
    const a = uuidV5('c:1:2', CHANNEL_MESSAGE_NAMESPACE);
    expect(a).toBe(uuidV5('c:1:2', CHANNEL_MESSAGE_NAMESPACE));
    expect(a).not.toBe(uuidV5('c:1:3', CHANNEL_MESSAGE_NAMESPACE));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
