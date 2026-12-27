import { test } from "node:test";
import assert from "node:assert/strict";
import { RULE_PRESETS, presetChanges, snapshotPreset } from "@/system/rules/RulePresets";
import { SETUPS, asksFirst, planPermissions, setupById } from "@/system/setup/Setups";
import { RULE_DEFINITIONS } from "@/rules/index";
import { Role } from "@/system/Roles";
import StorageManager from "@/system/StorageManager";
import type Roles from "@/modules/Roles";
import { CO_OWNER, ME, OWNER, STRANGER, SUMMON, TALK, authority, command, core, g, modules, openToAll, rules } from "./world";

const use = (id: string) => assert.equal(core.applySetup(id as never, setupById(id)!.plan), true, id);
const noOwner = () => { (g.Player as { Ownership: unknown }).Ownership = null; };
const state = (id: string) => rules.peekRuleState(id);

test("every setup does what it says, for a stranger, a lover and yourself", () => {
    const expected: Record<string, { stranger: boolean; self: boolean }> = {
        "Dominant": { stranger: false, self: true },
        "Switch": { stranger: false, self: true },
        "Submissive": { stranger: false, self: true },
        "Slave": { stranger: false, self: false },
        "Public slut": { stranger: true, self: true },
        "Complete slave": { stranger: true, self: false },
    };
    assert.deepEqual(SETUPS.map((s) => s.id).sort(), Object.keys(expected).sort());
    for (const [id, want] of Object.entries(expected)) {
        core.Data.firstRun = true;
        authority.setSetting("authority.edit.self", true);
        use(id);
        assert.equal(core.getPreset(), id);
        for (const permission of ["rules.edit"]) {
            assert.equal(authority.hasPermission(STRANGER, permission), want.stranger, `${id} stranger ${permission}`);
            assert.equal(authority.hasPermission(ME, permission), want.self, `${id} self ${permission}`);
        }
        assert.equal(authority.hasPermission(OWNER, "rules.edit"), id !== "Dominant", id);
        // Handing out control itself never opens to strangers
        for (const permission of ["authority.edit", "roles.assign", "roles.revoke", "core.modules"]) {
            assert.equal(authority.hasPermission(STRANGER, permission), false, `${id} ${permission}`);
        }
    }
});

test("a complete slave cannot take anything back, a co-owner can", () => {
    noOwner();
    use("Complete slave");
    assert.equal(core.isLockedOut(), true);
    assert.notEqual(core.setupRefusal("Switch"), null);
    assert.equal(core.applySetup("Switch", setupById("Switch")!.plan), false);
    assert.equal(rules.canEdit(), false);
    assert.equal(rules.importCode(rules.exportCode()), 0);
    assert.equal(command(STRANGER, "setActive", TALK, true).ok, true);
    (modules.roles as Roles).Data.owners = [CO_OWNER];
    assert.equal(authority.hasPermission(CO_OWNER, "authority.edit"), true);
});

test("Dominant is no way out of what others hold, and is free otherwise", () => {
    command(OWNER, "setOwnerLock", TALK, true);
    assert.notEqual(core.setupRefusal("Dominant"), null);
    command(OWNER, "setOwnerLock", TALK, false);
    assert.equal(core.setupRefusal("Dominant"), null);
});

test("only-rules opens the rules and nothing else", () => {
    const result = planPermissions({ who: Role.Public, scope: "rules", self: true, see: Role.BCOwner }, [
        ...authority.PermissionDefs,
        // Belongs to the window module, which the stand-in game lacks
        { id: "gui.view", label: "", defaultRole: Role.Friend, defaultSelf: true },
    ]);
    assert.equal(result["rules.edit"]!.role, Role.Public);
    assert.equal(result["gui.view"]!.role, Role.Public);
    for (const [id, value] of Object.entries(result)) {
        if (!["rules.edit", "gui.view", "bets.join"].includes(id)) {
            assert.ok(value.role <= Role.Owner, id);
        }
    }
});

