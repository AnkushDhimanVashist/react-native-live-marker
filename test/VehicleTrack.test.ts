import { describe, expect, it } from 'vitest';
import { VehicleTrack, toMillis, type PositionUpdate, type TrackOptions } from '../src/VehicleTrack';
import { angleDelta, distance, type LatLng } from '../src/geo';
import { Polyline } from '../src/polyline';

const T0 = Date.UTC(2026, 0, 1);
const ORIGIN = { latitude: 28.6, longitude: 77.2 };
const M_LAT = 1 / 111195;
const M_LNG = M_LAT / Math.cos((ORIGIN.latitude * Math.PI) / 180);
/** A point `x` metres east and `y` metres north of the origin. */
const at = (x: number, y: number): LatLng => ({
  latitude: ORIGIN.latitude + y * M_LAT,
  longitude: ORIGIN.longitude + x * M_LNG,
});
const fix = (x: number, y: number, seconds: number, extra: Partial<PositionUpdate> = {}) => ({
  ...at(x, y),
  timestamp: T0 + seconds * 1000,
  ...extra,
});

/** Delivers each fix at its own timestamp and records every frame. */
function drive(
  fixes: ReturnType<typeof fix>[],
  { route, options, frame = 50 }: { route?: LatLng[]; options?: TrackOptions; frame?: number } = {},
) {
  const track = new VehicleTrack(options);
  if (route) track.setRoute(route);
  const frames: { x: number; y: number; heading: number; t: number }[] = [];
  fixes.forEach((f, i) => {
    const start = f.timestamp as number;
    expect(track.push(f, start)).toEqual({ accepted: true });
    const end = (fixes[i + 1]?.timestamp as number) ?? start + 20_000;
    for (let t = start; t < end; t += frame) {
      const s = track.sample(t)!;
      frames.push({
        x: (s.longitude - ORIGIN.longitude) / M_LNG,
        y: (s.latitude - ORIGIN.latitude) / M_LAT,
        heading: s.heading,
        t: t - T0,
      });
    }
  });
  return { track, frames, last: frames[frames.length - 1]! };
}

describe('movement', () => {
  it('has nothing to draw before the first fix', () => {
    const track = new VehicleTrack();
    expect(track.sample(T0)).toBeNull();
    expect(track.status(T0)).toBe('offline');
  });

  it('fills the gaps between fixes without jumping', () => {
    const { frames, last } = drive([0, 1, 2, 3, 4].map((i) => fix(i * 50, 0, i * 5)));
    for (let i = 1; i < frames.length; i++) {
      // The first hop runs in 1 s because the cadence is not known yet.
      expect(frames[i]!.x - frames[i - 1]!.x).toBeLessThan(3);
      expect(frames[i]!.x).toBeGreaterThanOrEqual(frames[i - 1]!.x - 1e-6);
    }
    expect(last.x).toBeCloseTo(200, 0);
  });

  it('keeps moving until the next fix once the cadence is known', () => {
    const { frames } = drive([0, 1, 2, 3, 4].map((i) => fix(i * 50, 0, i * 5)));
    const during = frames.filter((f) => f.t > 10_000 && f.t < 20_000);
    for (let i = 1; i < during.length; i++) {
      expect(during[i]!.x).toBeGreaterThan(during[i - 1]!.x);
    }
  });

  /** The share of each gap between updates that the vehicle spends standing still. */
  const idleShares = (seconds: number[]) => {
    const track = new VehicleTrack();
    return seconds.slice(0, -1).map((from, i) => {
      track.push(fix(from * 10, 0, from), T0 + from * 1000);
      let idle = 0;
      let total = 0;
      for (let t = from * 1000; t < seconds[i + 1]! * 1000; t += 16) {
        total++;
        if (!track.sample(T0 + t)!.moving) idle++;
      }
      return idle / total;
    });
  };

  it('learns the pace quickly when the first two updates come close together', () => {
    const shares = idleShares([0, 0.5, 5.5, 10.5, 15.5, 20.5, 25.5]);
    expect(Math.max(...shares.slice(2))).toBe(0);
  });

  it('adapts within a few updates when they become less frequent', () => {
    const shares = idleShares([0, 1, 2, 3, 4, 5, 6, 11, 16, 21, 26, 31, 36]);
    expect(Math.max(...shares.slice(-3))).toBe(0);
  });

  it('keeps its pace after one long silence', () => {
    const shares = idleShares([0, 5, 10, 15, 20, 80, 85, 90, 95]);
    expect(Math.max(...shares.slice(5))).toBe(0);
  });

  it('settles so the caller can stop its frame loop', () => {
    const { track } = drive([fix(0, 0, 0), fix(50, 0, 5)]);
    expect(track.sample(T0 + 60_000)!.moving).toBe(false);
  });

  it('snaps rather than gliding across town after a long silence', () => {
    const track = new VehicleTrack();
    track.push(fix(0, 0, 0), T0);
    const later = T0 + 300_000;
    track.push(fix(3000, 0, 300), later);
    expect(distance(track.sample(later)!, at(3000, 0))).toBeLessThan(1);
  });

  it('crosses the antimeridian the short way', () => {
    const track = new VehicleTrack();
    track.push({ latitude: 0.1, longitude: 179.9999, timestamp: T0 }, T0);
    track.push({ latitude: 0.1, longitude: -179.9999, timestamp: T0 + 5000 }, T0 + 5000);
    expect(Math.abs(track.sample(T0 + 7000)!.longitude)).toBeGreaterThan(179.999);
  });
});

