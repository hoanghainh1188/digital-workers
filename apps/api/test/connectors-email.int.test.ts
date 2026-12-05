import type { AnyConnector, EmailCredentials } from '@dw/connectors';
import { createEmailClient } from '@dw/connectors';
import {
  createFakeEmailClient,
  createFakeMailbox,
  createFakeSheets,
  type FakeMailbox,
} from '@dw/connectors/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, type OrgTenant, seedOrg, sqlIn } from './support/org.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/**
 * The connector API with the email connector (change add-connector-email task 5.1). Mail
 * servers are fakes keyed by address; DNS is a fake table. No test reaches a mail server.
 */

type App = ReturnType<typeof makeApp>;

/** What the fake DNS answers; a missing name is a public address. */
const DNS: Readonly<Record<string, string>> = {
  'mail.noi-bo.vn': '10.0.0.5',
  'smtp.noi-bo.vn': '169.254.169.254',
};

let mailboxes = 0;
const newAddress = (label: string) => {
  mailboxes += 1;
  return `${label}-${mailboxes}@congty.vn`;
};

const PASSWORD = 'abcd efgh ijkl mnop';

function credentials(address: string, overrides: Partial<EmailCredentials> = {}) {
  return {
    preset: 'other',
    address,
    password: PASSWORD,
    imap: { host: 'imap.congty.vn', port: 993 },
    smtp: { host: 'smtp.congty.vn', port: 465 },
    ...overrides,
  };
}

