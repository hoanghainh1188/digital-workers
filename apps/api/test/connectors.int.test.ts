import { generateKeyPairSync } from 'node:crypto';
import type { AnyConnector } from '@dw/connectors';
import { createFakeSheets, type FakeSheets } from '@dw/connectors/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, type OrgTenant, seedOrg, sqlIn } from './support/org.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/**
 * Connector and grant API (change add-connector-google-sheets tasks 4.1–4.3), against an
 * in-memory Google: one fake Sheets per service account email. No test calls Google.
 */

type App = ReturnType<typeof makeApp>;

const SHEET = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const link = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`;

/** A service account key generated at test time: never committed. */
function serviceAccount(email: string) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const json = JSON.stringify({
    type: 'service_account',
    project_id: 'cong-ty',
    private_key_id: `kid-${Math.random().toString(36).slice(2)}`,
    private_key: pem,
    client_email: email,
    client_id: '1234567890',
    token_uri: 'https://oauth2.googleapis.com/token',
  });
  // The PEM body without its armour lines: no piece of it may leave.
  const body = pem.split('\n').filter((line) => line && !line.startsWith('-----'));
  return { json, pem, body };
}

let accounts = 0;
const newEmail = (label: string) => {
  accounts += 1;
  return `${label}-${accounts}@cong-ty.iam.gserviceaccount.com`;
};

describe('Connector API (change add-connector-google-sheets group 4)', () => {
  let harness: Harness;
  let t: App;
  let a: WorkerTenant;
  let b: OrgTenant;
  /** Google as each service account sees it. */
  const google = new Map<string, FakeSheets>();
  const refused = new Set<string>();

  const sheetsOf = (email: string) => {
    const existing = google.get(email);
    if (existing) return existing;
    const fake = createFakeSheets();
    google.set(email, fake);
    return fake;
  };
  const share = (email: string, id: string, title: string) =>
    sheetsOf(email).files.set(id, { title, shared: true, sheets: new Map([['Tháng 12', []]]) });

  const app = () => t.app;
  const put = (org: OrgTenant, json: string, cookie = org.owner.cookie) =>
    call(app(), 'PUT', '/api/connectors/google_sheets', cookie, { credentials: json });
  const addFile = (org: OrgTenant, id = SHEET, cookie = org.owner.cookie) =>
    call(app(), 'POST', '/api/connectors/google_sheets/resources', cookie, { link: link(id) });

  async function connect(org: OrgTenant, email = newEmail('dw')) {
    const key = serviceAccount(email);
    const res = await put(org, key.json);
    if (res.statusCode !== 200) throw new Error(`connect: ${res.statusCode} ${res.body}`);
    return { email, key };
  }

  async function fileFor(org: OrgTenant, email: string, id = SHEET, title = 'Đơn hàng 2026') {
    share(email, id, title);
    const res = await addFile(org, id);
    if (res.statusCode !== 201) throw new Error(`file: ${res.statusCode} ${res.body}`);
    return res.json().id as string;
  }

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness, {
      connectors: {
        connect: (_connector: AnyConnector, credentials: unknown) => {
          const email = (credentials as { client_email: string }).client_email;
          const fake = sheetsOf(email);
          fake.authFails = refused.has(email);
          return fake;
        },
      },
    });
  }, 120_000);

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  beforeEach(async () => {
    const base = await seedOrg(t, harness, `Công ty A ${Math.random()}`);
    a = await addAccounting(t, harness, base);
    b = await seedOrg(t, harness, `Công ty B ${Math.random()}`);
  });

  it('Admin connects: configured + email only, audit without the key', async () => {
    const email = newEmail('minh-phat');
    const key = serviceAccount(email);
    const res = await put(a, key.json, a.admin.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().connection).toMatchObject({
      status: 'active',
      configured: true,
      publicInfo: { serviceAccountEmail: email, projectId: 'cong-ty' },
      files: 0,
      grants: 0,
    });
    const audits = await auditEventsOf(harness, a.companyId);
    expect(audits.find((e) => e.action === 'connector.connected')?.fields).toEqual([
      'google_sheets',
    ]);
  });

  it('credentials never leave: responses, logs, audit events and the row', async () => {
    const email = newEmail('leak');
    const key = serviceAccount(email);
    const workerId = await workerIn(t, a, 'active');
    const responses = [
      await put(a, key.json),
      await put(a, key.json.replace('"type":"service_account"', '"type":"x"')),
      await put(a, JSON.stringify({ ...JSON.parse(key.json), client_email: undefined })),
      await call(app(), 'GET', '/api/connectors', a.owner.cookie),
      await call(app(), 'POST', '/api/connectors/google_sheets/verify', a.owner.cookie),
    ];
    share(email, SHEET, 'Đơn hàng');
    const file = await addFile(a);
    responses.push(file);
    const resourceId = file.json().id as string;
    responses.push(
      await call(app(), 'GET', '/api/connectors/google_sheets/resources', a.owner.cookie),
      await call(app(), 'PUT', `/api/workers/${workerId}/grants/${resourceId}`, a.owner.cookie, {
        level: 'read',
      }),
      await call(app(), 'GET', `/api/workers/${workerId}/grants`, a.owner.cookie),
      await call(app(), 'DELETE', `/api/workers/${workerId}/grants/${resourceId}`, a.owner.cookie),
      await call(
        app(),
        'DELETE',
        `/api/connectors/google_sheets/resources/${resourceId}`,
        a.owner.cookie,
      ),
      await put(a, key.json, a.manager.cookie),
    );
    const [row] = await sqlIn(
      harness,
      a.companyId,
      'select credentials_sealed, public_info::text as info from connector_connections',
    );
    responses.push(await call(app(), 'DELETE', '/api/connectors/google_sheets', a.owner.cookie));

    const audits = JSON.stringify(await auditEventsOf(harness, a.companyId));
    const outputs = [...responses.map((res) => res.body), t.logs(), audits, row.info];
    for (const output of outputs) {
      expect(output).not.toContain('PRIVATE KEY');
      for (const line of key.body) expect(output).not.toContain(line);
    }
    expect(row.credentials_sealed).toMatch(/^v1\./);
    for (const line of key.body) expect(row.credentials_sealed).not.toContain(line);
  });

  it('Manager and Member get 403 with an access.denied event; nothing is stored', async () => {
    const key = serviceAccount(newEmail('x'));
    expect((await put(a, key.json, a.manager.cookie)).statusCode).toBe(403);
    expect(
      (await call(app(), 'DELETE', '/api/connectors/google_sheets', a.member.cookie)).statusCode,
    ).toBe(403);
    expect((await call(app(), 'GET', '/api/connectors', a.member.cookie)).statusCode).toBe(403);
    const audits = await auditEventsOf(harness, a.companyId);
    expect(audits.filter((e) => e.action === 'access.denied').length).toBeGreaterThanOrEqual(3);
    expect(await sqlIn(harness, a.companyId, 'select id from connector_connections')).toEqual([]);
  });

  it('a key missing a field: 400 naming the field, the content is not echoed', async () => {
    const key = serviceAccount(newEmail('bad'));
    const { client_email: _e, ...rest } = JSON.parse(key.json);
    const res = await put(a, JSON.stringify(rest));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toEqual([
      { path: 'credentials.client_email', message: 'invalid' },
    ]);
    expect(res.body).not.toContain('PRIVATE KEY');
  });

  it('a token_uri elsewhere is refused before anything is sent', async () => {
    const email = newEmail('evil');
    const key = serviceAccount(email);
    const res = await put(a, key.json.replace('oauth2.googleapis.com', 'la.example'));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toEqual([
      { path: 'credentials.token_uri', message: 'invalid' },
    ]);
    expect(google.get(email)?.calls ?? []).toEqual([]);
  });

  it('Google refuses the key: 422, nothing stored', async () => {
    const email = newEmail('deleted');
    refused.add(email);
    const res = await put(a, serviceAccount(email).json);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toEqual({
      code: 'CREDENTIALS_REJECTED',
      message: 'Google không chấp nhận khoá này',
    });
    expect(await sqlIn(harness, a.companyId, 'select id from connector_connections')).toEqual([]);
  });

  it('an unknown connector is 404', async () => {
    const res = await call(app(), 'PUT', '/api/connectors/dropbox', a.owner.cookie, {
      credentials: '{}',
    });
    expect(res.statusCode).toBe(404);
  });

  it('companies see only their own connection', async () => {
    await connect(a);
    const res = await call(app(), 'GET', '/api/connectors', b.owner.cookie);
    expect(res.json().connectors).toEqual([
      { key: 'google_sheets', label: 'Google Sheets', connection: null },
      { key: 'email', label: 'Email', connection: null },
    ]);
  });

  it('replacing with a new key of the same account keeps files and grants', async () => {
    const { email } = await connect(a);
    const resourceId = await fileFor(a, email);
    const workerId = await workerIn(t, a, 'probation');
    await call(app(), 'PUT', `/api/workers/${workerId}/grants/${resourceId}`, a.owner.cookie, {
      level: 'write',
    });
    const res = await put(a, serviceAccount(email).json);
    expect(res.statusCode).toBe(200);
    expect(res.json().connection).toMatchObject({ files: 1, grants: 1 });
    const audits = await auditEventsOf(harness, a.companyId);
    expect(audits.some((e) => e.action === 'connector.replaced')).toBe(true);
  });

  describe('one service account, one company (design D2)', () => {
    const taken = {
      code: 'IDENTITY_TAKEN',
      message:
        'Service account này đã được dùng ở nơi khác — hãy tạo service account riêng cho công ty',
    };

    it('B pastes the key A is using: 409 that does not name A, nothing stored', async () => {
      const { key } = await connect(a);
      const res = await put(b, key.json);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toEqual(taken);
      expect(await sqlIn(harness, b.companyId, 'select id from connector_connections')).toEqual([]);
    });

    it("B replaces its key with A's account: 409, B's connection stays", async () => {
      const { email: emailA } = await connect(a);
      const { email: emailB } = await connect(b);
      const res = await put(b, serviceAccount(emailA.toUpperCase()).json);
      expect(res.statusCode).toBe(409);
      const view = (await call(app(), 'GET', '/api/connectors', b.owner.cookie)).json();
      expect(view.connectors[0].connection.publicInfo.serviceAccountEmail).toBe(emailB);
    });

    it('A disconnects: B still cannot use the account, A can connect again', async () => {
      const { email, key } = await connect(a);
      expect(
        (await call(app(), 'DELETE', '/api/connectors/google_sheets', a.owner.cookie)).statusCode,
      ).toBe(204);
      expect((await put(b, key.json)).statusCode).toBe(409);
      expect((await put(a, serviceAccount(email).json)).statusCode).toBe(200);
    });
  });

  it('disconnecting removes files and grants, with a connector.disconnected event', async () => {
    const { email } = await connect(a);
    const first = await fileFor(a, email, SHEET);
    const second = await fileFor(a, email, `${SHEET}x`, 'Bảng lương');
    const workerId = await workerIn(t, a, 'active');
    for (const resourceId of [first, second]) {
      await call(app(), 'PUT', `/api/workers/${workerId}/grants/${resourceId}`, a.owner.cookie, {
        level: 'read',
      });
    }
    const res = await call(app(), 'DELETE', '/api/connectors/google_sheets', a.owner.cookie);
    expect(res.statusCode).toBe(204);
    expect(await sqlIn(harness, a.companyId, 'select id from connector_resources')).toEqual([]);
    expect(await sqlIn(harness, a.companyId, 'select id from worker_grants')).toEqual([]);
    const audits = await auditEventsOf(harness, a.companyId);
    expect(audits.find((e) => e.action === 'connector.disconnected')?.fields).toEqual([
      'google_sheets',
      'files:2',
      'grants:2',
    ]);
  });

  it('"Kiểm tra lại" with a key Google no longer accepts: needs_check', async () => {
    const { email } = await connect(a);
    refused.add(email);
    const res = await call(app(), 'POST', '/api/connectors/google_sheets/verify', a.owner.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().connection.status).toBe('needs_check');
    refused.delete(email);
    const again = await call(app(), 'POST', '/api/connectors/google_sheets/verify', a.owner.cookie);
    expect(again.json().connection.status).toBe('active');
  });

  describe('files (task 4.2)', () => {
    it('a file shared with the account is stored with its Google title; no title in audit', async () => {
      const { email } = await connect(a);
      share(email, SHEET, 'Đơn hàng 2026');
      const res = await addFile(a);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ externalId: SHEET, title: 'Đơn hàng 2026' });
      const audits = JSON.stringify(await auditEventsOf(harness, a.companyId));
      expect(audits).toContain('connector.resource_added');
      expect(audits).not.toContain('Đơn hàng 2026');
    });

    it('not a Sheets link: 400 and Google is not called', async () => {
      const { email } = await connect(a);
      const before = sheetsOf(email).calls.length;
      const res = await call(
        app(),
        'POST',
        '/api/connectors/google_sheets/resources',
        a.owner.cookie,
        {
          link: 'https://example.com/spreadsheets/d/abc',
        },
      );
      expect(res.statusCode).toBe(400);
      expect(sheetsOf(email).calls.length).toBe(before);
    });

    it('not connected: 409', async () => {
      const res = await addFile(a);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('NOT_CONNECTED');
    });

    it('not shared: 422 naming the service account email', async () => {
      const { email } = await connect(a);
      const res = await addFile(a, `${SHEET}nope`);
      expect(res.statusCode).toBe(422);
      expect(res.json().error.message).toBe(`Hãy chia sẻ file cho ${email} rồi thử lại`);
      expect(await sqlIn(harness, a.companyId, 'select id from connector_resources')).toEqual([]);
    });

    it("B registers the id of a file shared only with A's account: Google refuses B", async () => {
      const { email } = await connect(a);
      share(email, SHEET, 'Đơn hàng của A');
      await connect(b);
      const res = await addFile(b, SHEET);
      expect(res.statusCode).toBe(422);
      expect(await sqlIn(harness, b.companyId, 'select id from connector_resources')).toEqual([]);
    });

    it("B removing A's file id: 404, A's file stays", async () => {
      const { email } = await connect(a);
      const resourceId = await fileFor(a, email);
      await connect(b);
      const res = await call(
        app(),
        'DELETE',
        `/api/connectors/google_sheets/resources/${resourceId}`,
        b.owner.cookie,
      );
      expect(res.statusCode).toBe(404);
      expect(await sqlIn(harness, a.companyId, 'select id from connector_resources')).toHaveLength(
        1,
      );
    });
  });

  describe('grants (task 4.3)', () => {
    it('Admin grants write: grant.changed from none to write, without the file name', async () => {
      const { email } = await connect(a);
      const resourceId = await fileFor(a, email);
      const workerId = await workerIn(t, a, 'probation');
      const res = await call(
        app(),
        'PUT',
        `/api/workers/${workerId}/grants/${resourceId}`,
        a.admin.cookie,
        { level: 'write' },
      );
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ level: 'write', previous: null });
      const audits = await auditEventsOf(harness, a.companyId);
      const changed = audits.find((e) => e.action === 'grant.changed');
      expect(changed).toMatchObject({ target_id: workerId, fields: ['from:none', 'to:write'] });
      expect(JSON.stringify(audits)).not.toContain('Đơn hàng 2026');
    });

    it('Manager cannot grant: 403, nothing stored', async () => {
      const { email } = await connect(a);
      const resourceId = await fileFor(a, email);
      const workerId = await workerIn(t, a, 'active');
      const res = await call(
        app(),
        'PUT',
        `/api/workers/${workerId}/grants/${resourceId}`,
        a.manager.cookie,
        { level: 'read' },
      );
      expect(res.statusCode).toBe(403);
      expect(await sqlIn(harness, a.companyId, 'select id from worker_grants')).toEqual([]);
    });

    it('a Member of the department sees the grants; another department gets 404', async () => {
      const { email } = await connect(a);
      const resourceId = await fileFor(a, email);
      const workerId = await workerIn(t, a, 'active');
      await call(app(), 'PUT', `/api/workers/${workerId}/grants/${resourceId}`, a.owner.cookie, {
        level: 'draft',
      });
      const mine = await call(app(), 'GET', `/api/workers/${workerId}/grants`, a.member.cookie);
      expect(mine.statusCode).toBe(200);
      expect(mine.json()).toMatchObject({
        canManage: false,
        grants: [{ resourceId, title: 'Đơn hàng 2026', level: 'draft' }],
      });
      const other = await call(
        app(),
        'GET',
        `/api/workers/${workerId}/grants`,
        a.accountingMember.cookie,
      );
      expect(other.statusCode).toBe(404);
    });

    it('a file of company B: 404, no grant', async () => {
      const { email } = await connect(b);
      const resourceB = await fileFor(b, email);
      const workerId = await workerIn(t, a, 'active');
      const res = await call(
        app(),
        'PUT',
        `/api/workers/${workerId}/grants/${resourceB}`,
        a.owner.cookie,
        { level: 'read' },
      );
      expect(res.statusCode).toBe(404);
      expect(await sqlIn(harness, a.companyId, 'select id from worker_grants')).toEqual([]);
    });

    it('an offboarded worker: 409, no grant', async () => {
      const { email } = await connect(a);
      const resourceId = await fileFor(a, email);
      const workerId = await workerIn(t, a, 'offboarded');
      const res = await call(
        app(),
        'PUT',
        `/api/workers/${workerId}/grants/${resourceId}`,
        a.owner.cookie,
        { level: 'read' },
      );
      expect(res.statusCode).toBe(409);
      expect(await sqlIn(harness, a.companyId, 'select id from worker_grants')).toEqual([]);
    });
  });
});
