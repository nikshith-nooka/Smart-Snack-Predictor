/** Design tokens live in src/index.css as CSS variables (light and dark); this maps them to Tailwind names. */
const token = name => `rgb(var(--${name}) / <alpha-value>)`;

export const keyframes = {
  // The welcome screen's entrance (fade-in) and Get started glow (pulse-glow) keep the values they had before
  // the redesign; src/lib/intro.test.ts fails if they change.
  'fade-in': {
    '0%': { opacity: '0' },
    '100%': { opacity: '1' },
  },
  'slide-in-up': {
    '0%': { transform: 'translateY(20px)', opacity: '0' },
    '100%': { transform: 'translateY(0)', opacity: '1' },
  },
  'pulse-glow': {
    '0%, 100%': { boxShadow: '0 0 0 0px hsl(var(--color-primary) / 0.3)' },
    '50%': { boxShadow: '0 0 0 10px hsl(var(--color-primary) / 0)' },
  },
  rise: {
    '0%': { transform: 'translateY(8px)', opacity: '0' },
    '100%': { transform: 'translateY(0)', opacity: '1' },
  },
  shimmer: {
    '0%': { backgroundPosition: '-200% 0' },
    '100%': { backgroundPosition: '200% 0' },
  },
};

export const animation = {
  'fade-in': 'fade-in 0.5s ease-out forwards',
  'slide-in-up': 'slide-in-up 0.5s ease-out forwards',
  'pulse-glow': 'pulse-glow 2s infinite',
  rise: 'rise 0.28s cubic-bezier(0.23, 1, 0.32, 1) both',
  shimmer: 'shimmer 1.6s linear infinite',
};

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        background: token('oat'),
        surface: token('surface'),
        sand: token('sand'),
        line: token('line'),
        foreground: token('ink'),
        muted: { DEFAULT: token('sand'), foreground: token('muted') },
        primary: { DEFAULT: token('forest'), foreground: token('on-forest'), soft: token('forest-soft') },
        accent: { DEFAULT: token('orange'), foreground: token('on-orange'), soft: token('orange-soft') },
        danger: { DEFAULT: token('danger'), soft: token('danger-soft') },
        ok: token('ok'),
        grade: { a: '#038141', b: '#85BB2F', c: '#FECB02', d: '#EE8100', e: '#E63E11' },
      },
      fontFamily: {
        display: ['"IBM Plex Sans Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['"IBM Plex Sans Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: { card: '0.5rem', tile: '0.375rem' }, // Ledger: square-ish
      boxShadow: {
        lift: '0 1px 2px rgb(var(--shadow) / 0.06)', // Ledger: flat cards, a hairline of shadow
        float: '0 8px 24px -12px rgb(var(--shadow) / 0.35)',
      },
      transitionTimingFunction: { out: 'cubic-bezier(0.23, 1, 0.32, 1)', drawer: 'cubic-bezier(0.32, 0.72, 0, 1)' },
      keyframes,
      animation,
    },
  },
};
