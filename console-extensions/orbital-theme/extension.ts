import { visualTheme } from "./theme";

export { visualTheme };

export default {
  key: "orbital-theme",
  name: "母舰 · Orbital",
  version: "1.4.0",
  host: "^2.2.0",
  contributes: { theme: visualTheme },
} as const;
