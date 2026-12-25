import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig, PermissionDefinition } from "@/system/module/ModuleTypes";
import { BCS_AUTHOR, BCS_VERSION } from "@/system/Constants";
import { Role } from "@/system/Roles";
import { COMMAND_DEFINITIONS, CommandDefinition } from "@/system/commands/CommandTypes";
import { BindLineTaskStore, GetLineTask, LineTask, NormalizeLineText, SetLineTask } from "@/system/commands/LineTask";
import { RULE_PRESETS, resolvePreset } from "@/system/rules/RulePresets";
import type { ActivePreset } from "@/system/rules/RulePresets";
import { err } from "@/system/Console";
import { meantText } from "@/rules/speechUtils";
import { AnySetting } from "@/system/gui/Settings";
import { BCSMessageContent, BCSNotifyPlayer, FindCharacterInRoom, SafeReasonSuffix, SendAction, SendBCSMessage } from "@/utils/Messaging";
import type { BCSCharacter } from "@/utils/BCSCharacter";
import type Authority from "@/modules/Authority";
import type Logging from "@/modules/Logging";
import type Core from "@/modules/Core";
import type Rules from "@/modules/Rules";

/** How a preset's name is compared: "Owner's property" is also found as "owners property". */
const plain = (text: string): string => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** One-shot orders executed on the target's client after validation. */
export default class Commands extends ModuleInstance {

    protected readonly SystemConfig: ModuleConfig = {
        Name: "Commands",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "One-shot orders for other BCS users",
        Active: true,
        HoverText: "Commands are instant orders: poses, expressions, forced speech, movement, "
            + "lines and arousal. Who may command you is controlled by the commands.use "
            + "permission - those people can also whisper \"!bcs <command>\" to you.",
        PublicData: false,
        Reference: "commands",
        MenuString: "Commands",
    };

    override get Permissions(): PermissionDefinition[] {
        return [{
            id: "commands.use",
            label: "Give me commands",
            defaultRole: Role.Mistress,
            defaultSelf: true,
        }];
    }

    override get Settings(): AnySetting[] {
        return [{
            type: "checkbox",
            name: "whisperCommands",
            label: "Allow whispered commands (!bcs ...)",
            default: true,
        }];
    }

    override get Defaults(): Record<string, unknown> {
        return {
            ...super.Defaults,
            lineTask: null,
        };
    }

    override get HasGUI(): boolean {
        return true;
    }

    override get SupportsRemote(): boolean {
        return true;
    }

    override get CanDisable(): boolean {
        return true;
    }

    get Definitions(): readonly CommandDefinition[] {
        return COMMAND_DEFINITIONS;
    }

    canUseOnSelf(): boolean {
        const authority = this.ModuleManager.getModule<Authority>("authority");
        return authority?.hasPermission(Player.MemberNumber ?? -1, "commands.use") ?? false;
    }

    /** Executes locally (self-use) or sends the command to a remote target. */
    invoke(definition: CommandDefinition, argument: string, target: BCSCharacter | null): void {
        if (!target || target.isPlayer()) {
            if (!this.canUseOnSelf()) {
                BCSNotifyPlayer("You are not permitted to use commands on yourself.");
                return;
            }
            const result = definition.execute(argument, Player.Nickname || Player.Name);
            if (result !== true) {
                BCSNotifyPlayer(`Command failed: ${result}`);
            }
            return;
        }
        SendBCSMessage({
            message: "CommandInvoke",
            command: definition.id,
            argument,
        }, target.MemberNumber);
    }