describe('heading', () => {
  it('turns through north instead of spinning the long way round', () => {
    // Heading about 350, then about 10.
    const { frames } = drive([
      fix(0, 0, 0, { heading: 350 }),
      fix(-17, 98, 5),
      fix(0, 196, 10),
      fix(17, 294, 15),
    ]);
    for (const f of frames) expect(Math.abs(angleDelta(0, f.heading))).toBeLessThan(15);
    expect(frames[frames.length - 1]!.heading).toBeCloseTo(10, 0);
  });

  it('does not spin while parked with GPS noise', () => {
    const noise = [[1, 2], [-2, 1], [2, -1], [-1, -2], [2, 2]];
    const parked = noise.map(([x, y], i) => fix(200 + x!, y!, 10 + i * 5, { speed: 0 }));
    const { frames } = drive([fix(0, 0, 0), fix(100, 0, 5), fix(200, 0, 10 - 1), ...parked]);
    for (const f of frames.filter((f) => f.t > 16_000)) {
      expect(Math.abs(angleDelta(90, f.heading))).toBeLessThan(5);
    }
  });

  it('does not spin on noise within the reported accuracy, without a speed', () => {
    const noise = [[4, 5], [-5, 2], [3, -5], [-4, -4], [5, 5]];
    const parked = noise.map(([x, y], i) => fix(200 + x!, y!, 30 + i * 5, { accuracy: 30 }));
    const { frames } = drive([fix(0, 0, 0), fix(100, 0, 5), fix(200, 0, 10), ...parked]);
    for (const f of frames.filter((f) => f.t > 16_000)) {
      expect(Math.abs(angleDelta(90, f.heading))).toBeLessThan(5);
    }
  });

  it('still turns for someone walking slowly', () => {
    const { last } = drive(Array.from({ length: 12 }, (_, i) => fix(0, -1.4 * i, i)));
    expect(Math.abs(angleDelta(180, last.heading))).toBeLessThan(2);
  });

  it('ignores the -1 heading iOS uses for "unknown"', () => {
    const track = new VehicleTrack();
    track.push(fix(0, 0, 0, { heading: -1 }), T0);
    expect(track.sample(T0)!.heading).toBe(0);
  });
});

