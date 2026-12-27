import type { RuleStateData } from "@/system/rules/RuleTypes";
import { AUTH_STRING_SIZE, SAVE_FILE_VERSION, SaveFile, StorageType, defaultSaveFile } from "@/system/storage/SaveFile";
import { BCPLUS_STORAGE, BCS_STORAGE, BCS_VERSION, SAVE_SEAL } from "@/system/Constants";
import { debug, err, info, log } from "@/system/Console";
import { modalConfirm, modalInfo, modalPrompt } from "@/gui/Modal";
import { hmacSHA256 } from "@/utils/Crypto";

/** A save is sealed when written; one that no longer matches its seal was changed outside BCS. */
export type SealCheck = "whole" | "edited";

/** The parts of a save that count before any module runs. */
interface SaveFacts {
    held: boolean;
    born: unknown;
    count: number;
}

function factsOf(save: SaveFile): SaveFacts {
    const strict = (save.modules as SaveFile["modules"] | undefined)?.["strict"];
    return { held: strict?.["held"] === true, born: strict?.["born"], count: save.count ?? 0 };
}

const SYNC_DEBOUNCE_MS = 250;

/**
 * Owns the BCS save file. Loaded once after login (before any module),
 * then kept in sync automatically: all reads/writes go through a deep Proxy
 * and any mutation schedules a debounced save.
 *
 * Save format (compatible with the original design):
 * `<format-version>:<lzstring-base64 json>:<hmac16 | "-">`
 * The HMAC is a seal, not a secret: it shows when someone changed the text by hand.
 */
export default class StorageManager {

    private saveFile: SaveFile | null = null;
    private proxiedSaveFile: SaveFile | null = null;
    private readonly proxyCache = new WeakMap<object, object>();
    /** What a proxy stands for, so that moving entries around never wraps them twice. */
    private readonly behindProxy = new WeakMap<object, object>();
    private storageLocation: StorageType = StorageType.ExtensionSettings;
    private isApplying = false;
    private syncTimer: ReturnType<typeof setTimeout> | null = null;
    /** After a wipe or a stop, nothing may write again until BCS restarts - a pending debounced sync would resurrect the data. */
    private wiped = false;

    /** What someone did to the save of a player under control since the last start, or null. */
    Trouble: "edited" | "missing" | null = null;

    /** Invoked after every successful persist (used to broadcast public data changes). */
    onAfterSync: (() => void) | null = null;

    /** The live save file. All mutations are persisted automatically. */
    get Data(): SaveFile {
        if (!this.proxiedSaveFile) {
            throw new Error("Save file not loaded");
        }
        return this.proxiedSaveFile;
    }

    get Location(): StorageType {
        return this.storageLocation;
    }

    /**
     * Returns a module's data slice, creating it from `defaults` when absent.
     * Saved values win over defaults; new default keys are added.
     */
    /** Slugs whose defaults were already merged into this save file - the merge is a one-time migration, not a per-access cost. */
    private readonly mergedDefaults = new Set<string>();

    getModuleData(slug: string, defaults: Record<string, unknown> = {}): Record<string, unknown> {
        const modules = this.Data.modules;
        if (modules[slug] === undefined) {
            modules[slug] = { ...defaults };
        } else if (!this.mergedDefaults.has(slug)) {
            for (const [key, value] of Object.entries(defaults)) {
                if (!(key in modules[slug])) {
                    modules[slug][key] = value;
                }
            }
        }
        this.mergedDefaults.add(slug);
        return modules[slug];
    }

