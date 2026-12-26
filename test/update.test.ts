import assert from "node:assert/strict";
import { test } from "node:test";
import { core, g } from "./world";

const check = () => (core as unknown as { fetchLatestVersion(): Promise<void> }).fetchLatestVersion();
const notices = () => (core as unknown as { pendingChatNotices: string[][] }).pendingChatNotices.flat().join();

test("a newer version is told once, and the question says nothing about the player", async () => {
    const asked: string[] = [];
    g.InfoBeep = () => {};
    g.ServerPlayerIsInChatRoom = () => false;
    const beeps: string[] = [];
    g.ServerShowBeep = (text: string) => { beeps.push(text); };
    const news = ["Something <b>new</b>", 5, ...Array(9).fill("more")];
    g.fetch = async (url: string) => { asked.push(url); return { ok: true, json: async () => ({ version: "0.2.0", news }) }; };
    await check();
    await check();
    assert.equal(beeps.filter((text) => text.includes("0.2.0")).length, 1);
    assert.match(notices(), /Something &lt;b&gt;new/);
    assert.equal(notices().match(/more/g)?.length, 4);
    assert.equal(notices().match(/0\.2\.0/g)?.length, 1);
    assert.deepEqual([...new Set(asked)], ["https://bcs.test/version.json"]);
});

test("switched off, BCS never asks; and the same version is no news", async () => {
    let asked = 0;
    g.InfoBeep = () => {};
    g.ServerPlayerIsInChatRoom = () => false;
    g.fetch = async () => { asked++; return { ok: true, json: async () => ({ version: "0.1.0" }) }; };
    await check();
    assert.equal(notices(), "");
    core.setSetting("updateNotify", false);
    asked = 0;
    await check();
    assert.equal(asked, 0);
});
