// Builds everything the public page serves into docs/ (GitHub Pages reads it from there).
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const { version, homepage, repository } = JSON.parse(readFileSync("package.json", "utf8"));
if (!homepage || !repository) {
    console.error('Fill in "homepage" and "repository" in package.json first.');
    process.exit(1);
}
if (spawnSync(process.execPath, ["build.mjs"], { stdio: "inherit" }).status !== 0) {
    process.exit(1);
}
rmSync("docs", { recursive: true, force: true });
mkdirSync("docs");
for (const file of ["index.html", "bcsLoader.user.js"]) {
    writeFileSync(`docs/${file}`, readFileSync(`site/${file}`, "utf8")
        .replaceAll("{{HOME}}", homepage).replaceAll("{{REPO}}", repository).replaceAll("{{VERSION}}", version));
}
copyFileSync("site/icon.svg", "docs/icon.svg");
copyFileSync("dist/bcs.js", "docs/bcs.js");
writeFileSync("docs/version.json", `${JSON.stringify({ version })}\n`);
// Serve the files as they are, without GitHub's page generator
writeFileSync("docs/.nojekyll", "");
console.log(`Release ${version} is ready in docs/`);