describe('route', () => {
  const corner = [at(0, 0), at(200, 0), at(200, 200)];

  it('goes round the corner instead of cutting it', () => {
    const { frames } = drive([fix(0, 0, 0), fix(120, 0, 5), fix(200, 80, 10), fix(200, 160, 15)], {
      route: corner,
    });
    for (const f of frames) expect(Math.min(Math.abs(f.y), Math.abs(f.x - 200))).toBeLessThan(0.5);
  });

  it('cuts the corner without a route, which is the problem being solved', () => {
    const { frames } = drive([fix(0, 0, 0), fix(120, 0, 5), fix(200, 80, 10)]);
    expect(Math.max(...frames.map((f) => Math.min(Math.abs(f.y), Math.abs(f.x - 200))))).toBeGreaterThan(20);
  });

  it('pulls noisy fixes onto the road', () => {
    const { last } = drive([fix(0, 8, 0), fix(100, -12, 5)], { route: corner });
    expect(last.y).toBeCloseTo(0, 1);
  });

  it('leaves the route when the vehicle does', () => {
    const { last } = drive([fix(0, 0, 0), fix(100, 0, 5), fix(100, -90, 10)], { route: corner });
    expect(last.y).toBeCloseTo(-90, 0);
  });

  it('does not reverse for small backward noise', () => {
    const { frames } = drive([fix(0, 0, 0), fix(100, 0, 5), fix(92, 0, 15), fix(150, 0, 20)], {
      route: corner,
    });
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i]!.x).toBeGreaterThanOrEqual(frames[i - 1]!.x - 1e-6);
    }
  });

  it('picks the right pass on an out-and-back route', () => {
    const route = new Polyline([at(0, 0), at(500, 0), at(0, 0)]);
    const p = at(300, 0);
    expect(route.project(p, 40, { along: 250, travelled: 50 })!.along).toBeCloseTo(300, 0);
    expect(route.project(p, 40, { along: 650, travelled: 50 })!.along).toBeCloseTo(700, 0);
    expect(route.project(p, 40, { heading: 270 })!.along).toBeCloseTo(700, 0);
  });

  it('turns round at the end of an out-and-back route', () => {
    const { last } = drive(
      [fix(300, 0, 0), fix(400, 0, 5), fix(500, 0, 10), fix(400, 0, 15), fix(300, 0, 20)],
      { route: [at(0, 0), at(500, 0), at(0, 0)] },
    );
    expect(last.x).toBeCloseTo(300, 0);
    expect(Math.abs(angleDelta(270, last.heading))).toBeLessThan(2);
  });

  it('does not take a long detour when a loop passes close to itself', () => {
    const horseshoe = [at(0, 0), at(1000, 0), at(1000, 60), at(0, 60)];
    const { frames } = drive([fix(100, 0, 0), fix(120, 0, 5), fix(120, 60, 10)], { route: horseshoe });
    expect(Math.max(...frames.map((f) => f.x))).toBeLessThan(125);
  });

  it('follows the road where the end of a loop meets its start', () => {
    const loop = [at(0, 0), at(200, 0), at(200, 200), at(0, 200), at(0, 0)];
    const { frames, last } = drive(
      [fix(0, 160, 0), fix(0, 100, 5), fix(0, 40, 10), fix(40, 0, 15), fix(100, 0, 20)],
      { route: loop },
    );
    for (const f of frames) expect(Math.min(Math.abs(f.x), Math.abs(f.y))).toBeLessThan(0.5);
    expect(last.x).toBeCloseTo(100, 0);
  });

  it('ignores an unusable route', () => {
    const { last } = drive([fix(0, 0, 0), fix(50, 0, 5)], { route: [at(0, 0)] });
    expect(last.x).toBeCloseTo(50, 0);
  });
});