test("every preset names real rules, real settings and real options", () => {
    for (const preset of RULE_PRESETS) {
        for (const [id, settings] of Object.entries(preset.rules)) {
            const definition = RULE_DEFINITIONS.find((d) => d.id === id);
            assert.ok(definition, `${preset.id}: ${id}`);
            for (const [name, value] of Object.entries(settings)) {
                const setting = definition.settings?.find((s) => s.name === name);
                assert.ok(setting, `${id}.${name}`);
                assert.equal(typeof value, typeof setting.default, `${id}.${name}`);
                if (setting.type === "option") {
                    assert.ok(setting.options.includes(value as string), `${id}.${name}=${String(value)}`);
                }
            }
        }
    }
    assert.equal(new Set(RULE_DEFINITIONS.map((d) => d.id)).size, RULE_DEFINITIONS.length);
});

test("a preset switches on, counts changes, is put back, and swaps cleanly", () => {
    rules.setRuleActive("social.greetRoom", true);
    const doll = RULE_PRESETS.find((p) => p.id === "doll")!;
    const immersive = RULE_PRESETS.find((p) => p.id === "immersive")!;
    assert.equal(rules.applyRulePreset({ id: "doll" }), 0);
    assert.deepEqual(presetChanges(doll, state), []);
    assert.equal(state("control.activities").settings.allowSelf, true);
    rules.setRuleSetting("control.activities", "allowSelf", false);
    rules.setRuleActive(TALK, false);
    assert.equal(presetChanges(doll, state).length, 2);
    rules.applyRulePreset({ id: "doll" });
    assert.deepEqual(presetChanges(doll, state), []);
    rules.applyRulePreset({ id: "immersive" });
    assert.deepEqual(presetChanges(immersive, state), []);
    assert.equal(state(TALK).active, false, "the Doll's rules go");
    assert.equal(state("settings.relogKeepsRestraints").active, true, "shared rules stay");
    rules.applyRulePreset(null);
    assert.equal(rules.ActivePreset, null);
    assert.equal(state("settings.relogKeepsRestraints").active, false);
    assert.equal(state("social.greetRoom").active, true, "rules from elsewhere are left alone");
    rules.applyRulePreset({ id: "immersive" });
    Object.keys(immersive.rules).forEach((id) => rules.setRuleActive(id, false));
    assert.equal(rules.ActivePreset, null, "with every rule off by hand, no preset is left");
});

test("presets from others: allowed people only, and never past the owner's lock", () => {
    assert.equal(command(STRANGER, "applyPreset", "", { id: "doll" }).ok, false);
    openToAll();
    command(OWNER, "setActive", SUMMON, true);
    command(OWNER, "setOwnerLock", SUMMON, true);
    command(OWNER, "setOwnerLock", TALK, true);
    assert.equal(command(STRANGER, "applyPreset", "", { id: "owned" }).ok, true);
    assert.equal(command(STRANGER, "applyPreset", "", { id: "doll" }).ok, true);
    assert.equal(state(TALK).active, false, "a locked rule is not switched on");
    assert.equal(command(STRANGER, "applyPreset", "", null).ok, true);
    assert.equal(state(SUMMON).active, true, "nor off");
    assert.equal(command(OWNER, "applyPreset", "", { id: "doll" }).ok, true);
    assert.equal(state(TALK).active, true, "the owner may");
    assert.equal(command(STRANGER, "applyPreset", "", { id: "nonsense" }).ok, false);
});

test("own presets: saved without people's names, and rubbish from others is ignored", () => {
    rules.setRuleActive(SUMMON, true);
    rules.setRuleSetting(SUMMON, "allowedMembers", [STRANGER]);
    rules.setRuleSetting(SUMMON, "delay", "30");
    const mine = snapshotPreset("  <b>Mine</b> ", RULE_DEFINITIONS, state);
    core.saveOwnRulePreset(mine);
    core.saveOwnRulePreset(mine);
    assert.equal(core.OwnRulePresets.length, 1);
    assert.equal(mine.rules[SUMMON]!.delay, "30");
    assert.equal("allowedMembers" in mine.rules[SUMMON]!, false);
    openToAll();
    const evil = { id: "own", name: "x", rules: { "no.such.rule": {}, [TALK]: { nope: 1 }, "body.controlOrgasms": { mode: "Explode" } } };
    assert.equal(command(STRANGER, "applyPreset", "", evil).ok, true);
    assert.equal(state(TALK).active, true);
    assert.notEqual(state("body.controlOrgasms").settings.mode, "Explode");
});

