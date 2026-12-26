import { expect, test } from "bun:test";
import orbital from "../orbital-theme/extension";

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

test("Orbital declares only visual settings and optional delivery targets", () => {
  const theme = orbital.contributes.theme;
  expect(Object.keys(theme).sort()).toEqual(["assets", "dark", "light", "metrics", "targets", "themeApiVersion"]);
  expect(theme.themeApiVersion).toBe(1);
  expect(Object.keys(theme.light).sort()).toEqual(Object.keys(theme.dark).sort());
});

test("Orbital ships one scene, one drawing per resource and ten semantic masks", async () => {
  const { assets } = orbital.contributes.theme;
  const resources = ["model", "agent", "skill", "mcp", "organization", "user", "workspace"];
  const emblems = [...resources, "module", "usage", "brand"].map(kind => kind + "Emblem");
  const keys = ["scene", ...resources, ...emblems];
  expect(Object.keys(assets).sort()).toEqual(keys.sort());
  expect(new Set(Object.values(assets)).size).toBe(keys.length);

  let totalBytes = 0, totalPixels = 0;
  for (const [key, url] of Object.entries(assets)) {
    const format = emblems.includes(key) ? "png" : "webp";
    const prefix = `data:image/${format};base64,`;
    expect(url.startsWith(prefix)).toBe(true);
    const bytes = Buffer.from(url.slice(prefix.length), "base64");
    const image = await new Bun.Image(bytes).metadata();
    expect(image.format).toBe(format);
    expect(Math.max(image.width, image.height)).toBeLessThanOrEqual(2048);
    totalBytes += bytes.length;
    totalPixels += image.width * image.height;
  }
  expect(totalBytes).toBeLessThanOrEqual(1024 * 1024);
  expect(totalPixels).toBeLessThanOrEqual(16 * 1024 * 1024);
});
