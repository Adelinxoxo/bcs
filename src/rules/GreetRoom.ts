import { RuleDefinition } from "@/system/rules/RuleTypes";
import { sayAsRule } from "@/rules/speechUtils";

/** Automatically says the configured greeting when entering a room. */
export const GreetRoom: RuleDefinition = {
    id: "social.greetRoom",
    unbreakable: true,
    name: "Order to greet the room",
    description: "When the player enters a room, they say this by themselves.",
    category: "Social",
    bcxEquivalent: "greet_room_order",
    settings: [{
        type: "text",
        name: "greeting",
        label: "Greeting:",
        default: "Hello everyone!",
        maxChars: 200,
    }],
    load(ctx) {
        ctx.hook("ChatRoomSync", 0, (args, next) => {
            const result = next(args);
            void Promise.resolve(result as unknown).then(() => {
                // Tracked: never fires after the rule was switched off
                ctx.timeout(() => {
                    const greeting = ctx.setting<string>("greeting").trim();
                    if (ctx.isEnforced() && greeting.length > 0) {
                        sayAsRule(greeting);
                        ctx.explainOnce("A rule makes you greet every room.");
                    }
                }, 1500);
            });
            return result;
        });
    },
};