    override Load(): void {
        // The static command definitions stay stateless - the lines task
        // lives in this module's save data so it survives reloads
        BindLineTaskStore({
            get: () => this.Data.lineTask as LineTask | null,
            set: (task) => { this.Data.lineTask = task; },
        });

        this.addSyncListener("CommandInvoke", (sender, content) => this.onCommandInvoke(sender, content));
        this.addSyncListener("CommandInvokeResult", (sender, content) => {
            if (content.ok === false) {
                BCSNotifyPlayer(`${sender.Name} rejected the command${SafeReasonSuffix(content.reason)}`);
            }
        });

        // Priority 10: above BCX's whisper-command hook (9), which swallows
        // every "!" whisper it does not know and replies "Unknown command"
        this.addHook("ChatRoomMessage", 10, (args, next) => {
            try {
                if (this.onWhisper(args[0] as ServerChatRoomMessage)) {
                    // Consumed: no display, and BCX never sees it
                    return;
                }
            } catch (e) {
                err("Whisper command handling failed:", e);
            }
            return next(args);
        });

        // Priority below the speech rules: transformed messages are counted
        // as sent, blocked ones never reach this hook
        this.addHook("ServerSend", 1, (args, next) => {
            const [message, data] = args as unknown as [string, { Type?: string; Content?: string }];
            if (message === "ChatRoomChat" && data?.Type === "Chat" && typeof data.Content === "string") {
                this.onLineTyped(meantText(data));
            }
            return next(args);
        });
    }

    override Unload(): void {
        BindLineTaskStore(null);
        super.Unload();
    }

    /** Shared validation + execution for menu (CommandInvoke) and whisper commands. */
    private executeValidated(senderNumber: number, senderName: string, definition: CommandDefinition, rawArgument: string): true | string {
        const hardcore = this.ModuleManager.getModule<Core>("core")?.hardcoreSenderBlock(senderNumber);
        if (hardcore) {
            return hardcore;
        }
        const authority = this.ModuleManager.getModule<Authority>("authority");
        if (!authority?.hasPermission(senderNumber, "commands.use", definition.id)) {
            return "no permission for this command";
        }
        const argument = rawArgument.slice(0, definition.argument?.maxChars ?? 0);
        const result = definition.execute(argument, senderName);
        if (result !== true) {
            return result;
        }
        BCSNotifyPlayer(`${senderName} (#${senderNumber}) used the command "${definition.name}" on you.`);
        this.ModuleManager.getModule<Logging>("logging")
            ?.log("other", `${senderName} (#${senderNumber}) used the command "${definition.name}"`);
        return true;
    }

    private onCommandInvoke(sender: Character, content: BCSMessageContent): void {
        const senderNumber = sender.MemberNumber;
        if (typeof senderNumber !== "number") {
            return;
        }
        const reject = (reason: string): void => {
            SendBCSMessage({ message: "CommandInvokeResult", ok: false, reason }, senderNumber);
        };

        const definition = COMMAND_DEFINITIONS.find((d) => d.id === content.command);
        if (!definition) {
            reject("unknown command");
            return;
        }
        const argument = typeof content.argument === "string" ? content.argument : "";
        const result = this.executeValidated(senderNumber, sender.Name, definition, argument);
        if (result !== true) {
            reject(result);
            return;
        }
        SendBCSMessage({ message: "CommandInvokeResult", ok: true }, senderNumber);
    }

    /** The presets that can be ordered by whisper: the built-in ones and what the player saved. */
    private get whisperPresets(): { names: string[]; say: string; preset: ActivePreset }[] {
        const rules = this.ModuleManager.getModule<Rules>("rules");
        const own = this.ModuleManager.getModule<Core>("core")?.OwnRulePresets ?? [];
        return [
            ...RULE_PRESETS.map((p) => ({ names: [plain(p.id), plain(p.name)], say: p.id, preset: { id: p.id } })),
            ...own.flatMap((raw) => {
                const name = resolvePreset(raw, (id) => rules?.getDefinition(id) !== undefined)?.name;
                return name === undefined ? [] : [{ names: [plain(name)], say: name.toLocaleLowerCase(), preset: raw }];
            }),
        ];
    }

