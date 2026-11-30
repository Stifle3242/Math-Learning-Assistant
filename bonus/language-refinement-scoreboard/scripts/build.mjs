import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const webRoot = resolve(projectRoot, "web");
const distRoot = resolve(projectRoot, "dist");
const katexRoot = resolve(projectRoot, "node_modules/katex");

const [
  htmlSource, css, clientScript, runtime, latestSkill,
  katexCss, katexScript, autoRenderScript, katexLicense,
] = await Promise.all([
  readFile(resolve(webRoot, "index.html"), "utf8"),
  readFile(resolve(webRoot, "styles.css"), "utf8"),
  readFile(resolve(webRoot, "app.js"), "utf8"),
  readFile(resolve(projectRoot, "worker/runtime.js"), "utf8"),
  readFile(resolve(projectRoot, "../../skills/language-refinement/SKILL.md"), "utf8"),
  readFile(resolve(katexRoot, "dist/katex.min.css"), "utf8"),
  readFile(resolve(katexRoot, "dist/katex.min.js"), "utf8"),
  readFile(resolve(katexRoot, "dist/contrib/auto-render.min.js"), "utf8"),
  readFile(resolve(katexRoot, "LICENSE"), "utf8"),
]);

// Bundle WOFF2 fonts into the Worker page so rendering needs no external assets.
const fontSources = /url\(fonts\/([\w.-]+\.woff2)\)[^;}]+/g;
const fontNames = [...new Set(Array.from(katexCss.matchAll(fontSources), (match) => match[1]))];
if (!fontNames.length) throw new Error("KaTeX font sources are missing");
const fonts = new Map(await Promise.all(fontNames.map(async (filename) => {
  const font = await readFile(resolve(katexRoot, "dist/fonts", filename));
  return [filename, font.toString("base64")];
})));
const embeddedKatexCss = katexCss.replace(
  fontSources,
  (_, filename) => 'url("data:font/woff2;base64,' + fonts.get(filename) + '") format("woff2")',
);

const normalizedSkill = latestSkill.replace(/\r\n/g, "\n").trimEnd();
const presetScript = "const latestLanguageRefinementSkill = " + JSON.stringify(normalizedSkill) + ";";
const browserScripts = [katexScript, autoRenderScript, presetScript, clientScript]
  .map((source) => "<script>" + source.replace(/<\/script/gi, "<\\/script") + "</script>")
  .join("\n");

const page = htmlSource
  .replace('<link rel="stylesheet" href="./styles.css" />',
    () => "<style>\n/*\n" + katexLicense + "\n*/\n" + embeddedKatexCss + "\n" + css + "\n</style>")
  .replace('<script src="./app.js"></script>', () => browserScripts);

await mkdir(resolve(distRoot, "server"), { recursive: true });
await writeFile(
  resolve(distRoot, "server/index.js"),
  `const page = ${JSON.stringify(page)};\n${runtime}`,
  "utf8",
);

console.log(`Built ${distRoot}`);
