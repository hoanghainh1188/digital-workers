import { findSecrets, maskSecret } from '../mask.ts';
import { lineRule } from './text-rule.ts';

/** API keys, bot tokens, private keys, JWT, "password: …" (D3); excerpt keeps 4 characters. */
export const secret = lineRule({
  id: 'secret',
  severity: 'high',
  targets: ['text', 'script'],
  hits: (line) =>
    findSecrets(line).map((item) => ({ column: item.index, excerpt: maskSecret(item.value) })),
});
