import { Role, RoleNames } from "@/system/Roles";
import { BCSVersionCompare, parseBCSVersion } from "@/utils/Version";
import type { PermissionDefinition } from "@/system/module/ModuleTypes";
import type { BCSCharacter } from "@/utils/BCSCharacter";

/**
 * Setups: who controls the player's BCS. A setup only fills in permissions,
 * so everything stays adjustable under
 * Authority - by whoever still holds that permission. Pure data and logic.
 *
 * Whatever a setup says, the BC Owner always passes, except in the Dominant
 * one until the player gives them control: that is decided in Authority, not here.
 */

export interface SetupPlan {
    /** Lowest role that may control the player; BCOwner = nobody but the owner */
    who: Role;
    /** What those people may do */
    scope: "rules" | "everything";
    /** Whether the player can still change things themselves */
    self: boolean;
    /** Lowest role that may look at the player's BCS */
    see: Role;
}

export type SetupId = "Dominant" | "Switch" | "Submissive" | "Slave" | "Public slut" | "Complete slave" | "Custom";

export interface Setup {
    id: SetupId;
    name: string;
    blurb: string;
    plan: SetupPlan;
}

/** From most to least control over oneself. */
export const SETUPS: readonly Setup[] = [
    {
        id: "Dominant",
        name: "Dominant",
        blurb: "You control others, and nobody controls you, not even your owner. You can still put rules and curses on yourself, and allow others whatever you like.",
        plan: { who: Role.BCOwner, scope: "everything", self: true, see: Role.BCOwner },
    },
    {
        id: "Switch",
        name: "Switch",
        blurb: "Your lovers and mistresses can control you, and you can always change it back yourself.",
        plan: { who: Role.Mistress, scope: "everything", self: true, see: Role.Friend },
    },
    {
        id: "Submissive",
        name: "Submissive",
        blurb: "Your whitelist can control you too, and everyone may see your rules. You can still change things yourself.",
        plan: { who: Role.Whitelist, scope: "everything", self: true, see: Role.Public },
    },
    {
        id: "Slave",
        name: "Slave",
        blurb: "Your lovers and mistresses are in control. You have no say in your own BCS.",
        plan: { who: Role.Mistress, scope: "everything", self: false, see: Role.Public },
    },
    {
        id: "Public slut",
        name: "Public slut",
        blurb: "Anyone in the club may use you: rules, curses and commands. You can still change things yourself.",
        plan: { who: Role.Public, scope: "everything", self: true, see: Role.Public },
    },
    {
        id: "Complete slave",
        name: "Complete slave",
        blurb: "Anyone in the club may use you, and you are locked out completely. You have nothing to say.",
        plan: { who: Role.Public, scope: "everything", self: false, see: Role.Public },
    },
];

export function setupById(id: string): Setup | undefined {
    return SETUPS.find((setup) => setup.id === id);
}

/** Day-to-day control: what "everything" hands out on top of the rules. */
const CONTROL = ["curses.edit", "commands.use", "log.view", "log.praise",
    "log.note", "stats.view", "relationships.view", "pet.train"];

/** Only looking, never changing: stays with the player in every setup. */
const LOOKING = ["gui.view", "log.view", "stats.view", "relationships.view"];

/**
 * The permissions a plan gives. Anything not named above decides who holds
 * the control itself (permissions, roles, modules, clearing the log). That
 * never opens further than Co-Owner: otherwise the first passer-by could
 * lock out everyone else.
 */
export function planPermissions(
    plan: SetupPlan,
    defs: readonly PermissionDefinition[],
): Record<string, { role: Role; self: boolean }> {
    const result: Record<string, { role: Role; self: boolean }> = {};
    for (const def of defs) {
        let role = Math.min(plan.who, Role.Owner);
        if (def.id === "rules.edit" || (plan.scope === "everything" && CONTROL.includes(def.id))) {
            role = plan.who;
        } else if (def.id === "gui.view") {
            // Whoever may change something must be able to see it
            role = Math.max(plan.who, plan.see);
        } else if (def.id === "bets.join") {
            // Asking for a bet controls nothing: the player has to say yes to every one
            role = Role.Public;
        }
        result[def.id] = { role, self: plan.self ? def.defaultSelf : LOOKING.includes(def.id) };
    }
    return result;
}

