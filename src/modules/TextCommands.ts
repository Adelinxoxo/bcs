import { placeName } from "@/utils/Places";
import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig } from "@/system/module/ModuleTypes";
import { BCS_APP_NAME, BCS_AUTHOR, BCS_VERSION, BCS_VERSION_ENDPOINT, PET_PART } from "@/system/Constants";
import { LOG_MAX_ENTRIES, formatLogTime } from "@/system/logging/LogTypes";
import { STATE_LABELS, formatStatDuration } from "@/system/statistics/StatTypes";
import { EscapeHtml, ListSyncListeners, NotifyPlayer } from "@/utils/Messaging";
import { peopleInSight } from "@/utils/MemberSelect";
import { parseBCSVersion } from "@/utils/Version";
import { copyText } from "@/utils/ExportImport";
import { REPORT_PAGE, writeReport } from "@/system/Report";
import { lasted } from "@/utils/Duration";
import { clubTime } from "@/modules/Strict";
import type RoomTemplates from "@/modules/RoomTemplates";
import type Rules from "@/modules/Rules";
import type Curses from "@/modules/Curses";
import type Logging from "@/modules/Logging";
import type Statistics from "@/modules/Statistics";
import type Pet from "@/modules/Pet";
import type DataSync from "@/modules/DataSync";
import type Core from "@/modules/Core";
import type Strict from "@/modules/Strict";
import type Eternal from "@/modules/Eternal";
import type { GUI as GUIModule } from "@/modules/GUI";

const COMMAND_TAG = "bcs";

interface BCSCommand {
    name: string;
    /** Without one it is not on the list */
    description?: string;
    handler: (args: string[]) => void;
}

