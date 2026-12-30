// npm test: runs every case in test/cases.mjs in a fresh process against the built script.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = p => fileURLToPath(new URL(p, import.meta.url));
mkdirSync(at("./.build"), { recursive: true });
copyFileSync(at("../../install/execperience.vjs"), at("./.build/execperience.mjs"));
mkdirSync(at("../node_modules/cs_script"), { recursive: true });
writeFileSync(at("../node_modules/cs_script/package.json"), JSON.stringify({ name: "cs_script", type: "module", exports: { "./point_script": "./point_script.mjs" } }));
writeFileSync(at("../node_modules/cs_script/point_script.mjs"), 'export * from "../../test/mock.mjs";\n');

const { cases } = await import("./cases.mjs");
if (process.argv[2]) { await cases[process.argv[2]](); process.exit(0); }
let failed = 0;
for (const name of Object.keys(cases)) {
    const r = spawnSync(process.execPath, [at("./run-tests.mjs"), name], { encoding: "utf8" });
    console.log(`  ${r.status === 0 ? "ok  " : "FAIL"}  ${name}`);
    if (r.status !== 0) { failed++; console.log((r.stderr || r.stdout).split("\n").filter(l => /Error|---|cases\.mjs/.test(l)).slice(0, 5).join("\n")); }
}
console.log(failed ? `\n${failed} failed` : `\nall ${Object.keys(cases).length} passed`);
process.exit(failed ? 1 : 0);
