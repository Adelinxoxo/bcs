import type { RuleContext } from "@/system/rules/RuleTypes";

/**
 * Who is blind and deaf enough does not see in the chat who comes and goes. The game works that out
 * when the room opens or the player's looks change, so it has to look again when a rule changes the senses.
 */
export function followSenses(ctx: RuleContext): void {
    let known = "";
    const look = (): void => {
        if (!ServerPlayerIsInChatRoom()) {
            known = "";
            return;
        }
        const senses = `${Player.GetBlindLevel()} ${Player.GetDeafLevel()} ${Player.GameplaySettings?.SensDepChatLog}`;
        if (senses !== known) {
            known = senses;
            ChatRoomRefreshChatSettings();
        }
    };
    ctx.interval(look, 1000);
    ctx.cleanup(look);
}
