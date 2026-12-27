import { ModuleInstance } from "@/system/module/ModuleInstance";
import { ModuleConfig, PermissionDefinition } from "@/system/module/ModuleTypes";
import { Role } from "@/system/Roles";
import { BCS_AUTHOR, BCS_SHORT_NAME, BCS_VERSION } from "@/system/Constants";
import { UIWindow } from "@/ui/Shell";
import { BCSCharacter, getChatroomCharacter } from "@/utils/BCSCharacter";
import { MemberNumberToName, TellPlayer } from "@/utils/Messaging";
import { RemoteRuleAccess, discardPendingRuleEdits, pendingRuleEditCounts } from "@/system/rules/RuleAccess";
import { modalChoice } from "@/gui/Modal";
import type Rules from "@/modules/Rules";
import { debug } from "@/system/Console";
import type Authority from "@/modules/Authority";
import type Bets from "@/modules/Bets";
import type Core from "@/modules/Core";
import type Eternal from "@/modules/Eternal";
import { collarLine } from "@/modules/Eternal";
import appLogo from "@/images/logo.svg";
import RoomsView from "@/ui/screens/RoomsView.vue";

const PROFILE_BUTTON = "bcs-profile-button";
const COLLAR_LINE = "bcs-collar-line";

/**
 * Owns the in-club GUI entry points: the BCS button and collar line on the
 * information sheet, and the BCS window (the Vue app in UIWindow) they open.
 * The window starts floating or maximized per the modal-mode preference.
 */
export class GUI extends ModuleInstance {

    private uiWindow: UIWindow | null = null;

    protected readonly SystemConfig: ModuleConfig = {
        Name: "GUI",
        Version: BCS_VERSION,
        Author: BCS_AUTHOR,
        Description: "BCS menus and screens",
        Active: true,
        HoverText: "",
        PublicData: false,
        Reference: "gui",
    };

    override get Permissions(): PermissionDefinition[] {
        return [{
            id: "gui.view",
            label: "Look into my BCS",
            defaultRole: Role.Friend,
            defaultSelf: true,
        }];
    }

    /**
     * Opens (or focuses) the BCS window - own BCS, or another member's.
     * Someone else's opens from their profile only. No list of people and no
     * command by number: walking through a room to change everyone should not
     * be quick.
     */
    openWindow(member?: number): void {
        if (!this.uiWindow) {
            this.uiWindow = new UIWindow(this.Core);
            this.uiWindow.closeGuard = () => this.confirmPendingRuleEdits();
        }
        this.uiWindow.open(member);
    }

    /**
     * Window close guard: unsent batched rule edits would otherwise vanish
     * into the queue with the dom believing they took effect (the UI shows
     * them applied optimistically).
     */
    private async confirmPendingRuleEdits(): Promise<boolean> {
        for (const [member, count] of pendingRuleEditCounts()) {
            const name = MemberNumberToName(member);
            const character = getChatroomCharacter(member);
            const choice = await modalChoice(
                `You have ${count} unsent rule change${count === 1 ? "" : "s"} for ${name} (#${member}).`
                + `${character ? "" : "\nThey are no longer in this room, so the changes cannot be sent."}`,
                character ? ["Send", "Discard", "Stay"] : ["Discard", "Stay"],
            );
            if (choice === "Stay") {
                return false;
            }
            const rules = this.ModuleManager.getModule<Rules>("rules");
            if (choice === "Send" && character && rules) {
                new RemoteRuleAccess(rules, this.ModuleManager.getModule<Authority>("authority"), character).save();
            } else {
                discardPendingRuleEdits(member);
            }
        }
        return true;
    }

    /** Opens the own main menu, for /bcs menu. False when hardcore blocks it. */
    openModalMenu(): boolean {
        if (this.hardcoreSelfBlocked()) {
            if (this.betting) {
                this.openBets();
            }
            return this.betting;
        }
        this.openWindow();
        return true;
    }

    /** Opens the own window directly on the Rooms screen (room-editor entry point). */
    openRoomsScreen(): boolean {
        if (this.hardcoreSelfBlocked()) {
            return false;
        }
        if (!this.uiWindow) {
            this.uiWindow = new UIWindow(this.Core);
            this.uiWindow.closeGuard = () => this.confirmPendingRuleEdits();
        }
        this.uiWindow.openScreen({ component: RoomsView, title: "Rooms" });
        return true;
    }

    /** Opens the own window on the bets; also with tied hands, but then nothing else is there. */
    openBets(): void {
        const blocked = this.hardcoreSelfBlocked();
        this.openWindow();
        this.uiWindow!.betsOnly.value = blocked;
        this.uiWindow!.goTo?.("bets");
    }

    private get betting(): boolean {
        return (this.ModuleManager.getModule<Bets>("bets")?.Table ?? null) !== null;
    }

    /** Re-applies the light/dark fallback after the theme setting changed. */
    applyUiTheme(): void {
        this.uiWindow?.applyTheme();
    }