    /**
     * Locates and loads the save data.
     * @returns false when loading failed and the user declined a reset (boot should abort)
     */
    async init(): Promise<boolean> {
        debug("Loading storage...");

        let saved: string | null = localStorage.getItem(this.getLocalStorageName(false));
        if (typeof saved === "string") {
            info("Storage location: LocalStorage");
            this.storageLocation = StorageType.LocalStorage;
        } else {
            if (typeof Player.ExtensionSettings !== "object" || Player.ExtensionSettings === null) {
                err("Player.ExtensionSettings could not be found, please report this to the developer.");
                await modalInfo("Failed to load data, please see the console for more details.");
                return false;
            }
            const fromServer: unknown = Player.ExtensionSettings[BCS_STORAGE];
            saved = typeof fromServer === "string" ? fromServer : null;
            this.storageLocation = StorageType.ExtensionSettings;
        }

        const backupText = localStorage.getItem(this.getLocalStorageName(true));
        const backup = typeof backupText === "string" ? await this.examine(backupText) : null;

        if (saved === null) {
            // Someone under control does not get to choose: "no" would be a way out
            if (backup && (backup.held || await modalConfirm("A backup of your data was found, would you like to use it?"))) {
                this.Trouble = backup.held ? "missing" : null;
                // Recovery, not a mode choice: stay in ExtensionSettings mode
                // so the next sync repopulates the server copy and the save
                // keeps roaming across devices
                this.load(backupText!);
                void this.safeSync();
                return true;
            }
            log("First time init");
            await this.firstBoot();
            return true;
        }

        const found = await this.examine(saved);
        const sameSave = backup !== null && backup.check === "whole"
            && (found === null || (backup.born !== undefined && backup.born === found.born));
        try {
            if (found?.check === "edited" && (found.held || (sameSave && backup.held))) {
                this.Trouble = "edited";
            }
            // The copy on this computer is better when the save was changed by
            // hand, cannot be read, or lost its last changes with the connection
            if (sameSave && (found === null || found.count < backup.count || (this.Trouble !== null && backup.held))
                && (found !== null || backup.held || await modalConfirm(
                    "Your BCS save could not be loaded, but an intact backup from this device exists.\n"
                    + "Restore the backup?",
                ))) {
                this.load(backupText!);
                void this.safeSync();
            } else {
                this.load(saved);
            }
            return true;
        } catch (e) {
            err("Failed to load save data:", e);
            if (await modalConfirm(`Failed to load save data...\n${String(e)}\nContinue with a full reset?`, true)) {
                this.clear();
                await this.firstBoot();
                return true;
            }
            return false;
        }
    }

    /** The save of BC+ on this account, or null. Read only - BC+'s own data is never changed. */
    findBCPlusSave(): string | null {
        const local = localStorage.getItem(`${BCPLUS_STORAGE}_${Player.MemberNumber}`);
        const saved: unknown = local ?? (Player.ExtensionSettings as Record<string, unknown> | null)?.[BCPLUS_STORAGE];
        return typeof saved === "string" && saved.split(":").length === 3 ? saved : null;
    }

    /** Replaces the save with a copy of the player's BC+ setup; the caller restarts BCS afterwards. */
    async importBCPlusSave(): Promise<boolean> {
        const saved = this.findBCPlusSave();
        const before = this.saveFile;
        if (saved === null || before === null) {
            return false;
        }
        try {
            this.load(saved);
            const core = (this.Data.modules["core"] ??= {});
            const setup = core["preset"];
            core["setup"] = typeof setup === "string" ? setup : "Switch";
            core["firstRun"] = false;
            // A collar welded in BC+ goes on as an eternal collar
            const { welding, ...others } = this.Data.modules;
            if (welding) {
                this.Data.modules = welding["welded"] === true && typeof welding["weldOwner"] === "number"
                    ? { ...others, eternal: { collar: {
                        owner: welding["weldOwner"], ownerName: welding["weldOwnerName"], since: welding["weldedAt"] ?? Date.now(),
                        witness: typeof welding["weldWitnessName"] === "string" ? welding["weldWitnessName"] : null,
                    } } }
                    : others;
            }
            // BC+ ignored the timer of a rule that follows the global conditions; ours counts
            const rules = this.Data.modules["rules"]?.["rules"] as Record<string, RuleStateData> | undefined;
            for (const rule of Object.values(rules ?? {})) {
                if (rule.useGlobal === true) {
                    delete rule.conditions?.timerEnd;
                }
            }
            this.Data.version = BCS_VERSION;
            await this.sync();
            this.wiped = true; // nothing of the old session may overwrite it before the restart
            return true;
        } catch (e) {
            err("Could not read the BC+ save:", e);
            this.setSaveFile(before);
            return false;
        }
    }

