export interface CodeBlock {
  language: string;
  content: string;
}

// Providers can put Markdown fences in either the explanation or the code field.
// Keep each snippet separate and preserve indentation and line endings when copying.
export function splitAnswer(text: string, code = '') {
  const blocks: CodeBlock[] = [];
  function add(content: string, language: string) {
    if (!content.trim() || blocks.some(b => b.content === content)) return;
    blocks.push({ language: language || 'Code', content });
  }
  function extract(value: string) {
    return value.replace(/^ {0,3}(`{3,}|~{3,})[ \t]*([\w.+#-]*)[^\r\n]*\r?\n([\s\S]*?)^ {0,3}\1[ \t]*\r?$/gm,
      (_, _marker, language, body: string) => {
        add(body.replace(/\r?\n$/, ''), language);
        return '';
      });
  }
  const prose = extract(text).trim();
  const plainCode = extract(code);
  if (plainCode === code) add(code, '');
  return { text: prose, blocks };
}
