// Unit tests: bundles every test/*.test.ts with the real modules and runs them in Node.
import * as esbuild from "esbuild";
import Vue from "unplugin-vue/esbuild";
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const out = ".test-build";
rmSync(out, { recursive: true, force: true });
await esbuild.build({
    entryPoints: readdirSync("test").filter((f) => f.endsWith(".test.ts")).map((f) => join("test", f)),
    outdir: out,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2022",
    loader: { ".png": "dataurl", ".css": "text" },
    plugins: [Vue({ isProduction: true })],
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    define: {
        BCP_VERSION: '"test"',
        BCP_DEV_ENV: "false",
        BCP_STABLE: "true",
        BCP_SAVE_KEY: '""',
        "process.env.NODE_ENV": '"production"',
        __VUE_OPTIONS_API__: "false",
        __VUE_PROD_DEVTOOLS__: "false",
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
    },
    logLevel: "warning",
});
const result = spawnSync(process.execPath, ["--test", `${out}/*.test.mjs`], { stdio: "inherit" });
rmSync(out, { recursive: true, force: true });
process.exit(result.status ?? 1);