/** Chat command interface: /bcs <subcommand>. All output is local-only. */
export default class TextCommands extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "TextCommands",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "Chat commands under /bcs",
        Active: true,
        HoverText: "",
        PublicData: false,
        Reference: "text-commands",
    };

    private readonly commands: BCSCommand[] = [
        {
            name: "help",
            description: "Show this command list",
            handler: () => this.showHelp(),
        },
        {
            name: "version",
            description: "Show BCS version and run mode",
            handler: () => {
                const mode = this.Core.Mode === "tandem"
                    ? `tandem with BCX v${EscapeHtml(window.bcx?.version ?? "?")}`
                    : "standalone (control mode)";
                this.reply(`${BCS_APP_NAME} v${BCS_VERSION} - running ${mode}.`);
            },
        },
        {
            name: "who",
            description: "List BCS users in the room",
            handler: () => {
                const users = peopleInSight().filter((c) => c.BCSVersion !== null);
                if (users.length === 0) {
                    this.reply("You see nobody with BCS here.");
                    return;
                }
                this.reply(["BCS users here:", ...users.map((c) =>
                    `- ${EscapeHtml(c.toNicknamedString())} (v${EscapeHtml(c.BCSVersion ?? "?")})`,
                )].join("<br>"));
            },
        },
        {
            name: "rules",
            description: "List your rules that are on",
            handler: () => {
                const rules = this.ModuleManager.getModule<Rules>("rules");
                if (!rules) {
                    return;
                }
                const on = rules.Definitions.filter((definition) => rules.peekRuleState(definition.id).active);
                if (on.length === 0) {
                    this.reply("None of your rules are on.");
                    return;
                }
                const lines = on.map((definition) =>
                    `- ${EscapeHtml(definition.name)}${rules.peekRuleState(definition.id).enforce ? "" : " (not enforced)"}`);
                this.reply([`Your rules (${on.length} of ${rules.Definitions.length} on):`, ...lines].join("<br>"));
            },
        },
        {
            name: "curses",
            description: "List your curses",
            handler: () => {
                const curses = this.ModuleManager.getModule<Curses>("curses");
                if (!curses) {
                    return;
                }
                const slots = Object.values(curses.Slots);
                if (slots.length === 0) {
                    this.reply("Nothing is cursed.");
                    return;
                }
                const lines = slots.map((slot) => {
                    const label = placeName(slot.group);
                    const summary = slot.items.length === 0
                        ? "cursed empty"
                        : `${slot.items.length} allowed item${slot.items.length === 1 ? "" : "s"}`;
                    return `- ${EscapeHtml(label)}: ${slot.active ? summary : "inactive"}`;
                });
                this.reply(["Your curses:", ...lines].join("<br>"));
            },
        },
        {
            name: "log",
            description: "Show your newest log entries (log [count])",
            handler: (args) => {
                const logging = this.ModuleManager.getModule<Logging>("logging");
                if (!logging) {
                    return;
                }
                if (!logging.canView()) {
                    this.reply("You are not permitted to view your own log.");
                    return;
                }
                const requested = Number.parseInt(args[0] ?? "5", 10);
                const count = Math.min(Number.isInteger(requested) && requested > 0 ? requested : 5, 20);
                const entries = logging.Entries.slice(-count).reverse();
                if (entries.length === 0) {
                    this.reply("The log is empty.");
                    return;
                }
                this.reply([
                    `Newest ${entries.length} log entr${entries.length === 1 ? "y" : "ies"} (of max ${LOG_MAX_ENTRIES}):`,
                    ...entries.map((e) => `- ${formatLogTime(e.time)} [${EscapeHtml(e.category)}] ${EscapeHtml(e.message)}`),
                ].join("<br>"));
            },
        },
        {
            name: "stats",
            description: "Show a quick statistics summary",
            handler: () => {
                const statistics = this.ModuleManager.getModule<Statistics>("statistics");
                if (!statistics || !statistics.Config.Active) {
                    this.reply("The Statistics module is off.");
                    return;
                }
                if (!statistics.canView()) {
                    this.reply("You are not permitted to view your own statistics.");
                    return;
                }
                const stats = statistics.snapshot();
                const topStates = STATE_LABELS
                    .map((state) => ({ label: state.label, ms: stats.states[state.id] ?? 0 }))
                    .filter((state) => state.ms > 0)
                    .sort((a, b) => b.ms - a.ms)
                    .slice(0, 3);
                const lines = [
                    `Statistics since ${new Date(stats.since).toLocaleDateString()}:`,
                    `- Play time: ${formatStatDuration(stats.play)}`,
                    ...topStates.map((state) => `- ${state.label}: ${formatStatDuration(state.ms)}`),
                    `- Rules violated: ${stats.counters.violations ?? 0} (plus ${stats.counters.blocked ?? 0} blocked attempts)`,
                    "Everything else is in BCS under Statistics.",
                ];
                this.reply(lines.join("<br>"));
            },
        },
        ...(PET_PART ? [{
            name: "pet",
            description: "Show your pet stats (pet refill tops them up)",
            handler: (args: string[]) => {
                const pet = this.ModuleManager.getModule<Pet>("pet");
                if (!pet || !pet.Config.Active) {
                    this.reply("The Pet module is off - switch it on in BCS, under Settings.");
                    return;
                }
                if ((args[0] ?? "").toLowerCase() === "refill") {
                    if (!pet.canEdit()) {
                        this.reply("You are not permitted to change your pet settings.");
                        return;
                    }
                    pet.refill();
                    this.reply("All pet stats are back at 100%.");
                    return;
                }
                const stats = pet.activeStats();
                if (stats.length === 0) {
                    this.reply("All pet needs are set to Off - nothing is draining.");
                    return;
                }
                const levels = pet.currentLevels();
                this.reply([
                    "Your pet stats:",
                    ...stats.map((stat) => `- ${stat.label}: ${Math.round(levels[stat.id])}%`),
                ].join("<br>"));
            },
        }] : []),
        {
            name: "menu",
            description: "Open your own BCS window",
            handler: () => {
                const gui = this.ModuleManager.getModule<GUIModule>("gui");
                if (!gui) {
                    return;
                }
                if (!gui.openModalMenu()) {
                    this.reply("Could not open the BCS window.");
                }
            },
        },
        {
            name: "room",
            description: "Go to a saved room (room [name]). Without a name it lists them",
            handler: (args) => {
                const rooms = this.ModuleManager.getModule<RoomTemplates>("rooms");
                if (rooms?.Config.Active !== true) {
                    this.reply("The Rooms module is switched off.");
                    return;
                }
                const query = args.join(" ").trim();
                if (query === "") {
                    const names = rooms.Templates.map((t) => `- ${EscapeHtml(t.room.Name)}`);
                    this.reply(names.length === 0
                        ? "No room templates saved - save one in BCS, under Rooms."
                        : ["Saved rooms (/bcs room <name> to go):", ...names].join("<br>"));
                    return;
                }
                const { index, matches } = rooms.findTemplate(query);
                if (index >= 0) {
                    void rooms.visit(index);
                } else if (matches.length === 0) {
                    this.reply(`No room template matches "${EscapeHtml(query)}".`);
                } else {
                    this.reply(`Which one? ${matches.map((name) => EscapeHtml(name)).join(", ")}`);
                }
            },
        },
        {
            name: "sync",
            description: "Re-announce BCS and sync data with the room",
            handler: () => {
                this.ModuleManager.getModule<DataSync>("data-sync")?.settingSync(true);
                this.reply("Sync sent to the room.");
            },
        },
        // Pointless while there is no address to ask for updates
        ...(BCS_VERSION_ENDPOINT === "" ? [] : [{
            name: "updates",
            description: "Turn news about new versions on or off (updates on|off)",
            handler: (args: string[]) => {
                const core = this.ModuleManager.getModule<Core>("core");
                if (!core) {
                    return;
                }
                const value = (args[0] ?? "").toLowerCase();
                if (value !== "on" && value !== "off") {
                    this.reply(`Update notices are ${core.getSetting<boolean>("updateNotify") ? "on" : "off"}. Usage: /bcs updates on|off`);
                    return;
                }
                core.setSetting("updateNotify", value === "on");
                this.reply(value === "on"
                    ? "You will hear about new versions."
                    : "You will no longer hear about new versions. Turn it back on with /bcs updates on.");
            },
        }]),
        {
            name: "collar",
            description: "Show whether you wear an eternal collar",
            handler: () => {
                const collar = this.ModuleManager.getModule<Eternal>("eternal")?.Collar;
                this.reply(collar
                    ? `You wear ${EscapeHtml(collar.ownerName)}'s eternal collar for ${lasted(collar.since, clubTime())}, since ${new Date(collar.since).toLocaleDateString()}.${collar.witness ? ` The witness was ${EscapeHtml(collar.witness)}.` : ""}`
                    : "You wear no eternal collar. More in BCS, under Eternal collar.");
            },
        },
        {
            name: "reset",
            handler: () => {
                setTimeout(() => {
                    void this.ModuleManager.getModule<Strict>("strict")?.reset().then((text) => this.reply(text));
                }, 100);
            },
        },
        // Dev-build-only helpers to exercise things that normally need a deploy
        ...(BCS_DEV_ENV ? [{
            name: "test",
            description: "DEV: test helpers (test version [x.y.z|clear])",
            handler: (args: string[]) => this.handleTest(args),
        }, {
            name: "checkupdate",
            description: "DEV: force an immediate update-manifest fetch",
            handler: () => {
                this.ModuleManager.getModule<Core>("core")?.devForceUpdateCheck();
                this.reply("Update check sent - watch for the notice (or nothing if you are current).");
            },
        }] : []),
        {
            name: "report",
            description: "Copy a report for when something in BCS does not work",
            handler: () => void this.copyReport(),
        },
        {
            name: "debug",
            description: "Show BCS diagnostic state",
            handler: () => {
                const modules = this.ModuleManager.Modules
                    .map((m) => `${m.Slug}${m.Config.Active ? "" : " (inactive)"}`)
                    .join(", ");
                const listeners = ListSyncListeners().join(" | ");
                const room = peopleInSight()
                    .filter((c) => !c.isPlayer())
                    .map((c) => {
                        const data = c.BCSData ? Object.keys(c.BCSData).join("/") : "none";
                        return `- ${EscapeHtml(c.toNicknamedString())}: ${c.BCSVersion ? `v${EscapeHtml(c.BCSVersion)}` : "no BCS"}, mirror: ${EscapeHtml(data)}`;
                    });
                this.reply([
                    `BCS v${BCS_VERSION} (${this.Core.Mode} mode)`,
                    `Modules: ${EscapeHtml(modules)}`,
                    `Listeners: ${EscapeHtml(listeners)}`,
                    "Room:",
                    ...(room.length > 0 ? room : ["- nobody else here"]),
                ].join("<br>"));
            },
        },
    ];

    override Load(): void {
        CommandCombine({
            Tag: COMMAND_TAG,
            Description: ": BCS commands (/bcs help)",
            Action: (_argumentsString, _message, args) => {
                this.dispatch(args);
            },
        });
    }

    override Unload(): void {
        const index = Commands.findIndex((c) => c.Tag === COMMAND_TAG);
        if (index !== -1) {
            Commands.splice(index, 1);
        }
        super.Unload();
    }

    /** Commands that stay usable under the hardcore self-block: reading what
     * BCS is and what the player wears - never configuration. */
    private static readonly HARDCORE_ALLOWED = ["help", "version", "collar", "report"];

    private dispatch(args: string[]): void {
        const sub = (args[0] ?? "help").toLocaleLowerCase();
        const command = this.commands.find((c) => c.name === sub);
        if (!command) {
            this.reply(`Unknown command "${EscapeHtml(sub)}" - try /bcs help.`);
            return;
        }
        if (!TextCommands.HARDCORE_ALLOWED.includes(sub)
            && this.ModuleManager.getModule<Core>("core")?.hardcoreSelfBlocked() === true) {
            this.reply(this.ModuleManager.getModule<Core>("core")!.hardcoreExplanation());
            return;
        }
        command.handler(args.slice(1));
    }

    /** DEV: /bcs test version [x.y.z|clear] - fake the latest release to test update UI. */
    private handleTest(args: string[]): void {
        const what = (args[0] ?? "").toLocaleLowerCase();
        if (what !== "version") {
            this.reply("Test helpers: /bcs test version [x.y.z|clear]");
            return;
        }
        const core = this.ModuleManager.getModule<Core>("core");
        if (!core) {
            return;
        }
        const value = (args[1] ?? "").toLocaleLowerCase();
        if (value === "clear") {
            core.devSetLatestVersion(null);
            this.reply("Latest-version override cleared - re-fetching the real manifest.");
            return;
        }
        let fake = value;
        if (fake === "") {
            // Default: one patch above the running build, so it always triggers
            const current = parseBCSVersion(BCS_VERSION);
            if (!current) {
                return;
            }
            fake = `${current.major}.${current.minor}.${current.patch + 1}`;
        } else if (parseBCSVersion(fake) === null) {
            this.reply(`"${EscapeHtml(fake)}" is not a valid version - use x.y.z or clear.`);
            return;
        }
        core.devSetLatestVersion(fake);
        this.reply(`Pretending v${EscapeHtml(fake)} is the latest release - check the beep and the main menu. `
            + "Undo with /bcs test version clear.");
    }

    /** Also for when the window itself is what does not work. */
    private async copyReport(): Promise<void> {
        const report = writeReport(this.Core, "");
        const where = `Paste it to adelinxoxo on Discord${REPORT_PAGE === "" ? "" : ` or put it on ${EscapeHtml(REPORT_PAGE)}`}, `
            + "and write what you did and what happened. There are no names in it.";
        this.reply(await copyText(report)
            ? `The report is copied. ${where}`
            : `Your browser does not let BCS copy, so here it is. ${where}<br><br>${EscapeHtml(report).replace(/\n/g, "<br>")}`);
    }

    private showHelp(): void {
        this.reply([
            `${BCS_APP_NAME} v${BCS_VERSION} commands:`,
            ...this.commands.filter((c) => c.description).map((c) => `- /bcs ${c.name} - ${c.description}`),
        ].join("<br>"));
    }

    private reply(html: string): void {
        NotifyPlayer(html);
    }
}
