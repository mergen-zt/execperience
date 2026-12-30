import type { Vector } from "./engine";
import type { PackedScenario, Scenario, ScenarioNade, Spot, Vec3 } from "./types";
import { lerp, lerpAngle, rotate2d, v } from "./math";

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VALUE = new Map([...ABC].map((c, i) => [c, i]));

/** Inverse of pack() in tools/make_scenarios.py. */
export function unpackPath(packed: string): number[] {
    const out: number[] = [], prev = [0, 0, 0, 0, 0];
    let i = 0;
    const read = () => { let z = 0, shift = 0, n; do { n = VALUE.get(packed[i++])!; z |= (n & 31) << shift; shift += 5; } while (n & 32); return z & 1 ? -((z + 1) >> 1) : z >> 1; };
    while (i < packed.length) {
        const head = VALUE.get(packed[i++])!;
        if (head > 31) { for (let k = 31; k < head; k++) out.push(...prev); continue; }
        for (let c = 0; c < 5; c++) if (head & (1 << c)) prev[c] += read();
        out.push(...prev);
    }
    return out;
}

export function unpackScenario(p: PackedScenario): Scenario {
    return { ...p, bots: p.bots.map(b => ({ ...b, path: unpackPath(b.path) })) } as unknown as Scenario;
}

export interface Sample { pos: Vector; vel: Vector; yaw: number; pitch: number; ended: boolean }

/** Interpolated position, velocity and view angles on a path at time t. */
export function samplePath(path: number[], hz: number, t: number): Sample {
    const n = Math.floor(path.length / 5);
    const f = Math.max(0, t) * hz;
    const i = Math.floor(f);
    if (i >= n - 1) {
        const k = (n - 1) * 5;
        return { pos: v(path[k], path[k + 1], path[k + 2]), vel: v(0, 0, 0), yaw: path[k + 3], pitch: path[k + 4], ended: true };
    }
    const a = i * 5, b = a + 5, u = f - i;
    return {
        pos: v(lerp(path[a], path[b], u), lerp(path[a + 1], path[b + 1], u), lerp(path[a + 2], path[b + 2], u)),
        vel: v((path[b] - path[a]) * hz, (path[b + 1] - path[a + 1]) * hz, (path[b + 2] - path[a + 2]) * hz),
        yaw: lerpAngle(path[a + 3], path[b + 3], u),
        pitch: lerp(path[a + 4], path[b + 4], u),
        ended: false,
    };
}

/** Turn a relative scenario (authored around the origin, facing +x) into world coordinates. */
export function placeRelative(s: Scenario, o: Vector, yaw: number): Scenario {
    const at = (p: Vec3): Vec3 => { const [x, y] = rotate2d(p[0], p[1], yaw); return [x + o.x, y + o.y, p[2] + o.z]; };
    const spot = (sp: Spot): Spot => ({ ...sp, pos: at(sp.pos), yaw: sp.yaw + yaw });
    const nade = (n: ScenarioNade): ScenarioNade => {
        const [vx, vy] = rotate2d(n.vel[0], n.vel[1], yaw);
        return { ...n, pos: at(n.pos), vel: [vx, vy, n.vel[2]], land: n.land && at(n.land) };
    };
    const path = (p: number[]) => {
        const out = p.slice();
        for (let k = 0; k + 4 < p.length; k += 5) {
            [out[k], out[k + 1], out[k + 2]] = at([p[k], p[k + 1], p[k + 2]]);
            out[k + 3] = p[k + 3] + yaw;
        }
        return out;
    };
    return { ...s, relative: false, player: spot(s.player), bots: s.bots.map(b => ({ ...b, path: path(b.path) })), nades: s.nades.map(nade) };
}
