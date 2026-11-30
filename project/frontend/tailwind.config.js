/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{html,ts}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['"Playfair Display"', 'Georgia', 'serif'],
      },
    },
  },
  plugins: [require('daisyui')],
  daisyui: {
    themes: [
      {
        bistro: {
          primary: '#c2410c',
          'primary-content': '#fff7ed',
          secondary: '#292524',
          'secondary-content': '#fafaf9',
          accent: '#0f766e',
          neutral: '#1c1917',
          'neutral-content': '#fafaf9',
          'base-100': '#ffffff',
          'base-200': '#f7f4ef',
          'base-300': '#e9e3d8',
          'base-content': '#1c1917',
          info: '#2563eb',
          success: '#15803d',
          warning: '#d97706',
          error: '#dc2626',
          '--rounded-box': '0.9rem',
          '--rounded-btn': '0.6rem',
        },
      },
    ],
  },
};
