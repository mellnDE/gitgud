import { describe, expect, it } from 'vitest';
import { tokenizeLine } from '../syntax';

describe('tokenizeLine', () => {
  it('highlights keywords, strings, and numbers safely', () => {
    const tokens = tokenizeLine('const port = 1420; // "comment"', 'src/app.ts');
    expect(tokens.some((t) => t.type === 'keyword' && t.text === 'const')).toBe(true);
    expect(tokens.some((t) => t.type === 'number' && t.text === '1420')).toBe(true);
    expect(tokens.some((t) => t.type === 'comment')).toBe(true);
  });

  it('preserves exact input text across joined tokens', () => {
    const input = 'pub fn add(a: i32) -> i32 { return a + 1; }';
    const joined = tokenizeLine(input, 'lib.rs').map((t) => t.text).join('');
    expect(joined).toBe(input);
  });
});
