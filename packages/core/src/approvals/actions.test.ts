import { describe, expect, it } from 'vitest';
import {
  type ActionDefinition,
  actionByToolName,
  coreActions,
  demoSend,
  MAX_SUMMARY_LENGTH,
  runAction,
} from './actions.ts';

describe('action catalog (add-approval-inbox 3.1)', () => {
  it('has demo.send only when DEMO_ACTIONS is on', () => {
    expect(coreActions({ demo: false })).toEqual([]);
    expect(coreActions({ demo: true }).map((action) => action.key)).toEqual(['demo.send']);
    expect(actionByToolName(coreActions({ demo: true }), 'demo_send')?.key).toBe('demo.send');
    expect(actionByToolName(coreActions({ demo: true }), 'load_skill')).toBeNull();
  });

  it('declares demo.send as a high-risk send-out action (#010, #189)', () => {
    expect(demoSend.risk).toBe('high');
    expect(demoSend.conditions).toEqual(['always', 'external_recipient', 'amount_gt']);
    expect(demoSend.mandatoryConditions).toEqual(['always', 'external_recipient']);
    expect(demoSend.editable).toEqual(['subject', 'body', 'amountVnd']);
  });

  it('accepts valid parameters and refuses a bad address, long subject or fractional amount', () => {
    const valid = {
      to: 'minhphat.dl@gmail.com',
      subject: 'Báo giá',
      body: 'Gửi anh',
      amountVnd: 1,
    };
    expect(demoSend.params.safeParse(valid).success).toBe(true);
    expect(demoSend.params.safeParse({ ...valid, to: 'anh Phát' }).success).toBe(false);
    expect(demoSend.params.safeParse({ ...valid, subject: 'x'.repeat(201) }).success).toBe(false);
    expect(demoSend.params.safeParse({ ...valid, amountVnd: 1.5 }).success).toBe(false);
    expect(demoSend.params.safeParse({ ...valid, extra: 1 }).success).toBe(false);
  });

  it('summarises in at most 600 characters', () => {
    const summary = demoSend.summarize({
      to: 'a@b.vn',
      subject: 'Báo giá',
      body: 'x'.repeat(5000),
      amountVnd: 285_000,
    });
    expect(summary.length).toBeLessThanOrEqual(MAX_SUMMARY_LENGTH);
    expect(summary).toContain('285.000đ');
    expect(summary).toContain('a@b.vn');
  });

  it('sends nothing: execute only reports a test result', async () => {
    const signal = new AbortController().signal;
    await expect(
      demoSend.execute({ to: 'a@b.vn', subject: 's', body: 'b' }, { signal, context: null }),
    ).resolves.toEqual({ ok: true, text: 'đã gửi (thử)' });
  });
});

describe('runAction (design D7)', () => {
  const slow = (seen: AbortSignal[]): ActionDefinition => ({
    ...(demoSend as unknown as ActionDefinition),
    execute: (_params, { signal }) => {
      seen.push(signal);
      return new Promise(() => {});
    },
  });

  it('returns what the action returns', async () => {
    await expect(
      runAction(demoSend as unknown as ActionDefinition, { to: 'a@b.vn', subject: 's', body: 'b' }),
    ).resolves.toEqual({ ok: true, text: 'đã gửi (thử)' });
  });

  it("past the time limit: rejects and aborts the action's own signal", async () => {
    const seen: AbortSignal[] = [];
    await expect(runAction(slow(seen), {}, { timeoutMs: 5 })).rejects.toThrow('action timed out');
    expect(seen[0]?.aborted).toBe(true);
  });

  it('an outer abort (Task time limit) aborts the action too', async () => {
    const seen: AbortSignal[] = [];
    const outer = new AbortController();
    const run = runAction(slow(seen), {}, { signal: outer.signal });
    outer.abort(new Error('task time limit'));
    await expect(run).rejects.toThrow('task time limit');
    expect(seen[0]?.aborted).toBe(true);
  });
});
