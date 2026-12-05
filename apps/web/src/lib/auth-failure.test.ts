import { describe, expect, it } from 'vitest';
import { classifyAuthCall, SIGN_OUT_FAILURE_MESSAGE } from './auth-failure.ts';

const resolve = (result: object) => () => Promise.resolve(result);

describe('classifyAuthCall', () => {
  it('is ok when the server answers without an error', async () => {
    expect(await classifyAuthCall(resolve({ error: null }))).toBe('ok');
    expect(await classifyAuthCall(resolve({ data: { success: true } }))).toBe('ok');
  });

  it('is refused on a 4xx answer', async () => {
    expect(await classifyAuthCall(resolve({ error: { status: 403 } }))).toBe('refused');
    expect(await classifyAuthCall(resolve({ error: { status: 400 } }))).toBe('refused');
  });

  it('is a server error on a 5xx answer, so a proxy 502 is not reported as a refusal', async () => {
    expect(await classifyAuthCall(resolve({ error: { status: 500 } }))).toBe('server');
    expect(await classifyAuthCall(resolve({ error: { status: 502 } }))).toBe('server');
  });

  it('is network when the error carries no status', async () => {
    expect(await classifyAuthCall(resolve({ error: { status: 0 } }))).toBe('network');
    expect(await classifyAuthCall(resolve({ error: {} }))).toBe('network');
  });

  it('is network when the call throws', async () => {
    const thrown = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await classifyAuthCall(thrown)).toBe('network');
  });
});

describe('SIGN_OUT_FAILURE_MESSAGE', () => {
  it('never tells a refused or failing server to check the network', () => {
    expect(SIGN_OUT_FAILURE_MESSAGE.refused).toBe('shell.signOut.refused');
    expect(SIGN_OUT_FAILURE_MESSAGE.server).toBe('app.error.generic');
    expect(SIGN_OUT_FAILURE_MESSAGE.network).toBe('shell.signOut.failed');
  });
});
