// Parts of Valve's API that are newer than the bundled point_script.d.ts.
// Documented on source2.wiki and used by published scripts (December 2026).
declare module "cs_script/point_script" {
    export const Entities: {
        FindByName(name: string): Entity[];
        FindByClass(className: string): Entity[];
    };
    interface CSPlayerPawn {
        /** Full health and ammo. If dead, respawns with the default loadout. Optional: checked before use. */
        Reset?(): void;
    }
}