    private whyClosed(): string {
        return this.ModuleManager.getModule<Core>("core")!.hardcoreExplanation();
    }

    /** Hardcore option 1: the player's own BCS refuses to open while bound. */
    private hardcoreSelfBlocked(): boolean {
        return this.ModuleManager.getModule<Core>("core")?.hardcoreSelfBlocked() === true;
    }

    /**
     * Why a remote character's BCS may not be opened (or stay open) right
     * now, or null. The hardcore part is a courtesy: it reads the target's
     * broadcast effective flag so bound people see a locked door instead of
     * NACKs - the real wall is the target-side command validation.
     */
    private remoteViewBlockReason(character: BCSCharacter): string | null {
        if (character.BCSData?.["hardcore"]?.["others"] === true && !Player.CanInteract()) {
            return "your hands are bound, and they use hardcore mode";
        }
        const authority = this.ModuleManager.getModule<Authority>("authority");
        if (!(authority?.remoteHasPermission(character, "gui.view") ?? false)) {
            return "they did not allow you to look into it";
        }
        return null;
    }

    /**
     * Live re-check of the open window: getting tied with your own view open
     * must close it (or "open BCS before the scene" would sidestep the
     * hardcore block), and a remote view closes when access is lost mid-look
     * (you got bound under their hardcore setting, or your view permission
     * was revoked).
     */
    private hardcoreSweep(): void {
        if (!this.uiWindow?.isOpen) {
            return;
        }
        const viewing = this.uiWindow.Viewing;
        const target = viewing !== null ? getChatroomCharacter(viewing) : null;
        const reason = viewing === null || target === null || target.isPlayer()
            ? (this.hardcoreSelfBlocked() ? "your hands are bound" : null)
            : this.remoteViewBlockReason(target);
        const own = viewing === null || target?.isPlayer() === true;
        if (own && (reason !== null) !== this.uiWindow.betsOnly.value && (reason === null || this.betting)) {
            // A bet goes on with tied hands, without the rest of the window
            this.uiWindow.betsOnly.value = reason !== null;
            this.uiWindow.goTo?.("bets");
        }
        if (reason !== null && !(own && this.betting)) {
            this.uiWindow.close();
            TellPlayer(own ? this.whyClosed() : `The BCS window closed: ${reason}.`);
        }
    }

    private hardcoreTimer: ReturnType<typeof setInterval> | null = null;
    private floatButton: HTMLDivElement | null = null;

    /**
     * Creates or removes the optional floating BCS button per the Core
     * setting - a draggable DOM overlay that opens the window without going
     * through the profile sheet. Position persists per member and device.
     */
    applyFloatingButton(): void {
        const enabled = this.ModuleManager.getModule<Core>("core")?.getSetting<boolean>("floatingButton") === true;
        if (!enabled) {
            this.floatButton?.remove();
            this.floatButton = null;
            return;
        }
        if (this.floatButton) {
            return;
        }
        const SIZE = 52;
        const key = `BCS_${Player.MemberNumber}_FloatButton`;
        const button = document.createElement("div");
        button.id = "BCSFloatButton";
        button.title = "BCS (drag to move)";
        let x = window.innerWidth - SIZE - 16;
        let y = Math.round(window.innerHeight * 0.35);
        try {
            const saved = JSON.parse(localStorage.getItem(key) ?? "null") as { x?: number; y?: number } | null;
            if (typeof saved?.x === "number" && typeof saved?.y === "number") {
                x = saved.x;
                y = saved.y;
            }
        } catch {
            // Corrupt or blocked storage - keep the default spot
        }
        const clamp = (): void => {
            x = Math.min(Math.max(0, x), window.innerWidth - SIZE);
            y = Math.min(Math.max(0, y), window.innerHeight - SIZE);
            button.style.left = `${x}px`;
            button.style.top = `${y}px`;
        };
        Object.assign(button.style, {
            position: "fixed",
            width: `${SIZE}px`,
            height: `${SIZE}px`,
            zIndex: "9990",
            borderRadius: "50%",
            background: `#150c1d url(${JSON.stringify(appLogo)}) center / 78% no-repeat`,
            border: "2px solid #a34df0",
            boxShadow: "0 4px 14px rgba(0, 0, 0, 0.45)",
            cursor: "pointer",
            touchAction: "none",
            userSelect: "none",
        });
        clamp();
        let drag: { startX: number; startY: number; moved: boolean } | null = null;
        button.addEventListener("pointerdown", (event) => {
            drag = { startX: event.clientX - x, startY: event.clientY - y, moved: false };
            button.setPointerCapture(event.pointerId);
            event.preventDefault();
        });
        button.addEventListener("pointermove", (event) => {
            if (!drag) {
                return;
            }
            const nx = event.clientX - drag.startX;
            const ny = event.clientY - drag.startY;
            if (drag.moved || Math.abs(nx - x) + Math.abs(ny - y) > 5) {
                drag.moved = true;
                x = nx;
                y = ny;
                clamp();
            }
        });
        button.addEventListener("pointerup", () => {
            const wasDrag = drag?.moved === true;
            drag = null;
            if (wasDrag) {
                try {
                    localStorage.setItem(key, JSON.stringify({ x, y }));
                } catch {
                    // Blocked storage - the spot just won't persist
                }
            } else if (!this.openModalMenu()) {
                TellPlayer(this.whyClosed());
            }
        });
        window.addEventListener("resize", clamp);
        document.body.appendChild(button);
        this.floatButton = button;
    }

