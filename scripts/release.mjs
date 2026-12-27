// Builds everything the public page serves into docs/ (GitHub Pages reads it from there).
import { spawnSync } from "node:child_process";
import { transform } from "esbuild";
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
// The bookmark is on the page twice: as a link to drag and as text to copy
const bookmark = readFileSync("site/bookmark.js", "utf8").trim();
for (const file of ["index.html", "bcsLoader.user.js"]) {
    writeFileSync(`docs/${file}`, readFileSync(`site/${file}`, "utf8")
        .replaceAll("{{BOOKMARK}}", () => bookmark).replaceAll("{{HOME}}", homepage).replaceAll("{{REPO}}", repository).replaceAll("{{VERSION}}", version));
}
copyFileSync("site/icon.svg", "docs/icon.svg");
copyFileSync("dist/bcs.js", "docs/bcs.js");
// Players who still have an older version read here what the new one brings
const { code } = await transform(readFileSync("src/system/Changes.ts", "utf8"), { loader: "ts", format: "esm" });
const { CHANGES } = await import(`data:text/javascript,${encodeURIComponent(code)}`);
const news = CHANGES.find((c) => c.version === version)?.changes;
if (!news) {
    throw new Error(`src/system/Changes.ts says nothing about ${version}`);
}
writeFileSync("docs/version.json", `${JSON.stringify({ version, news })}\n`);
// Serve the files as they are, without GitHub's page generator
writeFileSync("docs/.nojekyll", "");
console.log(`Release ${version} is ready in docs/`);
