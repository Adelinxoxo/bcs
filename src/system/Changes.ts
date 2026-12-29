/** What the About page tells about each version, newest first. The first five also go into the message about an update, which cuts them at 200 characters. Short: only what players notice (the full list is CHANGE-LOG.md). */
export interface VersionNotes {
    version: string;
    changes: string[];
}

export const CHANGES: VersionNotes[] = [
    {
        version: "0.3.2",
        changes: [
            "Report a problem: write what happened, click \"Send it\", and it reaches us. No Discord or GitHub needed. If it cannot be sent right away, your BCS keeps it and tries again",
            // 0.3.1 came out the same day: its changes once more in short, so that nobody misses them
            "Since 0.3.1, Dominants can put anything on themselves: rules, presets, strict mode, or curses to always keep the same hair, eyes or freckles. What was still on from before is switched off once",
            "Dominants are still closed to everyone else, but whoever they allow under Permissions, or give their keys, really gets in now",
            "A curse on eyes, eyebrows or mouth leaves your face alone: you can close your eyes and smile again. And a Doll can moan, whimper and groan into a gag again, besides the wiggle",
            "The same hair or item can be allowed in more than one color under a curse. When a new outfit breaks many curses at once, you get one message instead of one for each",
        ],
    },
    {
        version: "0.3.1",
        changes: [
            "Dominants can put anything on themselves now: rules, presets, strict mode, or curses to always keep the same hair, eyes or freckles. What was still on from before is switched off once",
            "Dominants are still closed to everyone else, but whoever they allow under Permissions, or give their keys, really gets in now",
            "A curse on eyes, eyebrows or mouth leaves your face alone: you can close your eyes and smile again",
            "Doll: besides the wiggle, a Doll can moan, whimper and groan into a gag again",
            "The same hair or item can be allowed in more than one color under a curse",
            "When a new outfit breaks many curses at once, you get one message instead of one for each",
        ],
    },
    {
        version: "0.3.0",
        changes: [
            "Bet whole outfits: save what you or somebody else here is wearing, clothes and restraints, and put it on the table. The loser wears it until the bet is over, then gets their own clothes back",
            "Whoever is in charge of you always gets through: your owner, whoever has your keys, and whoever put the preset on you, for as long as it is on. You can whisper and beep to them, and they to you",
            "Immersive, Doll, Complete Submission and Unheard are stronger now, and each one feels different. If you are in one of them, nothing changes until it is put on again",
            "Share your own presets as a code: under Rules, All about presets. Keep your outfits as a file, and load the ones you have in BCOM, BCX or WCE",
            "Report a problem: BCS writes down for you what is needed to fix it, without any names. On Home, or type /bcs report",
            "Doll: a toy for the whole room. Everyone who is not on your blacklist can use items on you and dress you up, down to ears and tail. All you can do is wiggle",
            "Complete Submission: you can't do anything, but you see and hear all of it. Only whoever is in charge of you can whisper or beep to you",
            "Unheard: you only exist. You don't know who is there or what is said, and only feel what is done to you. All that gets through is a whisper or a beep from whoever is in charge of you",
            "Immersive: with a blindfold on or your eyes closed you see nothing at all, not even who is there, and no setting or cheat gets around it",
            "New rules: receive whispers and beeps only from certain people, no admin powers, cut off from the room, and more",
        ],
    },
    {
        version: "0.2.2",
        changes: [
            "Far fewer messages from rules: the same one comes back after 3 minutes at the earliest, never many at once, and who put a preset on you is said once instead of with every rule",
            "The room is told less often what somebody tries in vain, and a leash that slips does not fill the chat any more",
            "BCS saves less often while rules stop you, which makes the game run smoother",
            "Complete Submission and Unheard: nothing gives away any more who is in the room. Before, your place moved and the icons above people's heads were still there",
            "Forbid touching others: the game's new right-click menu is no way around it any more",
        ],
    },
    {
        version: "0.2.1",
        changes: [
            "BCS starts fresh for everyone: a setup or a code from BC+ can no longer be copied over. If you did that already, nothing changes for you",
        ],
    },
    {
        version: "0.2.0",
        changes: [
            "New first page: everything in boxes, with what is on you right now at the top",
            "Strict mode and hardcore mode are switches at the top of the window, on every page",
            "The owner's switch \"Only me\" is called \"At your mercy\" now, and says what it means: you own them and their BCS, and nobody else can change anything, not even the submissive",
            "Dominant means nobody controls you, not even your owner, like in BC+ and BCX. You can give your owner control, and then only they can give it back. If your owner already has something on you, nothing changes",
            "As long as your owner has control, a full reset takes 24 hours, also when nothing is on you",
            "Bets: when the other one is ready, you are asked to start with everything that is at stake, wherever you are in the club. If you are not ready yet or change something, they hear about it",
            "Every rule says in plain words what Active, Enforced, Logged and Announced do",
            "Two new presets: Good manners, for those who should stay polite, and Pet, on all fours with animal sounds only",
            "When a preset ends, rules that were on before are back the way they were",
            "Curses and bets: an item no longer gets harder to escape every time it comes back",
            "Bets: what somebody already wears is safe. Nothing can be bet for a place where they have a collar, a present or a curse",
            "Bets: you see by name what is at stake, instead of \"and more\". A mystery stays a mystery",
            "Bets: a crafted item goes on without the lock of its craft, so others can always take it off",
        ],
    },
    {
        version: "0.1.7",
        changes: [
            "Eternal collar: there is no time limit any more. Before, you could reset your BCS once your owner had been gone for 30 days. Now it stays on until your owner releases you in the game, also for the ones that are on already",
        ],
    },
    {
        version: "0.1.6",
        changes: [
            "Owners and key holders get a beep after about 2 minutes when someone they control plays without BCS, in the same room or in another one",
            "Another room works for your own submissives, and for friends whose keys you have. Meet once with BCS on both sides first",
            "You can switch that off in Settings",
            "Eternal collar: it is eternal now. Once it is on, nobody can take it off, not even the owner. It only ends if the owner releases the submissive in the game. This also counts for the ones that are on already",
            "Eternal collar: both of you get two clear warnings before it locks, and type a word to confirm. Releasing somebody who wears it warns you as well",
            "Eternal collar: you can have a witness if you like, with or without BCS. Their name stays next to the collar",
            "Eternal collar: your profile shows how long you have been wearing it, from the first minute on",
        ],
    },
    {
        version: "0.1.5",
        changes: [
            "Bets: picking restraints works now, and so does \"Save what I am wearing\"",
            "Bets: if a lost item covers something else you wear, like a hood over your collar, your owner can still remove or change what is under it",
            "Bets: BCS tells you what a lost item covers, before the bet and when it goes on",
            "Bets: something you lost twice stays off once somebody has taken it off",
            "Eternal collar: asking for it counts as your yes for 5 minutes only. After that, or if your owner says no, you are asked again first",
        ],
    },
    {
        version: "0.1.4",
        changes: [
            "The BCS button on a profile is now on the left, halfway down, so other add-ons no longer push it off the screen",
        ],
    },
    {
        version: "0.1.3",
        changes: [
            "When something stops you, BCS says which rule, curse or bet it is, who put it on you and who can end it",
            "Whoever takes a cursed item off you in vain is told about the curse and how to lift it",
            "What a rule does not let you say stays in the chat box, so you can change it",
            "New Help button: how to control someone, how to end a bet, and more",
            "Every page says what it is for, and all rules are explained in simpler words",
            "Rules that do nothing until you fill something in now tell you so",
            "Bets: an invitation that is taken back closes by itself, and you see which lost restraints are still on",
            "Bets: you see at once why something cannot be bet, and a lost rule always counts in full",
            "\"Forbid tying up others\" now covers everyone unless you limit it to more dominant people",
        ],
    },
    {
        version: "0.1.2",
        changes: [
            "When a new version is out, BCS shows a beep and tells you in the chat what is new",
        ],
    },
    {
        version: "0.1.1",
        changes: [
            "Bets: anyone but the loser can take lost restraints off by hand, and they stay off (what an owner won, only the owner can)",
            "Bets: \"What you won\" lists what people in the room owe you, with a button to let them off",
            "Bets: when a lost restraint goes back on or a lost rule stops you, BCS says it comes from a bet and how it ends",
            "Bets: after logging in you are reminded of what you still owe",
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