    /** Looks at a save without loading it; null when it cannot be read. */
    private async examine(save: string): Promise<(SaveFacts & { check: SealCheck }) | null> {
        try {
            const [version, data, seal, ...more] = save.split(":");
            if (version !== SAVE_FILE_VERSION.toString() || data === undefined || more.length > 0) {
                return null;
            }
            const facts = factsOf(this.deserialize(data));
            // Saves from before the seal have neither seal nor count
            const unsealed = seal === "-" && facts.count === 0;
            const whole = unsealed || seal === await hmacSHA256(data, SAVE_SEAL, AUTH_STRING_SIZE);
            return { ...facts, check: whole ? "whole" : "edited" };
        } catch {
            return null;
        }
    }

    /** Persists the current save file to the active storage location (plus backup). */
    async sync(): Promise<void> {
        if (this.wiped) {
            return;
        }
        if (!this.saveFile) {
            throw new Error("Save file not loaded");
        }
        const count = this.saveFile.count = (this.saveFile.count ?? 0) + 1;
        const json = JSON.stringify(this.saveFile);
        const data = LZString.compressToBase64(json);
        if (!data) {
            throw new Error("Failed to serialize save file");
        }

        // Round-trip sanity check before overwriting good data: comparing
        // the decompressed string against the source JSON gives the same
        // guarantee as reparsing, without a parse and two more stringifies
        if (LZString.decompressFromBase64(data) !== json) {
            err("Save file round-trip mismatch, refusing to save");
            throw new Error("Save file round-trip mismatch");
        }
        if (data.includes(":")) {
            throw new Error("Serialized data contains forbidden characters");
        }

        const auth = await hmacSHA256(data, SAVE_SEAL, AUTH_STRING_SIZE);
        // Wiped, or saved anew, in the meantime: this one must not come after that
        if (this.wiped || this.saveFile.count !== count) {
            return;
        }
        const finalSave = `${SAVE_FILE_VERSION}:${data}:${auth}`;

        if (this.storageLocation === StorageType.LocalStorage) {
            localStorage.setItem(this.getLocalStorageName(false), finalSave);
            debug("Saved to local storage");
        } else {
            Player.ExtensionSettings[BCS_STORAGE] = finalSave;
            ServerPlayerExtensionSettingsSync(BCS_STORAGE, true);
            debug("Saved to extension settings");
        }
        localStorage.setItem(this.getLocalStorageName(true), finalSave);
        this.onAfterSync?.();
    }

    switchStorage(storage: StorageType): void {
        if (storage === this.storageLocation) {
            return;
        }
        info(`Switching storage location to ${StorageType[storage]}`);
        this.clear();
        this.storageLocation = storage;
        void this.safeSync();
    }

    /** Asks for the member number before a wipe; whether it was right. */
    async confirmWipe(): Promise<boolean> {
        return await modalPrompt(
            "Are you sure you want to wipe all BCS data?\nThis cannot be undone!\nEnter your member number to confirm:",
        ) === Player.MemberNumber?.toString();
    }

    /** Wipes all BCS data everywhere. BCS has to restart afterwards. */
    wipe(): void {
        this.clear();
        this.wiped = true;
    }

    /** Nothing is written any more: whatever runs next has its own copy of the save. */
    close(): void {
        this.wiped = true;
    }

    getLocalStorageName(backup: boolean): string {
        return backup
            ? `${BCS_STORAGE}_${Player.MemberNumber}_Backup`
            : `${BCS_STORAGE}_${Player.MemberNumber}`;
    }

