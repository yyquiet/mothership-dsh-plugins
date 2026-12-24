import { expect, test } from "bun:test";
import orbital from "../orbital-theme/extension";
import { zh, en } from "../../orbital-workbench/src/locale.js";

test("Orbital keeps its package identity and covers both optional targets", async () => {
  const directory = new URL("../orbital-theme/", import.meta.url);
  const pkg = await Bun.file(new URL("package.json", directory)).json();
  const readme = await Bun.file(new URL("README.md", directory)).text();
  expect(pkg.name).toBe(orbital.key);
  expect(pkg.version).toBe(orbital.version);
  const lock = await Bun.file(new URL("package-lock.json", directory)).json();
  expect(lock.version).toBe(pkg.version);
  expect(lock.packages[""].version).toBe(pkg.version);
  expect(orbital.host).toBe("^2.2.0");
  expect(readme).toContain("`" + orbital.version + "`");
  expect(Object.keys(orbital.contributes)).toEqual(["theme"]);
  expect(orbital.contributes.theme.targets).toEqual({ login: true, workbench: true });
});

test("Orbital pairs the public greeting with the native workbench vocabulary", () => {
  const { copy } = orbital.contributes.theme;
  for (const [language, baseline] of [["zh-CN", zh], ["en-US", en]] as const) {
    const greeting = copy.console[language]["identity.welcomeBack"];
    const deck = copy.workbench[language]["mothership.orbital"];
    expect(greeting).toBe(language === "zh-CN" ? "欢迎登舰" : "Welcome aboard");
    expect(deck.hello).toBe(greeting);
    expect(deck.welcome).toContain("{name}");
    expect(Object.keys(copy.console[language])).toEqual(["identity.welcomeBack"]);
    expect(Object.keys(copy.workbench[language])).toEqual(["mothership.orbital"]);
    expect(Object.keys(deck).sort()).toEqual(["hello", "welcome"]);
    // The host declares slots and variables; the actual baseline lives in the DSH bundle.
    for (const [key, value] of Object.entries(deck)) {
      const original = baseline[key as keyof typeof baseline];
      expect(original).toBeString();
      expect(value.match(/\{[^}]+\}/g)).toEqual(original.match(/\{[^}]+\}/g));
    }
  }
});

test("Orbital supplies the workbench scene, five distinct headers, drawings and semantic masks", () => {
  const { assets, variants } = orbital.contributes.theme;
  expect(variants).toMatchObject({ pageHeader: "illustrated", resourceBrowser: "master-detail",
    resourceSummary: "dossier", iconography: "custom" });
  const scenes = [assets.scene, assets.modelScene, assets.agentScene, assets.skillScene, assets.mcpScene, assets.directoryScene];
  expect(new Set(scenes).size).toBe(6);
  for (const scene of scenes) expect(scene.startsWith("data:image/webp;base64,")).toBe(true);
  const keys = new Set(Object.keys(assets));
  for (const kind of ["organization", "user", "model", "agent", "skill", "mcp", "module", "usage", "workspace", "brand"])
    expect(keys.has(kind + "Emblem")).toBe(true);
  for (let n = 1; n <= 6; n++) {
    expect(keys.has("agent" + n)).toBe(true);
    expect(keys.has("agent" + n + "Icon")).toBe(true);
    expect(keys.has("modelMark" + n)).toBe(true);
  }
});
