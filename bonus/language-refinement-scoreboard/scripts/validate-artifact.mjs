import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const workerPath = resolve(projectRoot, "dist/server/index.js");
const [source, latestSkill] = await Promise.all([
  readFile(workerPath, "utf8"),
  readFile(resolve(projectRoot, "../../skills/language-refinement/SKILL.md"), "utf8"),
]);

const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const workerModule = await import(moduleUrl);
assert.equal(typeof workerModule.default?.fetch, "function");

const pageResponse = await workerModule.default.fetch(new Request("https://example.test/"), {}, {});
assert.equal(pageResponse.status, 200);
const html = await pageResponse.text();
assert.match(html, /Language Skill 评分台/);
assert.match(html, /id="load-latest-skill"/);
const normalizedSkill = latestSkill.replace(/\r\n/g, "\n").trimEnd();
assert.ok(html.includes("const latestLanguageRefinementSkill = " + JSON.stringify(normalizedSkill) + ";"));

console.log("Artifact is valid ESM and serves the application");
