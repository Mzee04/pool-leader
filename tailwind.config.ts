import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#121410",
        paper: "#e7e1d1",
        muted: "#a39e90",
        acid: "#d6ff4a",
        amber: "#e2a35a",
        sea: "#8fbfa8",
        rose: "#e07a6a",
        panel: "#1c1e17",
      },
      fontFamily: {
        serif: ["var(--font-serif)", "Georgia", "serif"],
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        inset: "inset 0 0 0 1px rgba(231,225,209,0.14)",
      },
    },
  },
  plugins: [],
};

export default config;
