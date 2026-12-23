// 3.0: the whole design system – few values, used everywhere. The reasons are in DESIGN.md.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    // names replace Tailwind's own scales on purpose: a size or radius outside the system does not exist
    fontSize: {
      meta: ['0.8125rem', '1.125rem'],
      body: ['0.9375rem', '1.3125rem'],
      row: ['1rem', '1.375rem'],
      head: ['1.25rem', '1.625rem'],
      title: ['1.75rem', '2.125rem'],
      clock: ['clamp(5rem, 13vw, 10rem)', '1'],
    },
    fontWeight: { normal: 450, medium: 550, semibold: 600, bold: 700 },
    borderRadius: { none: '0', sm: '4px', md: '8px', lg: '16px', full: '9999px' },
    letterSpacing: { normal: '0', tight: '-0.015em' },
    extend: {
      colors: {
        page: v('page'),
        fg: v('fg'),
        'fg-2': v('fg-2'),
        fill: v('fill'),
        'fill-2': v('fill-2'),
        line: 'rgb(var(--fg) / 0.12)',
        lamp: v('lamp'), // only ever means: music is playing here
        bad: v('bad'),
        'pure-white': '#ffffff',
        'pure-black': '#000000',
      },
      spacing: { page: 'var(--page-x)' },
      fontFamily: { sans: ['"Schibsted Grotesk"', 'system-ui', 'sans-serif'] },
      boxShadow: { over: '0 0 0 1px rgb(0 0 0 / 0.06), 0 16px 48px -12px rgb(0 0 0 / 0.35)' },
      transitionTimingFunction: { soft: 'cubic-bezier(.2,.7,.2,1)' },
      transitionDuration: { DEFAULT: '160ms' },
    },
  },
  plugins: [],
};
