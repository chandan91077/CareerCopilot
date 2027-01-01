import { isAxiosError } from 'axios';
import { getApiUrl } from './api';

export const providerNames = { openai: 'GPT', anthropic: 'Claude', gemini: 'Gemini', groq: 'Groq' };
type Provider = keyof typeof providerNames;
export interface AssistantOptions {
  models: string[];
  speech: boolean;
  groqSpeech?: boolean;
  providers?: { id: Provider; model: string; visionModel: string }[];
  imageFormats?: string[];
}

export function modelChoices(options?: AssistantOptions) {
  // Earlier deployments only return a flat list of text model IDs.
  const patterns = { openai: /^gpt-/i, anthropic: /^claude-/i, gemini: /^gemini-/i, groq: /^(llama|openai\/gpt-oss|qwen\/)/i };
  return (Object.keys(providerNames) as Provider[]).map(id => {
    const provider = options?.providers?.find(p => p.id === id);
    const model = provider?.model || (!options?.providers && options?.models.find(m => patterns[id].test(m))) || '';
    return { id, label: providerNames[id], model, vision: provider?.visionModel };
  });
}

export function requestFailure(error: unknown, task: string) {
  if (!isAxiosError(error)) return error instanceof Error ? error.message : task + ' failed. Try again.';
  const status = error.response?.status;
  if (status === 413) return 'Upload too large. Select a smaller screen or window and try again.';
  if (status === 404) return task + ' is missing on the server. Check the API URL and backend version.';
  if (status === 401) return 'Session expired. Sign in again.';
  if (typeof error.response?.data?.message === 'string') return error.response.data.message;
  if (status === 429) return task + ' hit a rate limit. Wait a moment or choose a different model.';
  if (status === 504 || error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')
    return task + ' timed out. Retry when the server is ready or select a different model.';
  if (status) return task + ' failed (HTTP ' + status + '). Check the backend logs.';
  const host = new URL(getApiUrl('/'), location.href).host;
  return 'Cannot reach ' + host + ' for ' + task.toLowerCase() + '. Check the API URL and connection.';
}

// Keep text legible and bound payloads on busy or high-DPI desktops. Old servers
// accept PNG only. New ones can use JPEG for large, photographic captures.
export async function screenPayload(image: string, jpeg: boolean) {
  if (image.length <= 1400000) return image;
  const source = new Image();
  source.src = image;
  await source.decode();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare this image. Capture a smaller window.');
  let scale = Math.min(1, 2200 / Math.max(source.naturalWidth, source.naturalHeight));
  for (let attempt = 0; attempt < 5; attempt++) {
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL(jpeg ? 'image/jpeg' : 'image/png', 0.9);
    if (result.length <= 3400000 && result.startsWith('data:image/')) return result;
    scale *= 0.78;
  }
  throw new Error('Screenshot too large. Capture a smaller window and try again.');
}
