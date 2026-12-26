/** What the About page tells about each version, newest first. Short: only what players notice (the full list is CHANGE-LOG.md). */
export interface VersionNotes {
    version: string;
    changes: string[];
}

export const CHANGES: VersionNotes[] = [
    {
        version: "0.1.1",
        changes: [
            "Bets: restraints you won stay off when you take them off by hand",
            "Bets: \"What you won\" lists what people in the room owe you, with a button to let them off",
            "Bets: when a lost restraint goes back on, BCS says why and who can end it",
        ],
    },
    {
        version: "0.1.0",
        changes: [
            "Bets: play for rules, presets, restraints, cursed crafts, time or your freedom, by coin or dice",
            "Setups: say who controls you, from Dominant to Complete slave, and BCS arranges the rest",
            "Rule presets: Doll, Immersive, Owner's property, Complete Submission, Unheard, and your own",
            "Owners always have full control: they are never asked, never locked out, and can undo any bet",
            "Strict mode, for when there should be no easy way back",
            "Hand someone your keys and they control your BCS until they give them back",
            "Eternal collar: belong to your owner for good",
            "Your owner does not need BCS: whispering \"!bcs doll\" is enough, and \"!bcs off\" ends it",
            "Everyday things have their own tabs: rules, curses, commands, bets, permissions, statistics and logs",
        ],
    },
];
