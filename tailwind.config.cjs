/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './*.tsx', './components/**/*.tsx'],
  theme: {
    extend: {
      colors: {
        primary: '#09090b', secondary: '#52525b', accent: '#f4f4f5',
        success: '#047857', danger: '#b91c1c', warning: '#92400e',
        background: '#ffffff', surface: '#fafafa', border: '#e4e4e7',
      },
    },
  },
};
