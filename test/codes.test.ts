import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeExport, encodeExport } from "@/utils/ExportImport";
import "./world";

test("only codes from BCS itself can be read", () => {
    const code = encodeExport("rules", { a: 1 });
    assert.match(code, /^BCS1:rules:/);
    // The game's compression gives base64; the stand-in does not
    const g = globalThis as unknown as { LZString: { decompressFromBase64: () => string } };
    g.LZString.decompressFromBase64 = () => "{\"a\":1}";
    assert.deepEqual(decodeExport("BCS1:rules:abc=", "rules"), { a: 1 });
    assert.equal(decodeExport("BCS1:curses:abc=", "rules"), null);
    for (const prefix of ["BCP1", "XYZ1"]) {
        assert.equal(decodeExport(`${prefix}:rules:abc=`, "rules"), null, prefix);
    }
});
