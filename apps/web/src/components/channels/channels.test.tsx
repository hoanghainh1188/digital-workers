import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t } from '@/i18n/t';
import { type BotView, channelErrorKey, type GroupView } from '@/lib/channels';
import { formatShortDate } from '@/lib/workers';
import { BotDetails, BotWarnings, removeLines, StateBadge } from './bot-card.tsx';
import { BriefCard, LifecycleNote, managesChannels } from './channels-tab.tsx';
import { splitGroups } from './groups-list.tsx';
import { previewLine } from './link-box.tsx';
import { accountLine } from './linked-accounts.tsx';

function render(node: ReactElement): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const bot: BotView = {
  kind: 'telegram',
  status: 'active',
  botName: 'An – Gốm An Phú',
  botUsername: 'AnGomAnPhuBot',
  tokenConfigured: true,
  canReadAllGroupMessages: true,
  privacyWarning: false,
  connectedAt: '2026-12-01T03:00:00.000Z',
};

describe('bot card (2.3)', () => {
  it('shows "Đã cấu hình" and the group count, never a token', () => {
    const html = render(
      <BotDetails bot={bot} groups={{ registered: 2, pending: 1 }} offboarded={false} />,
    );
    expect(html).toContain(t('channels.bot.tokenSet'));
    expect(html).toContain('2 nhóm đã đăng ký · 1 nhóm chờ');
    expect(html).toContain('https://t.me/AnGomAnPhuBot');
    expect(html).not.toMatch(/\d+:[A-Za-z0-9_-]{20,}/);
  });

  it('privacy mode on reads "Cần chỉnh" with the BotFather steps', () => {
    const warned = { ...bot, privacyWarning: true };
    expect(render(<StateBadge bot={warned} offboarded={false} />)).toContain('Cần chỉnh');
    expect(render(<BotWarnings bot={warned} workerName="An" />)).toContain('/setprivacy');
  });

  it('a revoked token says to remove and connect again', () => {
    const html = render(<BotWarnings bot={{ ...bot, status: 'error' }} workerName="An" />);
    expect(html).toContain('Gỡ bot rồi gắn lại bằng token mới');
  });

  it('BOT_IN_USE shows a sentence, not the code', () => {
    const text = t(channelErrorKey('BOT_IN_USE', 'telegram'));
    expect(text).toContain('đã gắn cho một worker khác');
    expect(text).not.toContain('BOT_IN_USE');
  });
});

describe('remove bot dialog (2.4)', () => {
  it('Telegram names the groups it leaves', () => {
    expect(removeLines(bot, { registered: 2, pending: 1 })[1]).toContain(
      '2 đã đăng ký, 1 đang chờ',
    );
  });

  it('Zalo says links stay for the same bot and a new bot needs new links', () => {
    const lines = removeLines({ kind: 'zalo' }, null);
    expect(lines.join(' ')).toContain('vẫn giữ');
    expect(lines.join(' ')).toContain('ghép lại với bot mới');
  });
});

describe('groups (2.5)', () => {
  it('splits pending, registered, and left with rejected', () => {
    const group = (status: GroupView['status']): GroupView => ({
      id: status,
      title: status,
      status,
      leftReason: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      decidedAt: null,
    });
    const parts = splitGroups(
      ['pending', 'registered', 'rejected', 'left'].map((s) => group(s as GroupView['status'])),
    );
    expect(parts.pending.map((g) => g.id)).toEqual(['pending']);
    expect(parts.registered.map((g) => g.id)).toEqual(['registered']);
    expect(parts.left.map((g) => g.id)).toEqual(['rejected', 'left']);
  });
});

describe('read-only view (2.6)', () => {
  it('only Owner and Admin manage channels', () => {
    expect(
      ['owner', 'admin', 'manager', 'member'].map((r) => managesChannels(r as 'owner')),
    ).toEqual([true, true, false, false]);
  });

  it('shows name, username and status, no buttons, token or connected time', () => {
    const html = render(
      <BriefCard
        kind="telegram"
        brief={{ status: 'active', botName: 'An', botUsername: 'AnBot' }}
        workerName="An"
        offboarded={false}
      />,
    );
    expect(html).toContain('@AnBot');
    expect(html).toContain('Đang chạy');
    expect(html).not.toContain('<button');
    expect(html).not.toContain(t('channels.bot.token'));
    expect(html).not.toContain(t('channels.bot.connectedAt'));
  });
});

describe('lifecycle (2.7)', () => {
  const worker = { id: 'w', name: 'An', status: 'probation' as const };

  it('a worker on probation only works on web chat', () => {
    expect(render(<LifecycleNote worker={worker} manages />)).toContain(
      'chỉ nhận việc qua web chat',
    );
  });

  it('an offboarded worker: only Owner / Admin are told to remove the bot', () => {
    const off = { ...worker, status: 'offboarded' as const };
    expect(render(<LifecycleNote worker={off} manages />)).toContain(t('channels.note.off.remove'));
    expect(render(<LifecycleNote worker={off} manages={false} />)).not.toContain(
      t('channels.note.off.remove'),
    );
  });

  it('an offboarded worker without a bot cannot get one', () => {
    const html = render(<BriefCard kind="zalo" brief={null} workerName="An" offboarded />);
    expect(html).toContain('không gắn bot mới được');
  });
});

describe('chat accounts (4.2, 4.3)', () => {
  const preview = {
    kind: 'zalo' as const,
    displayName: 'Đức Trần',
    username: null,
    expiresAt: '2026-12-10T03:42:00.000Z',
    workerName: 'An',
  };

  it('a Zalo preview names the worker whose bot sent the code', () => {
    expect(previewLine(preview)).toBe('Zalo · bot của An');
    expect(
      previewLine({ ...preview, kind: 'telegram', username: 'duc', workerName: undefined }),
    ).toBe('Telegram · @duc');
  });

  it('a linked account says which bots it works with', () => {
    const base = {
      id: 'l1',
      displayName: 'Đức Trần',
      linkedAt: '2026-11-28T03:00:00.000Z',
    };
    expect(accountLine({ ...base, kind: 'telegram', username: 'duc' })).toBe(
      `Telegram · @duc · dùng cho mọi bot · ghép ${formatShortDate(base.linkedAt)}`,
    );
    expect(accountLine({ ...base, kind: 'zalo', username: null, workerName: 'An' })).toContain(
      'bot của An',
    );
    expect(accountLine({ ...base, kind: 'zalo', username: null, workerName: null })).toContain(
      'bot đã gỡ',
    );
  });
});