describe('Connector API with email (change add-connector-email task 5.1)', () => {
  let harness: Harness;
  let t: App;
  let a: WorkerTenant;
  let b: OrgTenant;
  /** Every mail server, by mailbox address (lower-case). */
  const servers = new Map<string, FakeMailbox>();
  /** Mailboxes whose server no longer accepts any password. */
  const refused = new Set<string>();
  /** The password each server accepts, when it is not PASSWORD. */
  const passwords = new Map<string, string>();

  const serverOf = (address: string) => {
    const key = address.toLowerCase();
    const existing = servers.get(key);
    if (existing) return existing;
    const box = createFakeMailbox({ address: key });
    box.folders.push({ path: 'Đơn hàng', uidValidity: '42', messages: [] });
    servers.set(key, box);
    return box;
  };

  const app = () => t.app;
  const put = (org: OrgTenant, creds: unknown, cookie = org.owner.cookie) =>
    call(app(), 'PUT', '/api/connectors/email', cookie, { credentials: JSON.stringify(creds) });
  const addFilter = (
    org: OrgTenant,
    config: unknown = { folder: 'INBOX', senders: ['@minhphat.vn'] },
    cookie = org.owner.cookie,
  ) =>
    call(app(), 'POST', '/api/connectors/email/resources', cookie, {
      name: 'Thư khách Minh Phát',
      config,
    });

  async function connect(org: OrgTenant, address = newAddress('banhang')) {
    const res = await put(org, credentials(address));
    if (res.statusCode !== 200) throw new Error(`connect: ${res.statusCode} ${res.body}`);
    return address;
  }

  async function filterFor(org: OrgTenant) {
    const res = await addFilter(org);
    if (res.statusCode !== 201) throw new Error(`filter: ${res.statusCode} ${res.body}`);
    return res.json().id as string;
  }

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness, {
      connectors: {
        connect: (connector: AnyConnector, creds: unknown) => {
          if (connector.key !== 'email') return createFakeSheets();
          const mail = creds as EmailCredentials;
          const blocked = [mail.imap.host, mail.smtp.host].some((host) => host in DNS);
          // An internal host goes through the real client: it must refuse before any socket.
          if (blocked) {
            return createEmailClient(mail, {
              lookup: async (host) => [{ address: DNS[host] ?? '203.0.113.10', family: 4 }],
            });
          }
          const box = serverOf(mail.address);
          const expected = passwords.get(mail.address.toLowerCase()) ?? PASSWORD;
          box.failWith =
            refused.has(mail.address.toLowerCase()) || mail.password !== expected
              ? 'auth_failed'
              : null;
          return createFakeEmailClient(box);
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

  it('Admin connects: configured + address and hosts only', async () => {
    const address = newAddress('admin');
    const res = await put(a, credentials(address), a.admin.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().connection).toMatchObject({
      status: 'active',
      configured: true,
      publicInfo: {
        address,
        imapHost: 'imap.congty.vn',
        smtpHost: 'smtp.congty.vn',
        preset: 'other',
      },
    });
    expect(serverOf(address).calls).toContain('verify');
  });

  it('the password never leaves: responses, logs, audit events and the row', async () => {
    const address = newAddress('leak');
    const workerId = await workerIn(t, a, 'active');
    const responses = [
      await put(a, credentials(address)),
      await put(a, { ...credentials(address), smtp: { host: 'smtp.congty.vn', port: 25 } }),
      await put(a, { ...credentials(address), password: `${PASSWORD}x` }),
      await call(app(), 'GET', '/api/connectors', a.owner.cookie),
      await call(app(), 'POST', '/api/connectors/email/verify', a.owner.cookie),
      await call(app(), 'GET', '/api/connectors/email/resource-options', a.owner.cookie),
    ];
    const filter = await addFilter(a);
    responses.push(filter);
    const resourceId = filter.json().id as string;
    responses.push(
      await call(app(), 'GET', '/api/connectors/email/resources', a.owner.cookie),
      await call(app(), 'PUT', `/api/workers/${workerId}/grants/${resourceId}`, a.owner.cookie, {
        level: 'write',
      }),
      await call(app(), 'GET', `/api/workers/${workerId}/grants`, a.owner.cookie),
      await put(a, credentials(address), a.manager.cookie),
    );
    const [row] = await sqlIn(
      harness,
      a.companyId,
      'select credentials_sealed, public_info::text as info from connector_connections',
    );
    responses.push(await call(app(), 'DELETE', '/api/connectors/email', a.owner.cookie));

    const audits = JSON.stringify(await auditEventsOf(harness, a.companyId));
    for (const output of [...responses.map((res) => res.body), t.logs(), audits, row.info]) {
      expect(output).not.toContain(PASSWORD);
      expect(output).not.toContain('efgh ijkl');
    }
    expect(row.credentials_sealed).toMatch(/^v1\./);
    expect(row.credentials_sealed).not.toContain(PASSWORD);
  });

  it('a host resolving to an internal address: 400, no server reached, nothing stored', async () => {
    for (const creds of [
      credentials(newAddress('imap'), { imap: { host: 'mail.noi-bo.vn', port: 993 } }),
      credentials(newAddress('smtp'), { smtp: { host: 'smtp.noi-bo.vn', port: 587 } }),
    ]) {
      const res = await put(a, creds);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toEqual({
        code: 'HOST_BLOCKED',
        message: 'Máy chủ thư không hợp lệ',
      });
      expect(servers.has(creds.address)).toBe(false);
    }
    expect(await sqlIn(harness, a.companyId, 'select id from connector_connections')).toEqual([]);
  });

  it('a wrong password: 422, nothing stored', async () => {
    const address = newAddress('wrong');
    passwords.set(address, 'mat khau khac');
    const res = await put(a, credentials(address));
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatchObject({
      code: 'CREDENTIALS_REJECTED',
      message: 'Máy chủ thư không chấp nhận email hoặc mật khẩu này',
    });
    expect(await sqlIn(harness, a.companyId, 'select id from connector_connections')).toEqual([]);
  });

  it('Manager and Member get 403 with access.denied; nothing stored, no server reached', async () => {
    const address = newAddress('denied');
    expect((await put(a, credentials(address), a.manager.cookie)).statusCode).toBe(403);
    expect((await put(a, credentials(address), a.member.cookie)).statusCode).toBe(403);
    const audits = await auditEventsOf(harness, a.companyId);
    expect(audits.filter((e) => e.action === 'access.denied').length).toBeGreaterThanOrEqual(2);
    expect(servers.has(address)).toBe(false);
    expect(await sqlIn(harness, a.companyId, 'select id from connector_connections')).toEqual([]);
  });

  it('B connects the mailbox A uses: 409 that does not name A', async () => {
    const address = await connect(a);
    const res = await put(b, credentials(address.toUpperCase()));
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toEqual({
      code: 'IDENTITY_TAKEN',
      message: 'Hộp thư này đã được dùng ở nơi khác',
    });
    expect(res.body).not.toContain('Công ty A');
    expect(await sqlIn(harness, b.companyId, 'select id from connector_connections')).toEqual([]);
  });

  it('changing the password keeps filters and grants', async () => {
    const address = await connect(a);
    const resourceId = await filterFor(a);
    const workerId = await workerIn(t, a, 'active');
    await call(app(), 'PUT', `/api/workers/${workerId}/grants/${resourceId}`, a.owner.cookie, {
      level: 'read',
    });
    passwords.set(address, 'mat khau moi');
    const res = await put(a, { ...credentials(address), password: 'mat khau moi' });
    expect(res.statusCode).toBe(200);
    expect(res.json().connection).toMatchObject({ files: 1, grants: 1 });
  });

  describe('filters (form resources)', () => {
    it('a filter is stored with its normalised config and the admin’s name', async () => {
      await connect(a);
      const res = await addFilter(a, { folder: 'INBOX', senders: ['@MinhPhat.vn', 'a@x.vn'] });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        title: 'Thư khách Minh Phát',
        config: { folder: 'INBOX', senders: ['@minhphat.vn', 'a@x.vn'] },
      });
      const audits = JSON.stringify(await auditEventsOf(harness, a.companyId));
      expect(audits).toContain('connector.resource_added');
      expect(audits).not.toContain('minhphat');
    });

    it('a folder the mailbox does not have: 422, nothing stored', async () => {
      await connect(a);
      const res = await addFilter(a, { folder: 'Không có', senders: [] });
      expect(res.statusCode).toBe(422);
      expect(await sqlIn(harness, a.companyId, 'select id from connector_resources')).toEqual([]);
    });

    it('a link for email and a form for Sheets: 400', async () => {
      await connect(a);
      const link = await call(app(), 'POST', '/api/connectors/email/resources', a.owner.cookie, {
        link: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit',
      });
      expect(link.statusCode).toBe(400);
      expect(link.json().error.code).toBe('WRONG_RESOURCE');
      const form = await call(
        app(),
        'POST',
        '/api/connectors/google_sheets/resources',
        a.owner.cookie,
        { name: 'Bộ lọc', config: { folder: 'INBOX', senders: [] } },
      );
      expect(form.statusCode).toBe(400);
      const options = await call(
        app(),
        'GET',
        '/api/connectors/google_sheets/resource-options',
        a.owner.cookie,
      );
      expect(options.statusCode).toBe(400);
    });

    it('a bad filter: 400 naming the field only', async () => {
      await connect(a);
      const res = await addFilter(a, { folder: 'INBOX', senders: ['khong phai email'] });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
      expect(res.body).not.toContain('khong phai email');
    });

    it('resource-options lists the company’s own folders only', async () => {
      const addressA = await connect(a);
      const addressB = await connect(b);
      serverOf(addressB).folders.push({ path: 'Bí mật B', uidValidity: '7', messages: [] });
      const res = await call(
        app(),
        'GET',
        '/api/connectors/email/resource-options',
        a.owner.cookie,
      );
      expect(res.statusCode).toBe(200);
      const values = res.json().options.map((option: { value: string }) => option.value);
      expect(values).toEqual(serverOf(addressA).folders.map((folder) => folder.path));
      expect(values).not.toContain('Bí mật B');
      expect(
        (await call(app(), 'GET', '/api/connectors/email/resource-options', a.manager.cookie))
          .statusCode,
      ).toBe(403);
    });

    it('B removing or granting on A’s filter id: 404, A’s filter stays', async () => {
      await connect(a);
      const resourceId = await filterFor(a);
      await connect(b);
      const removed = await call(
        app(),
        'DELETE',
        `/api/connectors/email/resources/${resourceId}`,
        b.owner.cookie,
      );
      expect(removed.statusCode).toBe(404);
      const workerB = await workerIn(t, b, 'active');
      const granted = await call(
        app(),
        'PUT',
        `/api/workers/${workerB}/grants/${resourceId}`,
        b.owner.cookie,
        { level: 'read' },
      );
      expect(granted.statusCode).toBe(404);
      expect(await sqlIn(harness, a.companyId, 'select id from connector_resources')).toHaveLength(
        1,
      );
      expect(await sqlIn(harness, b.companyId, 'select id from worker_grants')).toEqual([]);
    });

    it('a password revoked meanwhile: adding a filter marks the connection needs_check', async () => {
      const address = await connect(a);
      refused.add(address);
      const res = await addFilter(a);
      expect(res.statusCode).toBe(422);
      const [row] = await sqlIn(harness, a.companyId, 'select status from connector_connections');
      expect(row.status).toBe('needs_check');
    });
  });
});
