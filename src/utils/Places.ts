/** The game calls several places by the same name; these tell them apart. */
const OWN_NAMES: Record<string, string> = {
    ItemMouth2: "Mouth (second layer)",
    ItemMouth3: "Mouth (third layer)",
    Mouth: "Mouth (face)",
    HairAccessory2: "Ears (clothing)",
    ItemTorso2: "Torso (second layer)",
    ItemNipplesPiercings: "Nipples (piercings)",
    ItemHandheld: "Held in the hands",
    ItemNeckAccessories: "Collar (accessory)",
    ItemNeckRestraints: "Collar (leash and chains)",
    ItemDevices: "Devices",
    ItemMisc: "Body (other)",
    ItemAddon: "Body (add-on)",
};

/** What a place on the body is called, by its group name. */
export function placeName(group: string): string {
    return OWN_NAMES[group] ?? AssetGroup.find((g) => g.Name === group)?.Description ?? group;
}
