/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: 'rgb(var(--ink) / <alpha-value>)',
        white: 'rgb(var(--fg) / <alpha-value>)',
        black: 'rgb(var(--bg) / <alpha-value>)',
        'pure-white': '#ffffff',
        'pure-black': '#000000',
        accent: 'rgb(var(--accent) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Inter', 'SF Pro Display', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      boxShadow: {
        cover: '0 30px 80px -20px rgba(0,0,0,.75), 0 10px 30px -10px rgba(0,0,0,.6)',
        tile: '0 14px 30px -16px rgba(0,0,0,.7)',
      },
      transitionTimingFunction: {
        soft: 'cubic-bezier(.22,.61,.36,1)',
      },
    },
  },
  plugins: [],
};
