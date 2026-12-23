import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  apiKeyNameFingerprint,
  readLegacyApiKeyName,
  updateApiKeyNames,
} from '../src/features/config/apiKeyNames';
import { buildConfigPatch } from '../src/services/api/configPatch';
import { runVisualConfig } from './helpers/visualConfig';
import { obfuscatedStorage } from '../src/services/storage/secureStorage';

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
let values: Map<string, string>;

beforeEach(() => {
  values = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
});

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

describe('client API key names', () => {
  const key = 'your-api-key-1';
  const id = apiKeyNameFingerprint(key);
  const secondId = apiKeyNameFingerprint('second');
  const before = 'access:\n  api-keys: [your-api-key-1, second] # do not replace\n';
  const named = before + '  api-key-names:\n    ' + id + ': Laptop\n';

  test('matches the full trimmed key without storing another copy or the server URL', () => {
    expect(id).toBe(createHash('sha256').update(key).digest('hex'));
    expect(apiKeyNameFingerprint(' ' + key + ' ')).toBe(id);
    expect(apiKeyNameFingerprint('sk-same-first-middle-a-last')).not.toBe(
      apiKeyNameFingerprint('sk-same-first-middle-b-last')
    );
    const names = updateApiKeyNames({}, [key], undefined, { key, name: '  Laptop  ' });
    expect(names).toEqual({ [id]: 'Laptop' });
    expect(JSON.stringify(names)).not.toContain(key);
    expect(values.size).toBe(0);
  });

  test('a name-only edit saves through the config patch without rewriting any keys', () => {
    const apiKeyNames = { [id]: 'Laptop' };
    const draft = runVisualConfig(before, [{ apiKeyNames }]);
    expect([...draft.visualDirtyFields]).toEqual(['apiKeyNames']);
    const after = draft.applyVisualChangesToYaml(before);
    expect(after).toContain('# do not replace');
    expect(buildConfigPatch(before, after)).toEqual({
      patch: { access: { 'api-key-names': apiKeyNames } },
      deletions: [],
    });
    expect(runVisualConfig(after).visualValues.apiKeyNames).toEqual(apiKeyNames);
    expect(runVisualConfig(before, [{ apiKeyNames }, { apiKeyNames: {} }]).visualDirty).toBe(false);
    expect(values.size).toBe(0);
  });

  test('adds a name and key together while keeping existing names across reordering', () => {
    const newId = apiKeyNameFingerprint('new');
    const apiKeyNames = { [id]: 'Laptop', [newId]: 'Work' };
    const draft = runVisualConfig(named, [
      { apiKeysText: 'second\nyour-api-key-1\nnew', apiKeyNames },
    ]);
    const after = draft.applyVisualChangesToYaml(named);
    expect(buildConfigPatch(named, after)).toEqual({
      patch: {
        access: { 'api-keys': ['second', key, 'new'], 'api-key-names': { [newId]: 'Work' } },
      },
      deletions: [],
    });
    expect(runVisualConfig(after).visualValues.apiKeyNames).toEqual(apiKeyNames);
  });

  test('renaming preserves concurrent changes to other names', () => {
    const draft = runVisualConfig(named, [{ apiKeyNames: { [id]: 'Desk' } }]);
    const latest = named + '    ' + secondId + ': Tablet\n';
    const after = draft.applyVisualChangesToYaml(latest);
    expect(runVisualConfig(after).visualValues.apiKeyNames).toEqual({
      [id]: 'Desk',
      [secondId]: 'Tablet',
    });
  });

  test('rotating a key moves its name and never modifies the previous draft', () => {
    const names = { [id]: 'Laptop' };
    const keys = ['rotated', 'second'];
    const next = updateApiKeyNames(names, keys, key, { key: keys[0], name: names[id] });
    expect(names).toEqual({ [id]: 'Laptop' });
    expect(next).toEqual({ [apiKeyNameFingerprint(keys[0])]: 'Laptop' });
    const draft = runVisualConfig(named, [{ apiKeysText: keys.join('\n'), apiKeyNames: next }]);
    const after = draft.applyVisualChangesToYaml(named);
    expect(runVisualConfig(after).visualValues.apiKeyNames).toEqual(next);
    expect(buildConfigPatch(named, after).deletions).toEqual([['access', 'api-key-names', id]]);
  });

  test('clearing a name removes its entry, deletion respects duplicate keys', () => {
    const names = { [id]: 'Laptop' };
    expect(updateApiKeyNames(names, [key], key)).toEqual(names);
    expect(updateApiKeyNames(names, ['second'], key)).toEqual({});
    const apiKeyNames = updateApiKeyNames(names, [key, 'second'], key, { key, name: '  ' });
    const draft = runVisualConfig(named, [{ apiKeyNames }]);
    expect(buildConfigPatch(named, draft.applyVisualChangesToYaml(named))).toEqual({
      patch: {},
      deletions: [['access', 'api-key-names', id]],
    });
  });

  test('legacy labels can be imported per server without automatic upload or browser writes', () => {
    const server = 'https://one.test';
    const legacyId = createHash('sha256')
      .update(JSON.stringify(['api-key-name', server, key]))
      .digest('hex');
    obfuscatedStorage.setItem('api-key-names:v1:' + server, { [legacyId]: 'Local only' });
    const snapshot = new Map(values);
    expect(readLegacyApiKeyName(server, key)).toBe('Local only');
    expect(readLegacyApiKeyName(server, 'different')).toBe('');
    expect(readLegacyApiKeyName('https://two.test', key)).toBe('');
    const draft = runVisualConfig(before, [{ apiKeysText: 'second\nyour-api-key-1' }]);
    expect(draft.visualValues.apiKeyNames).toEqual({});
    expect(draft.applyVisualChangesToYaml(before)).not.toContain('Local only');
    expect(values).toEqual(snapshot);
  });

  test('malformed or unavailable legacy storage cannot block server names', () => {
    values.set('api-key-names:v1:server', '{invalid');
    expect(readLegacyApiKeyName('server', key)).toBe('');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('Storage blocked');
      },
    });
    expect(readLegacyApiKeyName('server', key)).toBe('');
    expect(runVisualConfig(named).visualValues.apiKeyNames[id]).toBe('Laptop');
  });
});
