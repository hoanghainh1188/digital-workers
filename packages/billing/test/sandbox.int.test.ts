import { costByWorker, costEntries, creditTransactions, withCompany } from '@dw/db';
import { eq } from '@dw/db/drizzle';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { effectiveSandboxPrice } from '../src/effective.ts';
import { adjustCredit, recordSandboxUsage, SANDBOX_COST_MODEL } from '../src/ledger.ts';
import { addFxRate, type BillingHarness, seedCompany, startBillingHarness } from './fixtures.ts';

/** recordSandboxUsage (change add-skill-scripts task 1.2). */

/** 26.000đ / USD from 2030 (the seeded × 1,30 multiplier applies). */
const RATE_FROM = new Date('2030-01-01T00:00:00Z');
const AT = new Date('2030-06-01T03:00:00Z');

let h: BillingHarness;

async function company(label: string, balanceVnd = 10_000) {
  const { companyId } = await seedCompany(h.app, label);
  await adjustCredit(h.app, {
    companyId,
    direction: 'credit',
    amountVnd: balanceVnd,
    reason: 'bank_transfer',
    note: 'test',
    actorAdminId: crypto.randomUUID(),
    idempotencyKey: crypto.randomUUID(),
  });
  return companyId;
}

async function price() {
  const p = await effectiveSandboxPrice(h.app.db, 'anthropic', AT);
  if (!p) throw new Error('sandbox price missing');
  return p;
}

beforeAll(async () => {
  h = await startBillingHarness();
  await addFxRate(h.app, 26_000, RATE_FROM);
}, 120_000);

afterAll(async () => {
  await h.stop();
});

describe('recordSandboxUsage', () => {
  it('has no sandbox price before the seed date, nor for a provider without one', async () => {
    expect(await effectiveSandboxPrice(h.app.db, 'anthropic', new Date('2024-01-01'))).toBeNull();
    expect(await effectiveSandboxPrice(h.app.db, 'openai', AT)).toBeNull();
  });

  it('18 seconds → billed 300 seconds = 140,83đ, one sandbox CostEntry and one usage row', async () => {
    const companyId = await company('sb-18');
    const record = await recordSandboxUsage(h.app, {
      companyId,
      price: await price(),
      elapsedMs: 18_000,
      at: AT,
    });
    expect(record).toMatchObject({
      seconds: 300,
      chargeMicroVnd: 140_833_333n,
      debitVnd: 140,
      balanceAfterVnd: 9_860,
    });
    const rows = await withCompany(h.app, companyId, async (tx) => ({
      entries: await tx.select().from(costEntries),
      usage: await tx.select().from(creditTransactions).where(eq(creditTransactions.kind, 'usage')),
    }));
    expect(rows.entries).toEqual([
      expect.objectContaining({
        kind: 'sandbox',
        provider: 'anthropic',
        model: SANDBOX_COST_MODEL,
        priceId: null,
        sandboxSeconds: 300,
        inputTokens: 0,
        workerId: null,
      }),
    ]);
    expect(rows.usage).toHaveLength(1);
    expect(rows.usage[0]?.costEntryId).toBe(record.costEntryId);
  });

  it('400 seconds → billed 400 seconds', async () => {
    const companyId = await company('sb-400');
    const record = await recordSandboxUsage(h.app, {
      companyId,
      price: await price(),
      elapsedMs: 399_200,
      at: AT,
    });
    expect(record.seconds).toBe(400);
    expect(record.chargeMicroVnd).toBe(187_777_778n);
  });

  it('carries the fraction over three runs', async () => {
    const companyId = await company('sb-carry');
    const p = await price();
    const debits: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      debits.push(
        (await recordSandboxUsage(h.app, { companyId, price: p, elapsedMs: 1, at: AT })).debitVnd,
      );
    }
    // 3 × 140,833333đ = 422,5đ → 140 + 141 + 141 = 422 (floor of the sum, never more).
    expect(debits).toEqual([140, 141, 141]);
  });

  it('shows up in the payroll overhead row without changing the query', async () => {
    const companyId = await company('sb-payroll');
    await recordSandboxUsage(h.app, { companyId, price: await price(), elapsedMs: 1, at: AT });
    const rows = await withCompany(h.app, companyId, (tx) =>
      costByWorker(
        tx,
        { start: new Date('2030-06-01T00:00:00Z'), end: new Date('2030-07-01T00:00:00Z') },
        { kind: 'company' },
      ),
    );
    expect(rows).toEqual([expect.objectContaining({ worker_id: null, micro: '140833333' })]);
  });
});
