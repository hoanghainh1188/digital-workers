import type { ScanRule } from '../types.ts';
import { externalEmail } from './external-email.ts';
import { hiddenChars } from './hidden-chars.ts';
import { executableFile, unscannedBinary } from './package.ts';
import { pii } from './pii.ts';
import { promptInjection } from './prompt-injection.ts';
import {
  scriptEnv,
  scriptEval,
  scriptImport,
  scriptNetwork,
  scriptPath,
  scriptShell,
} from './scripts.ts';
import { secret } from './secret.ts';
import { exfilEndpoint, externalLink } from './urls.ts';

/**
 * Every scanner rule (D3): the one place a rule is plugged in, like `CONNECTORS`. Adding one:
 * a file in `rules/`, a line here, its id + Vietnamese sentence in `@dw/core/review`, a test,
 * and a higher `SCANNER_VERSION`. `excess_grant` is not here: it reads grants, not content (D4).
 */
export const RULES: readonly ScanRule[] = [
  promptInjection,
  hiddenChars,
  exfilEndpoint,
  externalLink,
  externalEmail,
  secret,
  pii,
  executableFile,
  scriptShell,
  scriptEval,
  scriptNetwork,
  scriptEnv,
  scriptPath,
  scriptImport,
  unscannedBinary,
];
