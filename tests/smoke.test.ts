import { expect, test } from 'vitest';
import { TOKENS } from '../src/core/tokens';

test('TOKENS has 13 entries with unique mints', () => {
  expect(TOKENS).toHaveLength(13);
  expect(new Set(TOKENS.map((t) => t.mint)).size).toBe(13);
});
