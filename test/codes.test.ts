import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeExport, encodeExport } from "@/utils/ExportImport";
import "./world";

test("codes people exported from BC+ still work", () => {
    const code = encodeExport("rules", { a: 1 });
    assert.match(code, /^BCS1:rules:/);
    // The game's compression gives base64; the stand-in does not
    const g = globalThis as unknown as { LZString: { decompressFromBase64: () => string } };
    g.LZString.decompressFromBase64 = () => "{\"a\":1}";
    for (const prefix of ["BCS1", "BCP1"]) {
        assert.deepEqual(decodeExport(`${prefix}:rules:abc=`, "rules"), { a: 1 });
    }
    assert.equal(decodeExport("BCP1:curses:abc=", "rules"), null);
    assert.equal(decodeExport("XYZ1:rules:abc=", "rules"), null);
});
