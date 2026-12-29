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
/** Our own pages, from package.json ("repository" and "homepage"); empty = links and update checks stay off. */
export const BCS_REPO: string = BCS_SOURCE_URL;
/** Only a file with the newest version number: nobody is counted, unlike with BC+. */
export const BCS_VERSION_ENDPOINT: string = BCS_HOME_URL === "" ? "" : `${BCS_HOME_URL}/version.json`;
export const BCS_VERSION = BCS_BUILD;

/**
 * Where "Report a problem" sends to: the web address of the script in mailbox/Code.gs, which makes an email of it.
 * Empty = there is none. Set it, and the account below, to your own when you continue BCS.
 */
export const REPORTS_MAILBOX: string = "https://script.google.com/macros/s/AKfycbyls9TJBk8srRTnPCEfrpRV2KD3jKNSgUkINoHVHckidaTpfTChqLe0Q0vdVtIolGRONA/exec";
/** PermaTest, the account BCS is tested with: gets a report through the game when the mailbox cannot be reached. */
export const REPORTS_TO: number = 263685;

export const BCS_STORAGE = "BCS";
export const BCS_PREFIX = "BCS_";

/** Seals the save. Never change it: every existing save would look changed by hand. */
export const SAVE_SEAL = "BCS save, please leave me whole";
