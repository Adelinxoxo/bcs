import * as esbuild from "esbuild";
import Vue from "unplugin-vue/esbuild";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

// Load .env (KEY=VALUE lines) without a dotenv dependency; real env vars win.
let envFile = "";
try {
    envFile = readFileSync(new URL("./.env", import.meta.url), "utf8");
} catch {
    // no .env present - fine
}
for (const line of envFile.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) {
        process.env[match[1]] = match[2];
    }
}

const args = process.argv.slice(2);
const serve = args.includes("--serve");
const dev = serve || args.includes("--dev");

const SERVE_PORT = 3045;

/**
 * Compiles the Tailwind stylesheet for the DOM UI into src/ui/generated/
 * (git-ignored; imported into the bundle as text and injected into the
 * window's shadow root). Only writes on change, so watch mode does not
 * rebuild in a loop. Preflight is deliberately not imported - its reset
 * would restyle the whole club page.
 */
function buildTailwind() {
    const input = fileURLToPath(new URL("./src/ui/app.css", import.meta.url));
    const output = fileURLToPath(new URL("./src/ui/generated/tailwind.css", import.meta.url));
    const cli = fileURLToPath(new URL("./node_modules/@tailwindcss/cli/dist/index.mjs", import.meta.url));
    mkdirSync(new URL("./src/ui/generated/", import.meta.url), { recursive: true });
    const result = spawnSync(process.execPath, [cli, "-i", input, "-o", `${output}.tmp`, ...(dev ? [] : ["--minify"])], {
        stdio: ["ignore", "ignore", "inherit"],
    });
    if (result.status !== 0) {
        throw new Error(`Tailwind build failed (exit ${result.status})`);
    }
    // The club scales its root font size with the window, so rem would make our
    // text and spacing twice as large in the game: use fixed pixels instead
    const fresh = readFileSync(`${output}.tmp`, "utf8")
        .replace(/(?<![\w-])(\d*\.?\d+)rem\b/g, (_, n) => `${+(n * 16).toFixed(3)}px`);
    if (!existsSync(output) || readFileSync(output, "utf8") !== fresh) {
        writeFileSync(output, fresh);
    }
}
buildTailwind();

// The MIT license of BC+ asks that its notice travels with every copy, so it
// goes into the add-on file itself, not only into the repository
const legalBanner = "/*! BCS (Bondage Club Submission) by Adelin, based on BC+ by Seles84.\n\n"
    + `${readFileSync(new URL("./LICENSE", import.meta.url), "utf8").replace(/\r/g, "").trim()}\n\n`
    // fflate asks for the same and has no notice in its code
    + `Includes fflate under the same license. ${/^Copyright.*$/m.exec(readFileSync(new URL("./node_modules/fflate/LICENSE", import.meta.url), "utf8"))[0].trim()}\n*/`;

/** @type {esbuild.BuildOptions} */
const options = {
    entryPoints: ["src/index.ts"],
    outfile: "dist/bcs.js",
    bundle: true,
    format: "iife",
    banner: { js: legalBanner },
    platform: "browser",
    target: "es2022",
    minify: !dev,
    sourcemap: dev ? "inline" : false,
    loader: {
        ".png": "dataurl",
        ".svg": "dataurl",
        // Stylesheets ship as strings and are injected into the UI shadow root
        ".css": "text",
    },
    plugins: [
        Vue({ isProduction: !dev }),
        {
            name: "bcs-tailwind",
            setup(build) {
                let first = true;
                build.onStart(() => {
                    // Initial CSS was built at script start; regenerate on
                    // watch rebuilds so new utility classes appear
                    if (first) {
                        first = false;
                        return;
                    }
                    buildTailwind();
                });
            },
        },
    ],
    define: {
        BCS_BUILD: JSON.stringify(dev ? pkg.displayVersion : pkg.version),
        BCS_HOME_URL: JSON.stringify(pkg.homepage ?? ""),
        BCS_SOURCE_URL: JSON.stringify(pkg.repository ?? ""),
        BCS_DEV_ENV: JSON.stringify(dev),
        BCS_STABLE: JSON.stringify(!dev),
        "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production"),
        __VUE_OPTIONS_API__: "false",
        __VUE_PROD_DEVTOOLS__: "false",
        __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
    },
    logLevel: "info",
};

// The loader userscript next to the bundle: install it from
// http://localhost:3045/bcsLoader.user.js while `npm run serve` runs
mkdirSync("dist", { recursive: true });
copyFileSync("static-dev/bcsLoader.user.js", "dist/bcsLoader.user.js");

if (serve) {
    const ctx = await esbuild.context(options);
    await ctx.watch();
    const { port } = await ctx.serve({
        servedir: "dist",
        port: SERVE_PORT,
        host: "127.0.0.1",
        // Lets the dev loader use crossorigin="anonymous", so BCS errors
        // surface with full stack traces instead of opaque "Script error."
        cors: { origin: "*" },
    });
    console.log(`BCS dev server running: http://localhost:${port}/bcs.js`);
} else {
    await esbuild.build(options);
    console.log(`BCS ${dev ? pkg.displayVersion : pkg.version} built -> dist/bcs.js`);
}