    /**
     * Whisper command interface: "!bcs <command> [text]" whispered by someone
     * with permission - works even when the sender does not run BCS. Replies
     * go back as targeted action messages (never garbled, and not blocked by
     * the player's own whisper rules).
     */
    private onWhisper(data: ServerChatRoomMessage): boolean {
        if (data.Type !== "Whisper" || typeof data.Content !== "string" || typeof data.Sender !== "number"
            || data.Sender === Player.MemberNumber || this.getSetting<boolean>("whisperCommands") !== true) {
            return false;
        }
        const senderNumber = data.Sender;
        // A gagged sender can wrap the command in OOC parentheses
        let text = data.Content.trim();
        if (text.startsWith("(")) {
            text = text.replace(/^\(+/, "").replace(/\)+$/, "").trim();
        }
        const match = /^!bcs\b\s*(\S*)\s*([\s\S]*)$/i.exec(text);
        if (!match) {
            return false;
        }
        const commandId = (match[1] ?? "").toLocaleLowerCase();
        const argument = (match[2] ?? "").trim();

        const sender = FindCharacterInRoom(senderNumber, { MemberNumber: true, Nickname: false, Name: false });
        if (!sender) {
            // Still a !bcs whisper - consume it so BCX does not error on it
            return true;
        }
        const reply = (message: string): void => SendAction(`BCS: ${message}`, sender);
        const rules = this.ModuleManager.getModule<Rules>("rules");

        if (commandId === "" || commandId === "help" || commandId === "commands") {
            const authority = this.ModuleManager.getModule<Authority>("authority");
            const usable = this.Definitions.filter((d) => authority?.hasPermission(senderNumber, "commands.use", d.id));
            const parts: string[] = [];
            if (rules?.mayOrderPresets(senderNumber)) {
                parts.push(`Presets you may whisper: ${this.whisperPresets.map((p) => `!bcs ${p.say}`).join(", ")}. End it with !bcs off.`);
            }
            if (usable.length > 0) {
                parts.push(`Commands you may whisper: ${usable.map((d) => `!bcs ${d.id}`).join(", ")}. Add any text after the command.`);
            }
            reply(parts.length === 0 ? "You are not permitted to use any commands here." : parts.join(" "));
            return true;
        }
        // "!bcs preset x" also reaches a saved preset that is named like a command
        const asPreset = commandId === "preset";
        const definition = asPreset ? undefined : this.Definitions.find((d) => d.id.toLocaleLowerCase() === commandId);
        if (!definition && rules) {
            const wanted = plain(asPreset ? argument : `${commandId} ${argument}`);
            const preset = wanted === "off" ? null : this.whisperPresets.find((p) => p.names.includes(wanted))?.preset;
            if (preset !== undefined) {
                rules.orderPreset(sender, senderNumber, preset, reply)
                    .catch((e) => err("Whispered preset failed:", e));
                return true;
            }
        }
        if (!definition) {
            reply(`Unknown command "!bcs ${commandId}" - whisper "!bcs help" for the list.`);
            return true;
        }
        const result = this.executeValidated(senderNumber, sender.Name, definition, argument);
        reply(result === true ? `Command "${definition.name}" executed.` : `Command failed: ${result}`);
        return true;
    }

    /** Tracks "write lines" progress on the player's own sent chat messages. */
    private onLineTyped(content: string): void {
        const task = GetLineTask();
        if (!task || NormalizeLineText(content) !== NormalizeLineText(task.sentence)) {
            return;
        }
        const remaining = task.remaining - 1;
        if (remaining <= 0) {
            SetLineTask(null);
            SendAction(`${Player.Nickname || Player.Name} has finished writing lines.`);
            BCSNotifyPlayer(`Lines complete - "${task.sentence}" written ${task.total} time${task.total === 1 ? "" : "s"}.`);
            this.ModuleManager.getModule<Logging>("logging")
                ?.log("other", `Finished the ${task.total} lines assigned by ${task.assigner}`);
        } else {
            SetLineTask({ ...task, remaining });
            BCSNotifyPlayer(`Line accepted - ${remaining} of ${task.total} to go.`);
        }
    }
}
