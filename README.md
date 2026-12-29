# BCS (Bondage Club Submission)

An add-on for the web game *Bondage Club*: rules, curses, bets, outfits, roles and ready-made presets, for yourself or for the people you control. It runs on its own or next to [BCX](https://github.com/Jomshir98/bondage-club-extended).

## Install (beta)

Both ways always load the newest version. Pick one.

### With Tampermonkey: BCS starts by itself

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) in your browser.
2. Open **[the BCS script](https://adelinxoxo.github.io/bcs/bcsLoader.user.js)** and confirm.
3. Reload the club.

### With a bookmark: nothing to install

The easy way is the [install page](https://adelinxoxo.github.io/bcs/#bookmark): drag its "Start BCS" button onto your bookmarks bar. By hand it goes like this:

1. Make a bookmark of any page and edit it.
2. Name it `Start BCS`, delete its address and paste this there instead:

   ```
   javascript:(()=>{if(typeof CurrentScreen==='undefined'){alert('This only works in the club. Open Bondage Club, then click the bookmark there.');return}if(window.BCS){alert('BCS is already running.');return}const s=document.createElement('script');s.src='https://adelinxoxo.github.io/bcs/bcs.js?_='+Date.now();s.onerror=()=>alert('BCS could not be loaded. Please try again in a moment.');document.head.append(s)})()
   ```

   It has to begin with `javascript:`. Some browsers remove that part when you paste; then type it in front again.
3. Open the club and click the bookmark there, before or after you log in. Once you are logged in, BCS says when it is ready.

Click it again every time you open or reload the club. If someone controls you, click it right after you log in: without it your rules do nothing, and whoever controls you is told after about 2 minutes that BCS is missing.

BCS is made by **Adelin** and based on [BC+](https://github.com/Seles84/bc-plus) by Seles84 (MIT license, see `LICENSE`). It keeps its own save under `BCS`; it starts fresh and leaves a BC+ save as it is. Do not run both at once.

The pet part is switched off for now (`PET_PART` in `src/system/Constants.ts`). Its code goes back to [MPA (Maya's Petplay Additions)](https://github.com/MayaTheFoxy/MPA) by Maya, whose ideas BC+ built on, with thanks.

## Good to know

- BCS is for adults, like the game itself.
- You are asked before somebody puts you in a preset, unless it is your owner.
- Strict mode, the eternal collar and the setup "Complete slave" are meant to last, and some presets switch the game's safeword off. You are told what each of them does before it goes on. Turn them on because you mean it, and only with someone you trust.
- BCS sends nothing about you to its page. It only asks for the newest version number, and that can be switched off. A report of a problem is only sent when you click "Send it".

## Principles

- **The owner is always in control.** The player's owner in the game passes every permission, is never blocked by a setting, bet or other person, and can lock single rules so nobody else can change them. The one exception is the Dominant setup, as in BC+ and BCX: there nobody has control until the player allows it under Permissions, hands over their keys, or gives control to their owner, and after that only the owner can give it back (`OwnerControls` in `src/modules/Authority.ts`).
- **Setups** decide who controls the player (`src/system/setup/Setups.ts`).
- **Rule presets** switch a set of rules on in one click (`src/system/rules/RulePresets.ts`). Every rule stays adjustable. Whoever is in charge of the player (owner, key holder, or who put the preset on) always gets through: `inCharge` in `src/modules/Rules.ts`.
- **Strict mode** takes the player's own say away for at least 7 days (`src/modules/Strict.ts`). Whoever is under control waits 24 hours for a full reset, 7 days in strict mode.
- **Cheating is noticed, not guessed** (`src/modules/Watch.ts`): the room hears facts, and a crash, a lost connection or a slow start is never reported.
- Rule names follow BCX and BC+, so they are familiar.

## Development

```
npm install
npm run release     # everything the public page serves, into docs/
npm run serve       # http://localhost:3045/bcsLoader.user.js
npm run typecheck
npm run lint
npm test
npm run smoke
```

## Contact

- **Discord:** `adelinxoxo`
- **Problems and ideas:** in the club, open BCS and click "Report a problem" on Home. "Send it" makes an email of it for me, with the name and number of your character, by way of a small script at Google (`mailbox/Code.gs`). Where Google cannot be reached, it goes through the game to the account BCS is tested with. Or copy it there, or with `/bcs report`, and [open an issue](https://github.com/Adelinxoxo/bcs/issues). Issues are public, so please leave out names and member numbers of other players.
- **Security problems:** please write to me on Discord first instead of posting them publicly, so I can fix them before anyone misuses them.

## Want to continue BCS?

You're welcome to. If I ever stop working on it, or you have a better idea, feel free to copy it and build on it, just as BCS was built on BC+. Please keep the credits.
