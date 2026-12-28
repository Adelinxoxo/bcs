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
    // The same code as in the browser, not its variant for Node
    alias: { fflate: "fflate/browser" },
    target: "es2022",
    loader: { ".png": "dataurl", ".svg": "dataurl", ".css": "text" },
    plugins: [Vue({ isProduction: true })],
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    define: {
        BCS_BUILD: '"0.1.0"',
        BCS_HOME_URL: '"https://bcs.test"',
        BCS_SOURCE_URL: '""',
        BCS_DEV_ENV: "false",
        BCS_STABLE: "true",
        "process.env.NODE_ENV": '"production"',
        __VUE_OPTIONS_API__: "false",
        __VUE_PROD_DEVTOOLS__: "false",
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
    },
    logLevel: "warning",
});
const result = spawnSync(process.execPath, ["--test", "--test-force-exit", "--test-timeout=20000", `${out}/*.test.mjs`], { stdio: "inherit" });
rmSync(out, { recursive: true, force: true });
process.exit(result.status ?? 1);