    private load(save: string): void {
        const parts = save.split(":");
        const parsed = this.deserialize(parts[1]!);
        if (typeof parsed !== "object" || parsed === null || typeof parsed.version !== "string") {
            throw new Error("Invalid save file contents");
        }
        // ??= keeps truthy non-objects; a malformed modules shape would only
        // blow up later, deep inside module loading, past the recovery dialog
        if (typeof parsed.modules !== "object" || parsed.modules === null || Array.isArray(parsed.modules)) {
            parsed.modules = {};
        }
        for (const [slug, value] of Object.entries(parsed.modules)) {
            if (typeof value !== "object" || value === null || Array.isArray(value)) {
                delete parsed.modules[slug];
            }
        }

        this.isApplying = true;
        try {
            this.setSaveFile(parsed);
        } finally {
            this.isApplying = false;
        }
        debug(`Save file loaded (written by v${parsed.version})`);
    }

    private async firstBoot(): Promise<void> {
        this.storageLocation = StorageType.ExtensionSettings;
        this.setSaveFile(defaultSaveFile());
        await this.sync();
    }

    private clear(): void {
        localStorage.removeItem(this.getLocalStorageName(false));
        localStorage.removeItem(this.getLocalStorageName(true));
        // BC's sync only accepts a string or null here - null is the deletion
        // sentinel; a deleted (undefined) key makes ServerPlayerExtensionSettingsSync throw
        if (Player.ExtensionSettings[BCS_STORAGE] != null) {
            Player.ExtensionSettings[BCS_STORAGE] = null;
            ServerPlayerExtensionSettingsSync(BCS_STORAGE, true);
        }
    }

    private deserialize(data: string): SaveFile {
        const json = LZString.decompressFromBase64(data);
        if (!json) {
            throw new Error("Corrupt save data");
        }
        return JSON.parse(json) as SaveFile;
    }

    private scheduleSync(): void {
        if (this.syncTimer !== null) {
            clearTimeout(this.syncTimer);
        }
        this.syncTimer = setTimeout(() => {
            this.syncTimer = null;
            void this.safeSync();
        }, SYNC_DEBOUNCE_MS);
    }

    private async safeSync(): Promise<void> {
        if (this.isApplying || !this.saveFile) {
            return;
        }
        try {
            await this.sync();
        } catch (e) {
            err("Auto-sync failed", e);
        }
    }

    private makeAutoSyncProxy<T extends object>(obj: T): T {
        const cached = this.proxyCache.get(obj);
        if (cached) {
            return cached as T;
        }

        const handler: ProxyHandler<T> = {
            get: (target, prop, receiver) => {
                const value: unknown = Reflect.get(target, prop, receiver);
                return (value && typeof value === "object")
                    ? this.makeAutoSyncProxy(value)
                    : value;
            },
            set: (target, prop, value, receiver) => {
                const plain: unknown = value !== null && typeof value === "object" ? this.behindProxy.get(value) ?? value : value;
                const ok = Reflect.set(target, prop, plain, receiver);
                this.scheduleSync();
                return ok;
            },
            deleteProperty: (target, prop) => {
                const ok = Reflect.deleteProperty(target, prop);
                this.scheduleSync();
                return ok;
            },
            defineProperty: (target, prop, descriptor) => {
                const ok = Reflect.defineProperty(target, prop, descriptor);
                this.scheduleSync();
                return ok;
            },
        };

        const proxied = new Proxy(obj, handler);
        this.proxyCache.set(obj, proxied);
        this.behindProxy.set(proxied, obj);
        return proxied;
    }

    private setSaveFile(data: SaveFile): void {
        // A replaced save file (load, backup restore, reset) re-earns its merges
        this.mergedDefaults.clear();
        this.saveFile = data;
        this.proxiedSaveFile = this.makeAutoSyncProxy(this.saveFile);
    }
}
