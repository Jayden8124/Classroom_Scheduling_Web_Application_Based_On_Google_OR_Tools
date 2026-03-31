import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: "#FF5722",
          50: "#FFF3EE",
          100: "#FFE4D6",
          200: "#FFC5A8",
          300: "#FFA07A",
          400: "#FF7A4D",
          500: "#FF5722",
          600: "#E54018",
          700: "#CC3615",
          800: "#A82B10",
          900: "#85220C",
        },
        accent: {
          DEFAULT: "#5B8CFF",
          50: "#EEF3FF",
          100: "#D6E4FF",
          200: "#ADCAFF",
          300: "#85AFFF",
          400: "#5B8CFF",
          500: "#3D72F5",
          600: "#2858E0",
          700: "#1D43C2",
          800: "#1432A0",
          900: "#0D2280",
        },
        success: "#22C55E",
      },
      fontFamily: {
        sans: ["Plus Jakarta Sans", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
