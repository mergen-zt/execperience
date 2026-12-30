// What is remembered between sessions, through Valve's SetSaveData. That API belongs to workshop addons, so it
// may not work for a script started from the console. `sessions` tells: it goes up each time if saving works.
import { Instance } from "cs_script/point_script";
import type { Scenario } from "./types";

export interface RunRecord {
    id: string; spot: string; result: "win" | "loss" | "timeout";
    time: number; kills: number; bots: number; shots: number; hits: number; hs: number;
    firstKill?: number; react?: number; dmg: number; random: boolean;
}

export const store = { v: 3, sessions: 0, best: {} as Record<string, number>, history: [] as RunRecord[], custom: undefined as Scenario | undefined };

export function loadStore(): void {
    try {
        const d = JSON.parse(Instance.GetSaveData() || "null");
        if (d && d.v === 3) Object.assign(store, d);
    } catch { /* nothing saved */ }
    store.sessions++;
    saveStore();
}

export function saveStore(): void {
    if (store.history.length > 200) store.history.splice(0, store.history.length - 200);
    try { Instance.SetSaveData(JSON.stringify(store)); } catch { /* not available here */ }
}
