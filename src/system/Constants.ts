export const BCS_NAME = "BCS";
export const BCS_SHORT_NAME = "BCS";
export const BCS_APP_NAME = "Bondage Club Submission";
/** BCS grew out of BC+ by Seles84 (MIT) - the credit stays wherever the author is shown. */
export const BCS_MAKER = "Adelin";
export const BCS_BASED_ON = "Based on BC+ by Seles84";
export const BCS_AUTHOR = `${BCS_MAKER}, based on BC+ by Seles84`;
/**
 * The pet part of BC+ (needs, stat rings, pet rules, /bcs pet) is switched off until BCS has its own.
 * Saved pet settings stay in the save. Typed as boolean so the code behind it keeps being checked.
 */
export const PET_PART: boolean = false;
/** Our own page; empty until BCS has a public home (links to it stay hidden). */
export const BCS_REPO: string = "";
/** Version-manifest addresses; empty = no update checks. Never point these at BC+'s, which count its users. */
export const BCS_WEBSITE: string = "";
export const BCS_VERSION_ENDPOINT: string = "";
export const BCS_VERSION = BCS_BUILD;

export const BCS_STORAGE = "BCS";
/** The save of BC+ itself: only ever read, to bring someone's setup over. */
export const BCPLUS_STORAGE = "BCP";
export const BCS_PREFIX = "BCS_";

/** Seals the save. Never change it: every existing save would look changed by hand. */
export const SAVE_SEAL = "BCS save, please leave me whole";
