import type { OpenAIAPIType } from '@/types/provider';

// Keep omitted settings absent on edits, including existing OpenAI connections.
export function openAIProtocol(
  baseUrl: string,
  selected: OpenAIAPIType | undefined,
  creating: boolean
): OpenAIAPIType | undefined {
  if (selected || !creating) return selected;
  try {
    const url = new URL(baseUrl.trim());
    if (url.origin === 'https://api.openai.com' && !url.username && !url.password)
      return 'responses';
  } catch {
    // The base URL may still be in progress.
  }
  return undefined;
}

export function openAIProtocolLabel(apiType: OpenAIAPIType | undefined, autoLabel: string) {
  if (apiType === 'auto') return autoLabel;
  return apiType === 'responses' ? 'Responses' : 'Chat Completions';
}
