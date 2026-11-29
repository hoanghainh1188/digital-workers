import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHANNEL_TEXTS, maskEmail } from './telegram.vi.ts';

describe('chat-app fixed replies (design D8)', () => {
  it('match the agreed wording', () => {
    expect({
      link: CHANNEL_TEXTS.linkInstructions({
        workerName: 'Minh',
        code: 'ABCD-EFGH',
        linkUrl: 'https://app.example.vn/account/channels',
      }),
      linkNoCode: CHANNEL_TEXTS.linkInstructions({
        workerName: 'Minh',
        code: null,
        linkUrl: 'https://app.example.vn/account/channels',
      }),
      linkInGroup: CHANNEL_TEXTS.linkInGroup('MinhBot'),
      confirmed: CHANNEL_TEXTS.linkConfirmed({ memberName: 'Lan', maskedEmail: 'la***@x.vn' }),
      group: CHANNEL_TEXTS.groupNotRegistered('Minh'),
      textOnly: CHANNEL_TEXTS.textOnly(),
      sent: CHANNEL_TEXTS.sentPrivately('Lan'),
      sentInPart: CHANNEL_TEXTS.sentPrivatelyInPart('Lan'),
      cannot: CHANNEL_TEXTS.cannotSendPrivately('MinhBot'),
    }).toMatchSnapshot();
  });

  it('masks e-mail addresses', () => {
    expect(maskEmail('nguyen.a@congty.vn')).toBe('ng***@congty.vn');
    expect(maskEmail('a@b.vn')).toBe('a***@b.vn');
    expect(maskEmail('broken')).toBe('***');
  });

  it('packages/channels writes no Vietnamese text of its own', async () => {
    const dir = fileURLToPath(new URL('../../../channels/src', import.meta.url));
    const files = (await readdir(dir)).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    for (const file of files) {
      const source = await readFile(join(dir, file), 'utf8');
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      // String literals with Vietnamese letters (comments are fine).
      const literals = code.match(
        /(['"`])(?:(?!\1).)*[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệịỉĩọỏốồổỗộớờởỡợụủứừửữựỳỷỹỵ](?:(?!\1).)*\1/giu,
      );
      expect({ file, literals: literals ?? [] }).toEqual({ file, literals: [] });
    }
  });
});
