import { afterEach, describe, expect, it } from 'vitest';
import { clearTokenCache, GOOGLE_TOKEN_URI } from '../src/google-sheets/auth.ts';
import { createSheetsClient } from '../src/google-sheets/client.ts';
import { TEST_KEY } from './keys.ts';

interface Seen {
  readonly url: string;
  readonly method: string;
  readonly body: string | null;
}

function fakeFetch(answer: (url: string) => Response, seen: Seen[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === GOOGLE_TOKEN_URI) return Response.json({ access_token: 'tok', expires_in: 3600 });
    seen.push({ url, method: init?.method ?? 'GET', body: (init?.body as string) ?? null });
    return answer(url);
  }) as typeof fetch;
}

const signal = new AbortController().signal;

describe('Sheets client (task 3.3)', () => {
  afterEach(() => clearTokenCache());

  it.each([
    [401, 'auth_failed'],
    [403, 'not_shared'],
    [404, 'not_found'],
    [429, 'unavailable'],
    [503, 'unavailable'],
  ])('maps HTTP %i to %s and logs only code and status', async (status, code) => {
    const logged: unknown[] = [];
    const client = createSheetsClient(TEST_KEY, {
      fetchFn: fakeFetch(
        () => new Response('{"error":{"message":"Ô B2 = 123.000.000đ"}}', { status }),
        [],
      ),
      onError: (info) => logged.push(info),
    });
    expect(await client.getValues('sheet-id', "'Tháng 12'!A1:B2", signal)).toEqual({
      ok: false,
      code,
    });
    expect(logged).toEqual([{ code, status }]);
    expect(JSON.stringify(logged)).not.toContain('123.000.000');
  });

  it('writes RAW and appends inserting rows', async () => {
    const seen: Seen[] = [];
    const client = createSheetsClient(TEST_KEY, {
      fetchFn: fakeFetch(
        (url) =>
          url.includes(':append')
            ? Response.json({ updates: { updatedRange: 'x', updatedRows: 1 } })
            : Response.json({ updatedRange: 'x', updatedCells: 1 }),
        seen,
      ),
    });
    await client.updateValues(
      'id',
      "'T'!D5",
      [['=IMPORTXML("https://la.example/x","//a")']],
      signal,
    );
    await client.appendValues('id', "'T'!A1", [['a', 1, true, null]], signal);
    expect(seen[0]?.url).toContain('valueInputOption=RAW');
    expect(seen[0]?.method).toBe('PUT');
    expect(JSON.parse(seen[0]?.body ?? '{}').values).toEqual([
      ['=IMPORTXML("https://la.example/x","//a")'],
    ]);
    expect(seen[1]?.url).toContain(':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS');
    expect(JSON.parse(seen[1]?.body ?? '{}').values).toEqual([['a', 1, true, '']]);
  });

  it('reads formatted values, never formulas', async () => {
    const seen: Seen[] = [];
    const client = createSheetsClient(TEST_KEY, {
      fetchFn: fakeFetch(() => Response.json({ range: "'T'!A1:B1", values: [['1', 2]] }), seen),
    });
    expect(await client.getValues('id', "'T'!A1:B1", signal)).toEqual({
      ok: true,
      value: { range: "'T'!A1:B1", values: [['1', '2']] },
    });
    expect(seen[0]?.url).toContain('valueRenderOption=FORMATTED_VALUE');
  });

  it('a network failure is unavailable', async () => {
    const client = createSheetsClient(TEST_KEY, {
      fetchFn: (async (input: string | URL | Request) => {
        if (String(input) === GOOGLE_TOKEN_URI)
          return Response.json({ access_token: 't', expires_in: 3600 });
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    });
    expect(await client.spreadsheet('id', signal)).toEqual({ ok: false, code: 'unavailable' });
  });
});
