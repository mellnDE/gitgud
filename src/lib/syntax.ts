export interface SyntaxToken {
  type: 'keyword' | 'string' | 'comment' | 'number' | 'type' | 'plain';
  text: string;
}

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch',
  'case', 'break', 'continue', 'import', 'export', 'from', 'default', 'type', 'interface',
  'class', 'extends', 'implements', 'async', 'await', 'new', 'try', 'catch', 'finally',
  'throw', 'true', 'false', 'null', 'undefined', 'pub', 'fn', 'struct', 'enum', 'impl',
  'match', 'use', 'mod', 'crate', 'self', 'Self', 'mut', 'ref', 'where', 'def', 'elif',
  'None', 'True', 'False', 'pass', 'with', 'as', 'in', 'is', 'not', 'and', 'or', 'func',
  'package', 'defer', 'go', 'chan', 'select', 'map', 'range', 'struct',
]);

const TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Z][A-Za-z0-9_]*\b|\b[a-zA-Z_][A-Za-z0-9_]*\b)/g;

/**
 * Safely tokenizes a single line of source code into typed spans (never emits raw HTML).
 */
export function tokenizeLine(line: string, filePath?: string): SyntaxToken[] {
  const isHashCommentLang = filePath
    ? /\.(py|sh|bash|zsh|yml|yaml|toml|rb|ini)$/i.test(filePath)
    : false;

  const tokens: SyntaxToken[] = [];
  let lastIndex = 0;

  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'plain', text: line.slice(lastIndex, match.index) });
    }
    const text = match[0];
    if (
      text.startsWith('//') ||
      text.startsWith('/*') ||
      (isHashCommentLang && text.startsWith('#'))
    ) {
      tokens.push({ type: 'comment', text });
    } else if (
      text.startsWith('"') ||
      text.startsWith("'") ||
      text.startsWith('`')
    ) {
      tokens.push({ type: 'string', text });
    } else if (/^\d/.test(text)) {
      tokens.push({ type: 'number', text });
    } else if (KEYWORDS.has(text)) {
      tokens.push({ type: 'keyword', text });
    } else if (/^[A-Z]/.test(text) && text.length > 1) {
      tokens.push({ type: 'type', text });
    } else {
      tokens.push({ type: 'plain', text });
    }
    lastIndex = match.index + text.length;
  }

  if (lastIndex < line.length) {
    tokens.push({ type: 'plain', text: line.slice(lastIndex) });
  }
  return tokens;
}
