import { warn } from "@/system/Console";
import { clothingPlaces, pieceToItem } from "@/system/bets/Outfit";
import type { ClothItem } from "@/system/bets/Outfit";
import type { SetItem } from "@/system/bets/BetTypes";

const LOOK_AGAIN = 300;
/** Pictures of the pieces come from the server one by one; after this long without a new one all are there. */
const QUIET = 10_000;
const LONGEST = 30_000;
/** The game leaves this much room above a character for hats and the like. */
const ABOVE = 700;

let count = 0;

/**
 * Lets the game draw how somebody here would look in an outfit: their own body,
 * face and hair, and the outfit on it. Returns how to stop, or null when there
 * is nothing to see, like for a player with a blindfold.
 */
export function drawOutfit(canvas: HTMLCanvasElement, who: number, items: readonly SetItem[], clothes: readonly ClothItem[]): (() => void) | null {
    const wearer = who === Player.MemberNumber ? Player : ChatRoomCharacter.find((c) => c.MemberNumber === who);
    const context = canvas.getContext("2d");
    if (!wearer || !context || Player.IsBlind()) {
        return null;
    }
    // Somebody who only exists for this picture, as the game does it in its own wardrobe
    const model = CharacterLoadSimple(`BCS-Outfit-${++count}`);
    let timer: ReturnType<typeof setInterval> | null = null;
    const stop = (): void => {
        if (timer !== null) {
            clearInterval(timer);
            timer = null;
            CharacterDelete(model, false);
        }
    };
    const copy = (): void => {
        const drawn = model.Canvas;
        if (drawn) {
            context.clearRect(0, 0, canvas.width, canvas.height);
            context.drawImage(drawn, (drawn.width - 500) / 2, ABOVE, 500, 1000, 0, 0, canvas.width, canvas.height);
        }
    };
    const started = Date.now();
    let changed = started;
    timer = setInterval(() => {
        if (model.MustDraw) {
            changed = Date.now();
            CharacterLoadCanvas(model);
            copy();
        }
        if (Date.now() - changed > QUIET || Date.now() - started > LONGEST) {
            stop();
        }
    }, LOOK_AGAIN);
    try {
        const places = clothingPlaces(wearer);
        // Without the bubble that says somebody is away
        const body = wearer.Appearance.filter(({ Asset: { Group: group } }) => group.Category === "Appearance" && group.Name !== "Emoticon" && !places.includes(group.Name));
        const outfit = [...clothes.filter((piece) => places.includes(piece.group)), ...items].flatMap((piece) => pieceToItem(piece, model) ?? []);
        InventoryReplaceAppearance(model, [
            ...ServerAppearanceBundle(body).flatMap((piece) => ServerBundledItemToAppearanceItem(wearer.AssetFamily, piece, { C: model }) ?? []),
            ...outfit,
        ]);
        CharacterRefresh(model, false, false);
        copy();
        return stop;
    } catch (e) {
        warn("The outfit cannot be drawn:", e);
        stop();
        return null;
    }
}
