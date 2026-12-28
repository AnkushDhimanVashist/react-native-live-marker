import {
  angleDelta,
  bearing,
  distance,
  interpolate,
  isValidCoordinate,
  projectOnSegment,
  type LatLng,
} from './geo';

export interface Projection {
  /** Metres from the start of the line. */
  along: number;
  /** Metres between the original point and the line. */
  offset: number;
  point: LatLng;
}

export interface ProjectionHint {
  /** Where on the line the vehicle was before. */
  along?: number;
  /** Roughly how far it has travelled since. */
  travelled?: number;
  /** Direction it reports facing. */
  heading?: number;
}

/** A line whose ends are this close is a loop, as with most shuttle routes. */
const LOOP_GAP = 30;

/** A line you can measure along. Used for both the route and each animated hop. */
export class Polyline {
  readonly points: LatLng[] = [];
  readonly length: number;
  private readonly cumulative: number[] = [];

  constructor(points: readonly LatLng[]) {
    let total = 0;
    for (const point of points) {
      if (!isValidCoordinate(point)) continue;
      const previous = this.points[this.points.length - 1];
      if (previous) {
        const step = distance(previous, point);
        if (step < 0.01) continue;
        total += step;
      }
      this.points.push(point);
      this.cumulative.push(total);
    }
    this.length = total;
  }

  /** Index of the segment containing `along`. */
  private segmentAt(along: number): number {
    let low = 0;
    let high = this.points.length - 2;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.cumulative[mid]! <= along) low = mid;
      else high = mid - 1;
    }
    return Math.max(0, low);
  }

  pointAt(along: number): LatLng {
    if (this.points.length === 1 || along <= 0) return this.points[0]!;
    if (along >= this.length) return this.points[this.points.length - 1]!;
    const i = this.segmentAt(along);
    const start = this.cumulative[i]!;
    const span = this.cumulative[i + 1]! - start;
    return interpolate(this.points[i]!, this.points[i + 1]!, (along - start) / span);
  }

  private get isLoop(): boolean {
    const { points } = this;
    return points.length > 2 && distance(points[0]!, points[points.length - 1]!) < LOOP_GAP;
  }

  /** Signed distance along the line. On a loop, the short way across the join. */
  travel(from: number, to: number): number {
    const moved = to - from;
    if (!this.isLoop || Math.abs(moved) <= this.length / 2) return moved;
    return moved - Math.sign(moved) * this.length;
  }

  /** The line's own points passed when travelling a signed distance from `from`. */
  verticesAlong(from: number, moved: number): LatLng[] {
    const to = from + moved;
    if (to > this.length) {
      return [
        ...this.verticesBetween(from, this.length),
        this.points[0]!,
        ...this.verticesBetween(0, to - this.length),
      ];
    }
    if (to < 0) {
      return [
        ...this.verticesBetween(from, 0),
        this.points[0]!,
        ...this.verticesBetween(this.length, this.length + to),
      ];
    }
    return this.verticesBetween(from, to);
  }

  /** The line's own points strictly between two distances, in travel order. */
  private verticesBetween(from: number, to: number): LatLng[] {
    const low = Math.min(from, to);
    const high = Math.max(from, to);
    const between = this.points.filter((_, i) => {
      const at = this.cumulative[i]!;
      return at > low && at < high;
    });
    return from <= to ? between : between.reverse();
  }

  /**
   * Nearest place on the line within `tolerance` metres, or null.
   *
   * Routes often use the same road twice (out and back, loops), so "nearest"
   * is ambiguous. The hint breaks ties in favour of the pass that matches how
   * far the vehicle has travelled and which way it faces.
   */
  project(p: LatLng, tolerance: number, hint: ProjectionHint = {}): Projection | null {
    let best: Projection | null = null;
    let bestCost = Infinity;
    for (let i = 0; i < this.points.length - 1; i++) {
      const a = this.points[i]!;
      const b = this.points[i + 1]!;
      const t = projectOnSegment(p, a, b);
      const point = interpolate(a, b, t);
      const offset = distance(p, point);
      if (offset > tolerance) continue;

      const start = this.cumulative[i]!;
      const along = start + (this.cumulative[i + 1]! - start) * t;
      let cost = offset;
      if (hint.along !== undefined) {
        const moved = this.travel(hint.along, along);
        cost += 0.1 * Math.abs(Math.abs(moved) - (hint.travelled ?? 0));
        if (moved < -15) cost += 10;
      }
      if (hint.heading !== undefined && Math.abs(angleDelta(hint.heading, bearing(a, b))) > 100) {
        cost += 50;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = { along, offset, point };
      }
    }
    return best;
  }
}