describe('bad updates', () => {
  const started = (options?: TrackOptions) => {
    const track = new VehicleTrack(options);
    track.push(fix(0, 0, 0), T0);
    track.push(fix(50, 0, 5), T0 + 5000);
    return track;
  };

  it.each([
    ['0,0', { latitude: 0, longitude: 0 }],
    ['NaN', { latitude: NaN, longitude: 77 }],
    ['out of range', { latitude: 128, longitude: 77 }],
  ])('rejects %s', (_, update) => {
    expect(started().push(update, T0 + 9000)).toEqual({ accepted: false, reason: 'invalid' });
  });

  it('rejects out-of-order and repeated fixes', () => {
    const track = started();
    expect(track.push(fix(20, 0, 2), T0 + 6000)).toEqual({ accepted: false, reason: 'out-of-order' });
    expect(track.push(fix(50, 0, 5), T0 + 7000)).toEqual({ accepted: false, reason: 'duplicate' });
  });

  it('rejects vague fixes but takes one if it is all there is', () => {
    expect(started().push(fix(60, 0, 10, { accuracy: 900 }), T0 + 10_000)).toEqual({
      accepted: false,
      reason: 'inaccurate',
    });
    expect(new VehicleTrack().push(fix(0, 0, 0, { accuracy: 900 }), T0).accepted).toBe(true);
  });

  it('ignores a single GPS jump and carries on', () => {
    const track = started();
    expect(track.push(fix(5000, 0, 10), T0 + 10_000)).toEqual({ accepted: false, reason: 'jump' });
    expect(track.push(fix(100, 0, 15), T0 + 15_000).accepted).toBe(true);
    expect(distance(track.sample(T0 + 60_000)!, at(100, 0))).toBeLessThan(1);
  });

  it('believes a jump once a second fix confirms it, but not a resend', () => {
    const track = started();
    track.push(fix(5000, 0, 10), T0 + 10_000);
    expect(track.push(fix(5000, 0, 10), T0 + 11_000)).toEqual({ accepted: false, reason: 'duplicate' });
    expect(track.push(fix(5050, 0, 15), T0 + 15_000).accepted).toBe(true);
    expect(distance(track.sample(T0 + 15_000)!, at(5050, 0))).toBeLessThan(1);
  });

  it('catches up smoothly when buffered fixes arrive together', () => {
    const track = started();
    for (const i of [2, 3, 4, 5]) {
      expect(track.push(fix(i * 50, 0, i * 5), T0 + 25_000 + i).accepted).toBe(true);
    }
    const step = distance(track.sample(T0 + 25_010)!, track.sample(T0 + 25_060)!);
    expect(step).toBeLessThan(5);
    expect(distance(track.sample(T0 + 60_000)!, at(250, 0))).toBeLessThan(1);
  });
});

describe('status', () => {
  it('goes live, delayed, offline as the fix ages', () => {
    const track = new VehicleTrack({ staleAfter: 30 });
    track.push(fix(0, 0, 0), T0);
    expect(track.status(T0 + 29_000)).toBe('live');
    expect(track.msUntilStatusChange(T0 + 29_000)).toBe(1000);
    expect(track.status(T0 + 30_000)).toBe('delayed');
    expect(track.status(T0 + 120_000)).toBe('offline');
    expect(track.msUntilStatusChange(T0 + 120_000)).toBeNull();
  });

  it('never calls a 10-minute-old fix live just because it arrived now', () => {
    const track = new VehicleTrack({ staleAfter: 30 });
    track.push(fix(0, 0, 0), T0 + 600_000);
    expect(track.status(T0 + 600_000)).toBe('offline');
  });

  it('is not kept alive by rejected updates', () => {
    const track = new VehicleTrack({ staleAfter: 30 });
    track.push(fix(0, 0, 0), T0);
    track.push(fix(0, 0, 0), T0 + 40_000);
    expect(track.status(T0 + 40_000)).toBe('delayed');
  });

  it('survives a fix stamped in the future', () => {
    const track = new VehicleTrack({ staleAfter: 30 });
    track.push(fix(0, 0, 86_400), T0);
    expect(track.status(T0 + 31_000)).toBe('delayed');
    expect(track.push(fix(10, 0, 32), T0 + 32_000).accepted).toBe(true);
  });

  it('corrects a known clock offset', () => {
    const track = new VehicleTrack({ staleAfter: 30, clockOffset: -300_000 });
    track.push(fix(0, 0, 0), T0 + 300_000);
    expect(track.status(T0 + 300_000)).toBe('live');
  });

  it('reads every common timestamp format', () => {
    expect(toMillis(T0)).toBe(T0);
    expect(toMillis(T0 / 1000)).toBe(T0);
    expect(toMillis(new Date(T0))).toBe(T0);
    expect(toMillis(new Date(T0).toISOString())).toBe(T0);
    expect(toMillis({ toMillis: () => T0 })).toBe(T0);
    expect(toMillis('nonsense')).toBeUndefined();
  });
});
