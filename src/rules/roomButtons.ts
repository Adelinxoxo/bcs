import { RuleContext } from "@/system/rules/RuleTypes";

/** The label of a button above the chat room that a rule greys out. */
type RoomButton = "Exit" | "Dress" | "Kneel" | "RoomAdmin";

/**
 * Greys a button above the chat room out, says why when the mouse is on it,
 * and reports a click. The game does nothing at all when a greyed out button is
 * clicked, so without this the player would never learn what stops them.
 */
export function blockRoomButton(ctx: RuleContext, button: RoomButton, name: string, blocked: () => boolean, tried: () => void): void {
    const applies = (): boolean => ctx.isEnforced() && blocked();
    ctx.hook("ChatRoomMenuButtonVisualState", 6, (args, next) => {
        const result = next(args);
        if (args[0] === button && applies()) {
            result.state = "Blocked";
            result.hoverText = `Blocked by BCS rule: "${name}"`;
        }
        return result;
    });
    const onClick = (event: Event): void => {
        const target = event.target instanceof Element ? event.target.closest("#chat-room-top-menu button") : null;
        if (target?.getAttribute("name") === button && target.getAttribute("aria-disabled") === "true" && applies()) {
            tried();
        }
    };
    document.addEventListener("click", onClick, true);
    ctx.cleanup(() => document.removeEventListener("click", onClick, true));
}

/** The kneel button, greyed out when none of the poses it could lead to is allowed. */
export function blockKneelButton(ctx: RuleContext, name: string, forbidden: (poseName: string) => boolean, tried: () => void): void {
    blockRoomButton(ctx, "Kneel", name, () => (Player.IsKneeling() ? PoseAllStanding : PoseAllKneeling).every(forbidden), tried);
}
