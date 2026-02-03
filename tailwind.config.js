/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './app/**/*.{js,jsx}',
    './components/**/*.{js,jsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"SF Pro Display"', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'sans-serif'],
      },
      colors: {
        bc: {
          blue: '#0071E3',
          blueSoft: '#E8F2FF',
          pos: '#30D158',
          neg: '#FF453A',
          warn: '#FF9F0A',
          text: '#1D1D1F',
          t2: '#6E6E73',
          t3: '#86868B',
          t4: '#AEAEB2',
          bg: '#F5F5F7',
          card: '#FFFFFF',
          border: '#D2D2D7',
          borderLight: '#E8E8ED',
        }
      }
    },
  },
  plugins: [],
};
