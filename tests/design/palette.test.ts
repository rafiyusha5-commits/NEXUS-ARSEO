import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readTheme, themeCookie, THEMES } from "../../src/lib/theme/theme.ts";

// The palette of 30.11.2026 (variant B with a dark theme): every colour of the interface is a token of src/app/globals.css,
// defined once for the light theme and once for the dark one; the pairs the interface puts together read at WCAG AA.
const css = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");
const freight = readFileSync(new URL("../../src/app/freight/style.css", import.meta.url), "utf8");

function block(source: string, start: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `no block ${start}`);
  const open = source.indexOf("{", from + start.length - 1);
  return source.slice(open + 1, source.indexOf("}", open));
}
function tokens(body: string): Map<string, string> {
  return new Map([...body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}
const paletteStart = css.indexOf("/* Palette");
const light = tokens(block(css.slice(paletteStart), ":root {"));
const dark = tokens(block(css, ':root[data-theme="dark"] {'));
const system = tokens(block(css, ':root[data-theme="system"] {'));

function rgb(value: string, theme: Map<string, string>): [number, number, number] {
  const resolved = value.startsWith("var(") ? theme.get(value.slice(6, -1)) ?? light.get(value.slice(6, -1)) : value;
  assert.ok(resolved, `unknown token ${value}`);
  if (resolved.startsWith("var(")) return rgb(resolved, theme);
  const hex = resolved.replace("#", "");
  assert.match(hex, /^[0-9a-fA-F]{6}$/, `${value} is not a six-digit colour`);
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}
function luminance([r, g, b]: [number, number, number]) {
  const channel = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(theme: Map<string, string>, fg: string, bg: string) {
  const [a, b] = [luminance(rgb(`var(--${fg})`, theme)), luminance(rgb(`var(--${bg})`, theme))].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

// Text of the interface on the surfaces it is put on: 4.5:1 (WCAG AA for normal text).
const text: Array<[string, string[]]> = [
  ["ink", ["paper", "surface", "surface-2", "neutral-soft"]],
  ["muted", ["paper", "surface", "surface-2", "neutral-soft"]],
  ["subtle", ["paper", "surface", "surface-2", "neutral-soft"]],
  ["success", ["surface", "success-soft"]], ["warning", ["surface", "warning-soft"]], ["danger", ["surface", "danger-soft"]], ["info", ["surface", "info-soft"]],
  ["accent-strong", ["surface", "accent-soft"]], ["document-link", ["surface", "surface-2"]], ["document-link-hover", ["surface"]],
  ["on-inverse", ["inverse"]], ["inverse-muted", ["inverse"]], ["on-danger", ["danger-solid"]],
  ["accent", ["surface", "paper"]], ["on-brand-red", ["brand-red"]], ["on-brand-red-soft", ["brand-red"]], ["paper", ["ink"]],
  ["ink", ["truck-soft"]], ["muted", ["truck-soft"]], // the bar of a truck over its goods
  ...[1, 2, 3, 4, 5, 6].map((tone): [string, string[]] => [`order-${tone}`, [`order-${tone}-soft`, "surface"]]), // the mark of an order
];
// Lines and marks that are not text (focus ring, the green of a selected tab): 3:1.
const marks: Array<[string, string]> = [["focus", "surface"], ["focus", "paper"], ["primary", "surface"], ["primary", "paper"], ["chart-1", "surface"], ["chart-2", "surface"]];

describe("palette", () => {
  it("prints in the light palette whatever the theme of the screen", () => {
    const at = (start: string) => css.lastIndexOf("@media", css.indexOf(start));
    assert.match(css.slice(at(':root[data-theme="dark"] {')), /^@media screen \{/);
    assert.match(css.slice(at(':root[data-theme="system"] {')), /^@media screen and \(prefers-color-scheme: dark\) \{/);
  });

  it("defines the dark theme for every colour it changes, and the system theme as the same dark", () => {
    for (const name of dark.keys()) assert.ok(light.has(name), `--${name} of the dark theme has no light value`);
    assert.deepEqual([...system.entries()], [...dark.entries()], "the system dark theme must equal the dark theme");
    for (const name of ["paper", "surface", "ink", "muted", "subtle", "line", "primary", "on-primary", "success", "warning", "danger", "info", "inverse", "focus", "truck-soft", "order-1", "order-6-soft"])
      assert.ok(dark.has(name), `--${name} must have a dark value`);
  });

  for (const [name, theme] of [["light", light], ["dark", dark]] as const) {
    it(`reads at 4.5:1 for text and 3:1 for marks in the ${name} theme`, () => {
      const failures: string[] = [];
      for (const [fg, backgrounds] of text) for (const bg of backgrounds) {
        const ratio = contrast(theme, fg, bg);
        if (ratio < 4.5) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)}`);
      }
      for (const [fg, bg] of marks) {
        const ratio = contrast(theme, fg, bg);
        if (ratio < 3) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)} (mark)`);
      }
      assert.deepEqual(failures, []);
    });
  }

  it("keeps the brand green of buttons as the owners chose it: 4.5:1 in the dark theme, at least 3:1 in the light one", () => {
    // Owner decision of 25.11.2026 (docs/work-log.md): #009B77 with white text, about 3.5:1 — bold text of a button
    // reads, below 4.5:1 for small text. The light theme keeps it; the question is open with the owners.
    assert.equal(light.get("primary"), "#009B77");
    assert.ok(contrast(light, "on-primary", "primary") >= 3);
    assert.ok(contrast(dark, "on-primary", "primary") >= 4.5);
  });

  it("has no colour written outside the palette, except the few that are the same in any theme", () => {
    const literal = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;
    const allowed = new Set([
      "rgba(20,20,20,.1)", "rgba(16,24,40,.06)", "rgba(255,255,255,.18)", "rgba(0,0,0,.35)", // shadow and focus-ring tokens
      "#000", // the camera picture of the scanner
      "rgba(255,255,255,.16)", // the counter on a selected (green) tab
    ]);
    const outside = (source: string) => {
      let rest = source;
      for (const start of [":root {", ':root[data-theme="dark"] {', ':root[data-theme="system"] {']) {
        let at = rest.indexOf(start);
        while (at >= 0) { const end = rest.indexOf("}", at); rest = rest.slice(0, at) + rest.slice(end + 1); at = rest.indexOf(start); }
      }
      return [...rest.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(literal)].map(([value]) => value).filter(value => !allowed.has(value));
    };
    assert.deepEqual(outside(css), []);
    assert.deepEqual(outside(freight), []);
  });
});

describe("theme choice", () => {
  it("is light unless the cookie holds one of the three themes", () => {
    assert.deepEqual(THEMES, ["light", "dark", "system"]);
    assert.equal(readTheme(undefined), "light");
    assert.equal(readTheme("dark"), "dark");
    assert.equal(readTheme("system"), "system");
    assert.equal(readTheme("\"><script>"), "light");
    assert.equal(readTheme("Dark"), "light");
  });
  it("is saved for the whole site for a year, not sent to other sites, secure on HTTPS", () => {
    assert.equal(themeCookie("dark", true), "nexus-theme=dark; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    assert.equal(themeCookie("system", false), "nexus-theme=system; Path=/; Max-Age=31536000; SameSite=Lax");
  });
});