    override Load(): void {
        // Every frame, because the game rebuilds its profile page at will
        this.addHook("InformationSheetRun", 14, (args, next) => {
            const result = next(args);
            this.placeProfileButton();
            return result;
        });

        this.hardcoreTimer = setInterval(() => this.hardcoreSweep(), 2000);
        this.applyFloatingButton();
    }

    override Unload(): void {
        if (this.hardcoreTimer !== null) {
            clearInterval(this.hardcoreTimer);
            this.hardcoreTimer = null;
        }
        this.floatButton?.remove();
        this.floatButton = null;
        document.getElementById(PROFILE_BUTTON)?.remove();
        document.getElementById(COLLAR_LINE)?.remove();
        this.uiWindow?.close();
        this.uiWindow = null;
        super.Unload();
    }

    /**
     * Puts the BCS button on the left edge of the game's profile page, halfway down,
     * and keeps its tooltip and state current. Not into the menu column on the
     * right: with many add-ons that runs off the screen, and BCS with it.
     */
    private placeProfileButton(): void {
        const page = document.getElementById("information-sheet-screen");
        const character = this.getInformationSheetCharacter();
        const existing = document.getElementById(PROFILE_BUTTON);
        if (!page || !character || character.BCSVersion === null) {
            existing?.remove();
            return;
        }
        const open = this.canOpenMenuFor(character);
        const tooltip = character.isPlayer()
            ? `${BCS_SHORT_NAME}${open ? "" : " - your hands are bound"}`
            : `${character.Nickname} uses ${BCS_SHORT_NAME}${open ? "" : ` - ${this.remoteViewBlockReason(character) ?? "please try again"}`}`;
        const state = `${character.MemberNumber}:${tooltip}`;
        if (existing?.dataset["state"] === state) {
            return;
        }
        existing?.remove();
        const button = ElementButton.Create(PROFILE_BUTTON, () => this.openFromProfile(), {
            image: appLogo,
            tooltip,
            tooltipPosition: "right",
        });
        button.dataset["state"] = state;
        // As large as the buttons on the right, on every screen: the page is always 1900 by 870 of the game's units.
        // The page itself lets clicks through to what lies below it: this one has to take its own
        button.style.cssText = "position:absolute;left:1.3%;top:44.25%;width:4.74%;height:auto;aspect-ratio:1;z-index:1;pointer-events:auto;";
        button.setAttribute("aria-disabled", String(!open));
        if (!open) {
            // The game ignores clicks on a greyed out button; the tooltip alone never shows on a phone
            button.addEventListener("click", () => TellPlayer(character.isPlayer() ? this.whyClosed()
                : `You cannot open ${character.Nickname}'s BCS: ${this.remoteViewBlockReason(character) ?? "please try again"}.`), true);
        }
        page.append(button);
        this.placeCollarLine(character);
    }

    private openFromProfile(): void {
        const character = this.getInformationSheetCharacter();
        if (!character || !this.canOpenMenuFor(character)) {
            return;
        }
        debug(`Opening the BCS window for ${character.toString()}`);
        // Leave the sheet so the club stays visible behind the window
        InformationSheetExit();
        this.openWindow(character.isPlayer() ? undefined : character.MemberNumber);
    }

    /** The optional eternal collar line, under the owner on the profile page. */
    private placeCollarLine(character: BCSCharacter): void {
        document.getElementById(COLLAR_LINE)?.remove();
        const line = collarLine(character.isPlayer()
            ? this.ModuleManager.getModule<Eternal>("eternal")?.Data
            : character.BCSData?.["eternal"]);
        const ownership = document.querySelector(".information-sheet-relations-slot section");
        if (!line || !ownership) {
            return;
        }
        const element = document.createElement("p");
        element.id = COLLAR_LINE;
        element.textContent = line;
        ownership.append(element);
    }

    /** Own menu opens unless hardcore blocks it; others' when they run BCS and permit viewing. */
    private canOpenMenuFor(character: BCSCharacter): boolean {
        if (character.isPlayer()) {
            return !this.hardcoreSelfBlocked();
        }
        if (character.BCSVersion === null) {
            return false;
        }
        return this.remoteViewBlockReason(character) === null;
    }

    private getInformationSheetCharacter(): BCSCharacter | null {
        const selection = InformationSheetSelection;
        if (!selection || typeof selection.MemberNumber !== "number") {
            return null;
        }
        return getChatroomCharacter(selection.MemberNumber);
    }
}
