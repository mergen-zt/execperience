// !sample: three bots push you from 900 units ahead, on any map, with a smoke and a flash.
import type { Scenario } from "./types";

const HZ = 16;

function walk(points: [number, number][], speed: number, wait: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < wait * HZ; i++) out.push(points[0][0], points[0][1], 0, 180, 0);
    for (let i = 0; i + 1 < points.length; i++) {
        const [ax, ay] = points[i], [bx, by] = points[i + 1];
        const steps = Math.max(1, Math.round((Math.hypot(bx - ax, by - ay) / speed) * HZ));
        for (let k = 1; k <= steps; k++) out.push(ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps, 0, 180, 0);
    }
    return out;
}

export const sampleScenario = (): Scenario => ({
    id: "sample", name: "Sample push", map: "", botsTeam: "T", relative: true, hz: HZ, duration: 6,
    player: { pos: [0, 0, 0], yaw: 0, give: ["weapon_usp_silencer", "weapon_m4a1_silencer"] },
    bots: [-300, 0, 300].map((y, i) => ({
        name: ["left", "mid", "right"][i], give: ["weapon_glock", "weapon_ak47"], armor: 100, helmet: true,
        path: walk([[900, y], [500, y * 0.6], [250, y * 0.3]], 220, 1 + i * 0.4),
    })),
    nades: [
        { t: 0.3, type: "smoke", team: "T", pos: [880, 0, 64], vel: [-420, 0, 260], thrower: "mid" },
        { t: 1.2, type: "flash", team: "T", pos: [860, 200, 64], vel: [-480, -100, 320], thrower: "right" },
    ],
});
