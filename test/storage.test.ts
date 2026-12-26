import { test } from "node:test";
import assert from "node:assert/strict";
import "./world";
import StorageManager from "@/system/StorageManager";
import { defaultSaveFile } from "@/system/storage/SaveFile";

test("moving entries around keeps the saved data plain, and a stopped BCS saves nothing more", async () => {
    const storage = new StorageManager();
    const inside = storage as unknown as { setSaveFile(data: object): void; saveFile: { modules: Record<string, { entries: object[] }> } };
    const first = { n: 1 }, second = { n: 2 };
    inside.setSaveFile({ ...defaultSaveFile(), modules: { logging: { entries: [first, second] } } });
    const entries = storage.Data.modules["logging"]!["entries"] as object[];
    entries.push({ n: 3 });
    entries.splice(0, 1);
    assert.equal(inside.saveFile.modules["logging"]!.entries[0], second, "the entry itself, not a wrapper around it");
    assert.deepEqual(entries, [{ n: 2 }, { n: 3 }]);

    let saved = 0;
    storage.onAfterSync = () => saved++;
    storage.close();
    await storage.sync();
    assert.equal(saved, 0);
});
