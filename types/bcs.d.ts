export {};

declare global {
    // Injected at build time by build.mjs
    const BCS_BUILD: string;
    const BCS_HOME_URL: string;
    const BCS_SOURCE_URL: string;
    const BCS_DEV_ENV: boolean;
    const BCS_STABLE: boolean;

    interface BCSVersion {
        major: number;
        minor: number;
        patch: number;
        extra?: string;
        dev?: boolean;
    }

    /**
     * How BCS is running:
     * - `control` - standalone, BCX not present
     * - `tandem` - alongside BCX, deferring overlapping features to it
     */
    type BCMode = "control" | "tandem";

    interface BCSGlobal {
        version: BCSVersion;
        loaded: boolean;
    }

    interface Window {
        BCS?: BCSGlobal;
    }
}
