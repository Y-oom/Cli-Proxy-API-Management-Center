import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { obfuscatedStorage } from '@/services/storage/secureStorage';

// The server URL may change between devices. Match the full, trimmed key across all URLs.
export function apiKeyNameFingerprint(apiKey: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(apiKey.trim())));
}

/** Update only the edited key. A duplicate entry may still refer to the old name. */
export function updateApiKeyNames(
  names: Record<string, string>,
  keys: string[],
  previousKey?: string,
  edit?: { key: string; name: string }
): Record<string, string> {
  const next = { ...names };
  if (previousKey && !keys.includes(previousKey)) delete next[apiKeyNameFingerprint(previousKey)];
  if (edit) {
    const id = apiKeyNameFingerprint(edit.key);
    const name = edit.name.trim();
    if (name) next[id] = name;
    else delete next[id];
  }
  return next;
}

/** Old labels were browser-private. Offer them only on explicit import for the same server. */
export function readLegacyApiKeyName(apiBase: string, apiKey: string): string {
  try {
    const stored = obfuscatedStorage.getItem<Record<string, unknown>>(
      'api-key-names:v1:' + apiBase
    );
    const id = apiKeyNameFingerprint(JSON.stringify(['api-key-name', apiBase, apiKey]));
    const name = stored?.[id];
    return typeof name === 'string' ? name.trim() : '';
  } catch {
    return '';
  }
}
