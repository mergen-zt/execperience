import type { Vector } from "./engine";

export const v = (x: number, y: number, z: number): Vector => ({ x, y, z });
export const add = (a: Vector, b: Vector): Vector => v(a.x + b.x, a.y + b.y, a.z + b.z);
export const dist = (a: Vector, b: Vector): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** Shortest distance from point p to the line segment a-b. */
export function segmentDistance(p: Vector, a: Vector, b: Vector): number {
    const ab = v(b.x - a.x, b.y - a.y, b.z - a.z), l2 = ab.x * ab.x + ab.y * ab.y + ab.z * ab.z;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y + (p.z - a.z) * ab.z) / l2)) : 0;
    return dist(p, v(a.x + ab.x * t, a.y + ab.y * t, a.z + ab.z * t));
}
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const wrap = (d: number): number => ((d % 360) + 540) % 360 - 180;
/** Interpolate degrees the short way round. */
export const lerpAngle = (a: number, b: number, t: number): number => a + wrap(b - a) * t;
export const angleDiff = (a: number, b: number): number => Math.abs(wrap(b - a));
export const yawTo = (from: Vector, to: Vector): number => (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;

export function rotate2d(x: number, y: number, yawDeg: number): [number, number] {
    const r = (yawDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    return [x * c - y * s, x * s + y * c];
}
export const fmt = (n: number, digits = 1): string => n.toFixed(digits);
