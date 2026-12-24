import { icons } from "./icons";
import { assets } from "./art";
import copy from "./copy.json";

const light = {
  brand: "#a6470e", "brand-hover": "#96400d", "brand-active": "#81370b",
  forest: "#0d1829", "forest-raised": "#152337", "forest-selected": "#1c2636",
  accent: "#f1f7ff", paper: "#eef2f7", surface: "#ffffff", subtle: "#e8eef6",
  ink: "#17233a", muted: "#52667e", placeholder: "#52667e", border: "#8296ae", divider: "#d5dfeb",
  "on-forest": "#f1f7ff", "muted-on-forest": "#bdd1e7", "orbit-line": "#91cfff", "orbit-dot": "#ffa464",
  success: "#147156", warning: "#a54d12", error: "#bc3c38", info: "#125b94",
  "warning-bg": "#f9eee5", "error-bg": "#faecec", "info-bg": "#deecff",
  field: "#ffffff", "on-brand": "#ffffff", "on-accent": "#0d1829",
  "error-hover": "#ae3733", "error-active": "#96302c",
  "switch-track": "#125b94", "switch-track-hover": "#104f81", "switch-thumb": "#ffffff",
  link: "#125b94",
} as const;

const dark = {
  ...light,
  brand: "#ffa464", "brand-hover": "#ffb37e", "brand-active": "#ec9252",
  paper: "#09111e", surface: "#101c2c", subtle: "#152337",
  ink: "#edf3fc", muted: "#aabbd0", placeholder: "#aabbd0", border: "#657d99", divider: "#263548",
  success: "#85c6ab", warning: "#e6bd83", error: "#f39e99", info: "#91cfff",
  "warning-bg": "#302f32", "error-bg": "#322c39", "info-bg": "#1c3145",
  field: "#101c2c", "on-brand": "#261207",
  "error-hover": "#ffaca5", "error-active": "#e68b87",
  "switch-track": "#91cfff", "switch-track-hover": "#a8d9ff", "switch-thumb": "#0d1829",
  link: "#91cfff",
} as const;

export const visualTheme = {
  themeApiVersion: 1,
  copy,
  light,
  dark,
  metrics: {
    font: "system",
    fontSize: 14,
    headingSize: 26,
    controlHeight: 36,
    radius: 6,
    cardRadius: 14,
    selectionRadius: 12,
    spacing: 16,
  },
  variants: {
    resourceBrowser: "master-detail",
    pageHeader: "illustrated",
    resourceSummary: "dossier",
    navigation: "grouped",
    header: "overlay",
    iconography: "custom",
    toolbar: "integrated",
    resourceRow: "structured",
    resourceActions: "hierarchical",
    drawer: "sectioned",
  },
  assets: { ...assets, ...icons },
  targets: { login: true, workbench: true },
} as const;