test("BC+'s own save is copied over and never changed", async () => {
    const save = { version: "0.14.0", modules: { core: { preset: "Slave", presetLocked: true }, rules: { rules: { [TALK]: { active: true } } },
        welding: { welded: true, weldOwner: OWNER, weldOwnerName: "Owner", weldWitness: STRANGER, weldWitnessName: "Friend", weldedAt: 5 } } };
    const text = `1:${JSON.stringify(save).replace(/:/g, "~")}:-`;
    g.LZString = {
        compressToBase64: (s: string) => s.replace(/:/g, "~"),
        decompressFromBase64: (s: string) => s.replace(/~/g, ":"),
    };
    (g.Player as { ExtensionSettings: Record<string, unknown> }).ExtensionSettings = { BCP: text };
    g.ServerPlayerExtensionSettingsSync = () => {};
    const storage = new StorageManager();
    assert.equal(await storage.init(), true);
    assert.equal(await storage.importBCPlusSave(), true);
    assert.deepEqual(storage.getModuleData("eternal", {})["collar"], { owner: OWNER, ownerName: "Owner", since: 5, witness: "Friend" });
    assert.equal(storage.Data.modules.core!.setup, "Slave");
    assert.equal(storage.Data.modules.core!.firstRun, false);
    assert.equal((storage.Data.modules.rules as { rules: Record<string, { active: boolean }> }).rules[TALK]!.active, true);
    const all = (g.Player as { ExtensionSettings: Record<string, unknown> }).ExtensionSettings;
    assert.equal(all.BCP, text);
    assert.equal(typeof all.BCS, "string");
});

test("only a complete slave starts without being asked about presets", () => {
    assert.deepEqual(SETUPS.filter((s) => !asksFirst(s.plan)).map((s) => s.id), ["Complete slave"]);
});

test("the harshest presets leave out nothing the milder ones have, and every edge keeps its meter", () => {
    const of = (id: string) => RULE_PRESETS.find((p) => p.id === id)!.rules;
    // What only makes sense while the rest is still allowed
    const covered = ["speech.gaggedOOC", "items.wardrobeRestrained", "control.leash"];
    for (const mild of ["doll", "immersive", "owned"]) {
        assert.deepEqual(Object.keys(of(mild)).filter((id) => !(id in of("complete")) && !covered.includes(id)), [], mild);
    }
    for (const preset of RULE_PRESETS) {
        assert.equal("body.controlOrgasms" in preset.rules, "settings.arousalMeter" in preset.rules, preset.id);
    }
});

test("\"Keep as it is\" holds what the player had, and gives nothing they never chose", () => {
    let tick = () => {};
    const kept: Record<string, unknown> = {};
    let changes = 0;
    g.ServerIsConnected = true;
    g.ServerAccountUpdate = { QueueData: () => { changes++; } };
    const player = (g as unknown as { Player: { AllowedInteractions?: number } }).Player;
    player.AllowedInteractions = 2;
    RULE_DEFINITIONS.find((d) => d.id === "settings.itemPermission")!.load({
        cleanup: () => {}, interval: (f: () => void) => { tick = f; }, isEnforced: () => true, trigger: () => {}, notify: () => {},
        setting: (name: string) => (name === "value" ? "Keep as it is" : true),
        getInternal: (name: string) => kept[name], setInternal: (name: string, value: unknown) => { kept[name] = value; },
    } as never);
    tick();
    assert.equal(changes, 0, "nothing changes at first");
    player.AllowedInteractions = 5;
    tick();
    assert.equal(player.AllowedInteractions, 2);
});
