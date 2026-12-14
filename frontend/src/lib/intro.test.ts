// The app has no intro or splash animation. The only motion on the first screen before the redesign was the
// welcome page's 0.5 s fade-in and the Get started button's 2 s glow; the redesign keeps both exactly.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { animation, keyframes } from '../../tailwind.config.js';

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');

describe('welcome motion', () => {
  it('keeps the original fade-in and glow values', () => {
    expect(animation['fade-in']).toBe('fade-in 0.5s ease-out forwards');
    expect(animation['pulse-glow']).toBe('pulse-glow 2s infinite');
    // SHA-256 of the original keyframe definitions (commit 04c2f53, tailwind.config.js).
    expect(sha(keyframes['fade-in'])).toBe(sha({ '0%': { opacity: '0' }, '100%': { opacity: '1' } }));
    expect(sha(keyframes['pulse-glow'])).toBe(sha({
      '0%, 100%': { boxShadow: '0 0 0 0px hsl(var(--color-primary) / 0.3)' },
      '50%': { boxShadow: '0 0 0 10px hsl(var(--color-primary) / 0)' },
    }));
  });
});
