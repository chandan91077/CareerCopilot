/// <reference lib="es2022.intl" />

export const answerLengths = {
  short: 'Short',
  medium: 'Medium',
  long: 'Long',
} as const;
export type AnswerLength = keyof typeof answerLengths;

// Also sent as plain text so older servers understand the selected length.
export const lengthGuidance = {
  short: 'Give a direct answer in 1–2 sentences, up to 40 words.',
  medium: 'Explain the key idea in 60–100 words with one example.',
  long: 'Give a detailed answer in 150–250 words with an example and trade-offs.',
};

export function readAnswerLength(value: unknown): AnswerLength {
  switch (value) {
    case 'Detailed': case 'long': return 'long';
    case 'Balanced': case 'medium': return 'medium';
    default: return 'short'; // Includes the old Concise setting.
  }
}

// Some providers ignore the length request. Keep the original available to
// expand, and never apply the preview to the separate code field.
export function answerPreview(text: string, length: AnswerLength) {
  if (length === 'long') return text;
  const limit = length === 'short' ? 40 : 100;
  const sentences = typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text), s => s.segment)
    : text.match(/.*?(?:[.!?।](?:\s+|$)|$)/gs) || [text];
  let preview = '';
  let count = 0;
  let words = 0;
  for (const sentence of sentences) {
    if (sentence.trim()) {
      count++;
      words += sentence.trim().split(/\s+/).length;
    }
    if (length === 'short' && count > 2) break;
    if (words > limit) {
      if (preview.trim()) break;
      // A lowercase sentence after a period may be grouped with the first.
      const prefix = text.trim().split(/\s+/, limit).join(' ');
      return prefix.match(/^.*[.!?।](?=\s|$)/)?.[0] || prefix + '…';
    }
    preview += sentence;
  }
  return preview.trim();
}
