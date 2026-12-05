import { generateKeyPairSync } from 'node:crypto';
import { GOOGLE_TOKEN_URI } from '../src/google-sheets/auth.ts';

/** A service account key generated at test time: never committed (tasks.md note). */
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
export const TEST_PUBLIC_KEY = pair.publicKey;
export const TEST_KEY = {
  type: 'service_account' as const,
  project_id: 'cong-ty-a',
  private_key_id: 'kid-1',
  private_key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  client_email: 'worker@cong-ty-a.iam.gserviceaccount.com',
  token_uri: GOOGLE_TOKEN_URI as typeof GOOGLE_TOKEN_URI,
};