const WHO: Record<Role, string> = {
    [Role.BCOwner]: "Nobody except your owner in the game, if you have one,",
    [Role.Owner]: "Your owner and co-owners",
    [Role.Lover]: "Your owners and lovers",
    [Role.Mistress]: "Your owners, lovers and mistresses",
    [Role.Whitelist]: "Your owners, lovers, mistresses and whitelist",
    [Role.Friend]: "Everyone you trust, down to your friends,",
    [Role.Public]: "Everyone",
};

/** Whether presets need the player's yes at first: not for someone who gave themselves to everyone. Keys always do. */
export function asksFirst(plan: SetupPlan): boolean {
    return plan.self || plan.who !== Role.Public;
}

/** The player's owner in the game: "in control" of their BCS before the setup is chosen, "left out" by a Dominant one, or "new" to it. */
export type OwnerStand = "none" | "new" | "in control" | "left out";

const OWN_IN_DOMINANT = parseBCSVersion("0.3.1")!;

/** Whether nothing at all can be on somebody else: until 0.3.0 that was so for everyone Dominant, also for what they did themselves. */
export function takesNothing(character: BCSCharacter): boolean {
    const theirs = parseBCSVersion(character.BCSVersion ?? "");
    return character.BCSData?.["bets"]?.["dominant"] === true && (theirs === null || BCSVersionCompare(theirs, OWN_IN_DOMINANT) < 0);
}

/** What a plan means, in plain sentences for the last page before it is applied. */
export function describePlan(plan: SetupPlan, dominant: boolean, owner: OwnerStand): string[] {
    const hasOwner = owner !== "none";
    const kept = dominant && owner === "in control";
    const lines = !dominant ? [`${WHO[plan.who]} can control you.`]
        : kept ? ["Nobody can control you, except your owner. They have control now and keep it, until they give it back to you."]
            : hasOwner ? ["Nobody can control you, not even your owner. You can give them control at any time."]
                : ["Nobody can control you. If someone collars you in the game, BCS asks you whether they may."];
    if (!dominant && owner === "left out") {
        lines.push("Your owner gets full control, and keeps it if you go back to Dominant. Then only they can give it back.");
    }
    if (plan.who !== Role.BCOwner) {
        lines.push(plan.scope === "everything"
            ? "They can change your rules and curses, and give you commands."
            : "They can put rules on you and change them, but nothing else.");
        if (plan.who > Role.Owner) {
            lines.push("Only your owner and co-owners decide who has control.");
        }
    }
    lines.push(plan.who === Role.Public || plan.see === Role.Public
        ? "Everyone can see your BCS settings."
        : `Your BCS settings can be seen by: ${RoleNames[Math.max(plan.who, plan.see)]} and higher.`);
    if (dominant && !kept) {
        lines.push("Letting somebody in is up to you: under Permissions, or by giving them your keys.");
    }
    if (dominant) {
        lines.push(kept ? "Their rules and curses still apply to you." : "Rules and curses that others put on you go off. Your own stay, and you can put on yourself whatever you like.");
    }
    if (plan.self) {
        lines.push("You can change everything yourself, and pick another setup at any time.");
    } else {
        lines.push("You can look, but you can change nothing. Not even this setup.");
        lines.push(hasOwner
            ? "Only your owner or a co-owner can give you control back."
            : "Only a co-owner, or a future owner, can give you control back.");
        lines.push("The one other way out is a full reset. You have to wait 24 hours for it, it wipes everything, and the room is told.");
    }
    return lines;
}
