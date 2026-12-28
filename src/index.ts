import { BCS_APP_NAME, BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { err, log, warn } from "@/system/Console";
import { InfoBeep } from "@/utils/BCUtils";
import SDK from "@/system/SDK";
import ModuleManager from "@/system/ModuleManager";
import StorageManager from "@/system/StorageManager";
import { EventBus } from "@/system/EventBus";
import { parseBCSVersion } from "@/utils/Version";
import { watchForProblems } from "@/system/Problems";

export class BCS {
    private readonly sdk: SDK = new SDK();
    private readonly events: EventBus = new EventBus();
    private readonly storage: StorageManager = new StorageManager();
    private readonly moduleManager: ModuleManager = new ModuleManager(this);
    private readonly stopWatching = watchForProblems();

    get SDK(): SDK {
        return this.sdk;
    }

    get Storage(): StorageManager {
        return this.storage;
    }

    get Events(): EventBus {
        return this.events;
    }

    get ModuleManager(): ModuleManager {
        return this.moduleManager;
    }

    /**
     * `tandem` next to BCX, otherwise `control`. Looked up every time: with
     * bookmarks people may start BCX long after BCS.
     */
    get Mode(): BCMode {
        return window.bcx !== undefined ? "tandem" : "control";
    }

    async start(): Promise<void> {
        log(`${BCS_APP_NAME} v${BCS_VERSION} by ${BCS_AUTHOR}`);
        this.storage.onAfterSync = () => this.events.emit("saveSynced", undefined);
        await this.sdk.awaitLogin();
        if (!await this.storage.init()) {
            warn("Storage failed to initialize - BCS will not load.");
            return;
        }
        await this.moduleManager.load();
        // BC+ enforces the same things: running both would do everything twice
        setTimeout(() => {
            if ("BCPlus" in window) {
                warn("BC+ is running too");
                InfoBeep("BCS and BC+ are both running. Please switch BC+ off.", 15_000);
            }
        }, 10_000);
    }

    /** Takes everything out of the game again. */
    stop(): void {
        this.moduleManager.unload();
        this.sdk.unload();
        this.storage.close();
        this.stopWatching();
        delete window.BCS;
    }

    /** Starts over with what is saved now. A page reload would ask for the password again. */
    restart(): void {
        this.stop();
        launch();
    }
}

function launch(): void {
    const version = parseBCSVersion(BCS_VERSION);
    if (version === null) {
        err(`Invalid build version: ${BCS_VERSION}`);
    } else {
        window.BCS = {
            version,
            loaded: true,
        };
        const app = new BCS();
        app.start().catch((e) => err("Failed to start:", e));
        if (BCS_DEV_ENV) {
            // Test builds only: the next build can replace this one without a new login, and tests reach the modules
            Object.assign(window.BCS, { stop: () => app.stop(), app });
        }
    }
}

if (window.BCS !== undefined) {
    warn("BCS is already loaded, skipping duplicate initialization.");
} else {
    launch();
}
