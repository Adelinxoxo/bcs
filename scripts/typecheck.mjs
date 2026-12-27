// Type check of everything, the .vue files included: tsc alone does not look into those.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compileScript, parse } from "@vue/compiler-sfc";

const OUT = ".vue-check";
const unknownNames = [];
rmSync(OUT, { recursive: true, force: true });
const write = (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
};
for (const file of readdirSync("src", { recursive: true }).filter((name) => name.endsWith(".vue"))) {
    const { descriptor } = parse(readFileSync(join("src", file), "utf8"), { filename: file });
    const name = file.replace(/\.vue$/, ".ts");
    // As it was written: here names that get in each other's way are found
    write(join(OUT, "scripts", name), `${descriptor.script?.content ?? ""}\n${descriptor.scriptSetup.content}\nexport {};\n`);
    // With its template turned into code: here properties the template uses and nobody made
    const { content } = compileScript(descriptor, { id: file, inlineTemplate: true });
    write(join(OUT, "templates", name), content);
    // Vue looks up names it does not know in _ctx, where they are simply undefined
    for (const [, unknown] of content.matchAll(/\b_ctx\.(?!\$)(\w+)/g)) {
        unknownNames.push(`src/${file.replaceAll("\\", "/")}: the template uses "${unknown}", which does not exist there`);
    }
}
const config = (part, options) => write(join(OUT, part, "tsconfig.json"), JSON.stringify({
    extends: "../../tsconfig.json",
    compilerOptions: { paths: { "@/*": ["../../src/*"] }, ...options },
    include: ["./**/*.ts", "../../src/**/*", "../../types/**/*", "../../node_modules/bc-stubs/bc/**/*.d.ts"],
}));
config("scripts", {});
config("templates", { noImplicitAny: false, strictNullChecks: false });

const check = (part) => new Promise((resolve) => {
    const tsc = spawn(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit", "--pretty", "false", "-p", join(OUT, part)]);
    let text = "";
    tsc.stdout.on("data", (chunk) => { text += chunk; });
    tsc.stderr.on("data", (chunk) => { text += chunk; });
    tsc.on("close", (code) => resolve({ code, lines: text.split(/\r?\n/).filter((line) => line !== "") }));
});
// The scripts cover src/ too. Inside a v-if a template knows more than the type
// check does, so there only what does not exist counts, not what might not fit.
const [scripts, templates] = await Promise.all([check("scripts"), check("templates")]);
const missing = templates.lines.filter((line) => line.startsWith(`${OUT}/templates/`) && !line.includes("error TS2345"));
rmSync(OUT, { recursive: true, force: true });
for (const line of [...scripts.lines, ...missing, ...unknownNames]) {
    console.log(line);
}
// Without a single message something else went wrong with the check itself
const broken = templates.code !== 0 && templates.lines.length === 0;
process.exit(scripts.code !== 0 || missing.length > 0 || unknownNames.length > 0 || broken ? 1 : 0);
