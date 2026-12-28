import { BCS_REPO, BCS_VERSION } from "@/system/Constants";
import { knownProblems } from "@/system/Problems";
import { OWN_PRESET } from "@/system/rules/RulePresets";
import { setupById } from "@/system/setup/Setups";
import type { BCS } from "@/index";
import type Core from "@/modules/Core";
import type Curses from "@/modules/Curses";
import type Rules from "@/modules/Rules";

/** Where a report can be put in. The page asks for what a report does not know. */
export const REPORT_PAGE = BCS_REPO === "" ? "" : `${BCS_REPO}/issues/new?template=bug_report.md`;

/** "Chrome 159 on Windows": enough to try it out, and not the long line that tells one browser from the next. */
export function browserName(agent: string): string {
    const browser = ([["Edg", "Edge"], ["OPR", "Opera"], ["Firefox", "Firefox"], ["Chrome", "Chrome"], ["Version", "Safari"]] as const)
        .map(([key, name]) => ({ name, version: new RegExp(`${key}/(\\d+)`).exec(agent)?.[1] })).find(({ version }) => version);
    const system = ([["Android", "Android"], ["iPhone|iPad", "iOS"], ["Windows", "Windows"], ["Mac OS", "macOS"], ["Linux", "Linux"]] as const)
        .find(([key]) => new RegExp(key).test(agent))?.[1];
    return `${browser ? `${browser.name} ${browser.version}` : "Another browser"} on ${system ?? "another system"}`;
}

/** Everybody the player could mean, so that nobody ends up on a public page. */
function peopleAround(): { names: string[]; numbers: number[] } {
    const names = new Set<string>(), numbers = new Set<number>();
    const add = (name?: string | null, number?: number | null): void => {
        if (typeof name === "string" && name.trim().length > 1) {
            names.add(name.trim());
        }
        if (typeof number === "number") {
            numbers.add(number);
        }
    };
    for (const c of [Player as Character, ...ChatRoomCharacter ?? []]) {
        add(c.Name, c.MemberNumber);
        add(c.Nickname);
        add(c.Ownership?.Name, c.Ownership?.MemberNumber);
        (Array.isArray(c.Lovership) ? c.Lovership : []).forEach((lover) => add(lover.Name, lover.MemberNumber));
    }
    add(Player.AccountName);
    Player.FriendNames?.forEach((name, number) => add(name, number));
    Player.SubmissivesList?.forEach((number) => add(null, number));
    (Player.FriendList ?? []).forEach((number) => add(null, number));
    return { names: [...names].sort((a, b) => b.length - a.length), numbers: [...numbers] };
}

/** Takes the names and numbers of the player and of everybody they know out of a text. */
export function withoutPeople(text: string): string {
    const { names, numbers } = peopleAround();
    const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    let clean = text;
    if (escaped.length > 0) {
        clean = clean.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${escaped.join("|")})(?![\\p{L}\\p{N}])`, "giu"), "[name]");
    }
    if (numbers.length > 0) {
        // Not the numbers at the end of a line of code: they say where it broke
        clean = clean.replace(new RegExp(`(?<![\\d:])(?:${numbers.join("|")})(?!\\d)`, "g"), "[number]");
    }
    return clean;
}

const time = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Everything somebody needs to look into it, and nothing about who the player is or plays with. */
export function writeReport(core: BCS, story: string): string {
    const rules = core.ModuleManager.getModule<Rules>("rules");
    const coreModule = core.ModuleManager.getModule<Core>("core");
    const curses = core.ModuleManager.getModule<Curses>("curses");
    const preset = rules?.ActivePreset ?? null;
    const on = rules?.Definitions.filter((d) => rules.peekRuleState(d.id).active).length ?? 0;
    const cursed = Object.values(curses?.Slots ?? {}).filter((slot) => slot?.active).length;
    const setup = coreModule?.getPreset();
    const problems = knownProblems();
    return [
        "**What happened**",
        withoutPeople(story.trim()) || "(please write here what you did, and what happened)",
        "",
        "**Setup**",
        `- BCS ${BCS_VERSION}, game ${typeof GameVersion === "string" ? GameVersion : "unknown"}`,
        `- ${browserName(navigator.userAgent)}, window ${window.innerWidth} x ${window.innerHeight}`,
        `- Other add-ons: ${core.SDK.otherMods().join(", ") || "none"}`,
        `- ${setup === undefined ? "No setup" : `Setup ${setupById(setup)?.name ?? setup}`}, `
            + `${preset === null ? "no preset" : preset.id === OWN_PRESET ? "a preset of their own" : `preset ${preset.name}`}, `
            + `${on} rule${on === 1 ? "" : "s"} and ${cursed} curse${cursed === 1 ? "" : "s"} on`,
        `- On the screen: ${CurrentScreen}`,
        "",
        "**What BCS noticed itself**",
        ...(problems.length === 0 ? ["Nothing went wrong that it knows of."] : problems.flatMap(({ at, what, times }) => [
            `${time(at)}${times > 1 ? `, ${times} times` : ""}:`,
            "```",
            withoutPeople(what).replace(/```/g, "'''"),
            "```",
        ])),
    ].join("\n");
}
