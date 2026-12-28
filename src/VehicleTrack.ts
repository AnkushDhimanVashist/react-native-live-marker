import {
  angleDelta,
  bearing,
  distance,
  isValidCoordinate,
  normalizeAngle,
  type LatLng,
} from './geo';
import { Polyline } from './polyline';

export type Timestamp = number | string | Date | { toMillis(): number };

export interface PositionUpdate extends LatLng {
  /**
   * When the GPS fix was taken (not when it was sent or received). Epoch
   * milliseconds or seconds, an ISO string, a Date, or a Firestore Timestamp.
   * Without it, the time of receipt is used.
   */
  timestamp?: Timestamp | null;
  /** Degrees clockwise from north. Negative means unknown, as on iOS. */
  heading?: number | null;
  /** Metres per second. Negative means unknown. */
  speed?: number | null;
  /** Radius of uncertainty in metres. */
  accuracy?: number | null;
}

export type LiveStatus = 'live' | 'delayed' | 'offline';

export type RejectReason =
  /** Missing or impossible coordinates, including 0,0. */
  | 'invalid'
  /** The same fix was delivered again. */
  | 'duplicate'
  /** Older than the fix already shown. */
  | 'out-of-order'
  /** Accuracy radius larger than `maxAccuracy`. */
  | 'inaccurate'
  /** Too far away to have been reached. Accepted if the next fix agrees with it. */
  | 'jump';

export type PushResult = { accepted: true } | { accepted: false; reason: RejectReason };

export interface TrackOptions {
  /** Seconds after which a fix is no longer "live". Default 30. */
  staleAfter?: number;
  /** Seconds after which the vehicle is "offline". Default 4 x staleAfter. */
  offlineAfter?: number;
  /** Fastest believable speed in m/s, used to catch GPS jumps. Default 70 (250 km/h). */
  maxSpeed?: number;
  /** Ignore fixes less accurate than this many metres. Default 100. */
  maxAccuracy?: number;
  /** Follow the route while within this many metres of it. Default 40. */
  routeTolerance?: number;
  /** Move instantly instead of gliding when further than this many metres. Default 1000. */
  snapDistance?: number;
  /** Ignore movement shorter than this many metres when working out heading. Default 5. */
  minTurnDistance?: number;
  /** Longest glide between two fixes, in ms. Default 15000. */
  maxDuration?: number;
  /** Server clock minus device clock in ms, if you know it. Default 0. */
  clockOffset?: number;
}

export interface TrackSample extends LatLng {
  heading: number;
  /** False once the marker has reached the latest fix and finished turning. */
  moving: boolean;
}

interface Fix extends LatLng {
  /** Fix time on the device clock, never in the future. */
  time: number;
  /** Whether `time` came from the update, so equal times mean the same fix. */
  timed: boolean;
  accuracy: number;
  accuracyKnown: boolean;
  heading: number | undefined;
  speed: number | undefined;
}

const FIRST_DURATION = 1000;
const MIN_DURATION = 300;
/** Updates closer together than this are a burst after a reconnect, not a cadence. */
const BURST_MS = 200;
/** How many gaps between updates to judge the usual pace by. */
const GAP_COUNT = 5;
/** Fix times further ahead than this are a clock problem, not a real time. */
const FUTURE_TOLERANCE = 10_000;
const UNKNOWN_ACCURACY = 20;
/** GPS noise can put a slow vehicle slightly behind itself on the route. */
const BACKTRACK_TOLERANCE = 15;
/** A vehicle reporting no speed only turns if it still has this far to glide. */
const STOPPED_TURN_DISTANCE = 20;
const TURN_TIME_CONSTANT = 200;
const LOOK_AHEAD = 5;

export function toMillis(timestamp: Timestamp | null | undefined): number | undefined {
  if (timestamp == null) return undefined;
  let ms: number;
  if (typeof timestamp === 'number') ms = timestamp;
  else if (typeof timestamp === 'string') ms = Date.parse(timestamp);
  else if (timestamp instanceof Date) ms = timestamp.getTime();
  else ms = timestamp.toMillis();
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  // Below 1e11, milliseconds would mean 1973 or earlier, so it must be seconds.
  return ms < 1e11 ? ms * 1000 : ms;
}

const known = (value: number | null | undefined): number | undefined =>
  value != null && Number.isFinite(value) && value >= 0 ? value : undefined;

/**
 * Turns irregular GPS fixes into a continuous position, heading and status.
 *
 * It has no timers and no React Native dependency: you pass the time in, so it
 * works with any map library and is straightforward to test.
 */
export class VehicleTrack {
  private options: TrackOptions;
  private route: Polyline | null = null;

  private last: Fix | null = null;
  private suspect: Fix | null = null;
  private lastArrival: number | null = null;
  /** The last few gaps between updates, oldest first. */
  private gaps: number[] = [];

  private path: Polyline | null = null;
  private pathStart = 0;
  private pathDuration = 0;
  /** Whether the current path is long enough to say which way the vehicle faces. */
  private pathTurns = false;
  /** Position along the route at the start and end of the current path. */
  private routeSpan: { from: number; to: number } | null = null;

  private heading = 0;
  private targetHeading = 0;
  private headingAnchor: LatLng | null = null;
  private lastSampleAt = 0;

  constructor(options: TrackOptions = {}) {
    this.options = options;
  }

  setOptions(options: TrackOptions): void {
    this.options = options;
  }

  /** Takes effect from the next fix. */
  setRoute(route: readonly LatLng[] | null | undefined): void {
    const line = route ? new Polyline(route) : null;
    this.route = line && line.points.length > 1 ? line : null;
    this.routeSpan = null;
  }

  push(update: PositionUpdate, now: number): PushResult {
    const { maxAccuracy = 100, maxSpeed = 70 } = this.options;
    if (!isValidCoordinate(update) || (update.latitude === 0 && update.longitude === 0)) {
      return { accepted: false, reason: 'invalid' };
    }

    const fix = this.toFix(update, now);
    const last = this.last;

    if (last) {
      const repeats = (other: Fix | null) =>
        other !== null && fix.timed && other.timed && fix.time === other.time;
      if (repeats(last) || repeats(this.suspect)) return { accepted: false, reason: 'duplicate' };
      if (fix.time < last.time) return { accepted: false, reason: 'out-of-order' };
      if (fix.accuracy > maxAccuracy) return { accepted: false, reason: 'inaccurate' };
    }

    let snap = last === null;
    if (last && !reachable(last, fix, maxSpeed)) {
      // One wild fix is noise. Two that agree mean the vehicle really is there.
      if (!this.suspect || !reachable(this.suspect, fix, maxSpeed)) {
        this.suspect = fix;
        return { accepted: false, reason: 'jump' };
      }
      snap = true;
    }

    this.suspect = null;
    this.moveTo(fix, now, snap);
    this.last = fix;
    return { accepted: true };
  }

  /** Where to draw the vehicle at `now`, or null before the first fix. */
  sample(now: number): TrackSample | null {
    const path = this.path;
    if (!path) return null;

    const progress = this.progress(now);
    const travelled = path.length * progress;
    const position = path.pointAt(travelled);

    if (this.pathTurns && path.length - travelled > 1) {
      this.targetHeading = bearing(position, path.pointAt(travelled + LOOK_AHEAD));
    }
    const elapsed = Math.max(0, now - this.lastSampleAt);
    this.lastSampleAt = now;
    const turn = angleDelta(this.heading, this.targetHeading);
    const remaining = turn * Math.exp(-elapsed / TURN_TIME_CONSTANT);
    const settled = Math.abs(remaining) < 0.5;
    this.heading = settled ? this.targetHeading : normalizeAngle(this.targetHeading - remaining);

    return {
      latitude: position.latitude,
      longitude: position.longitude,
      heading: this.heading,
      moving: progress < 1 || !settled,
    };
  }

  /** Time of the latest accepted fix on the device clock, or null. */
  get lastFixAt(): number | null {
    return this.last?.time ?? null;
  }

  /** Based on the age of the fix itself, never on whether a connection is open. */
  status(now: number): LiveStatus {
    if (!this.last) return 'offline';
    const age = now - this.last.time;
    if (age < this.staleMs) return 'live';
    return age < this.offlineMs ? 'delayed' : 'offline';
  }

  /** Milliseconds until the status changes if nothing else arrives, or null if it won't. */
  msUntilStatusChange(now: number): number | null {
    if (!this.last) return null;
    const age = now - this.last.time;
    if (age < this.staleMs) return this.staleMs - age;
    return age < this.offlineMs ? this.offlineMs - age : null;
  }

  private get staleMs(): number {
    return (this.options.staleAfter ?? 30) * 1000;
  }

  private get offlineMs(): number {
    const { offlineAfter } = this.options;
    return offlineAfter === undefined
      ? this.staleMs * 4
      : Math.max(offlineAfter * 1000, this.staleMs);
  }

  /** How far the vehicle must move before GPS noise can't explain it. */
  private turnDistance(fix: Fix): number {
    const { minTurnDistance = 5 } = this.options;
    const noise = fix.accuracyKnown ? fix.accuracy / 2 : 0;
    return Math.max(minTurnDistance, noise, isStopped(fix) ? STOPPED_TURN_DISTANCE : 0);
  }

  private toFix(update: PositionUpdate, now: number): Fix {
    const reported = toMillis(update.timestamp);
    const time = reported === undefined ? now : reported - (this.options.clockOffset ?? 0);
    // A fix from the future would look live for too long and make every later
    // fix look out of order, so fall back to the time it arrived.
    const wrongClock = time > now + FUTURE_TOLERANCE;
    return {
      latitude: update.latitude,
      longitude: update.longitude,
      time: wrongClock ? now : time,
      timed: reported !== undefined && !wrongClock,
      accuracy: known(update.accuracy) ?? UNKNOWN_ACCURACY,
      accuracyKnown: known(update.accuracy) !== undefined,
      heading: known(update.heading),
      speed: known(update.speed),
    };
  }

  private progress(now: number): number {
    if (this.pathDuration <= 0) return 1;
    return Math.max(0, Math.min(1, (now - this.pathStart) / this.pathDuration));
  }

  private moveTo(fix: Fix, now: number, forceSnap: boolean): void {
    const { snapDistance = 1000, routeTolerance = 40 } = this.options;
    const from = this.sample(now);
    const snap = forceSnap || from === null || distance(from, fix) > snapDistance;
    const duration = this.nextDuration(now);

    const span = this.routeSpan;
    const shownAlong = span ? span.from + (span.to - span.from) * this.progress(now) : undefined;
    const facing = fix.speed === undefined || fix.speed > 1 ? fix.heading : undefined;

    const start =
      this.route && from
        ? this.route.project(from, routeTolerance, { along: shownAlong, travelled: 0 })
        : null;
    const end = this.route
      ? this.route.project(fix, routeTolerance, {
          along: snap ? undefined : start?.along,
          travelled: from ? distance(from, fix) : 0,
          heading: facing,
        })
      : null;
    const target = end?.point ?? fix;

    if (snap || !from) {
      this.path = new Polyline([target]);
      this.pathDuration = 0;
      this.pathTurns = false;
      this.routeSpan = end ? { from: end.along, to: end.along } : null;
      const reported = fix.heading ?? this.routeHeading(end?.along);
      if (reported !== undefined) this.heading = this.targetHeading = reported;
      this.headingAnchor = target;
      this.pathStart = this.lastSampleAt = now;
      return;
    }

    let points: LatLng[] = [from, target];
    this.routeSpan = end ? { from: end.along, to: end.along } : null;
    if (this.route && start && end) {
      const moved = this.route.travel(start.along, end.along);
      const direct = distance(from, fix);
      if (moved < 0 && moved > -BACKTRACK_TOLERANCE) {
        points = [from];
        this.routeSpan = { from: start.along, to: start.along };
      } else if (Math.abs(moved) <= Math.max(direct * 3, direct + 100)) {
        points = [from, ...this.route.verticesAlong(start.along, moved), target];
        this.routeSpan = { from: start.along, to: start.along + moved };
      }
      // Otherwise the route goes a long way round between the two points, so the
      // vehicle must have taken another road.
    }

    this.path = new Polyline(points);
    this.pathStart = now;
    this.pathDuration = duration;
    const turnDistance = this.turnDistance(fix);
    this.pathTurns = this.path.length >= turnDistance;
    this.updateHeadingForShortMove(fix, points[points.length - 1]!, turnDistance);
  }

  /** Slow movers cover less than the turn distance per fix, so add several fixes up. */
  private updateHeadingForShortMove(fix: Fix, target: LatLng, turnDistance: number): void {
    if (this.pathTurns) {
      this.headingAnchor = target;
      return;
    }
    if (isStopped(fix)) return;
    const anchor = this.headingAnchor;
    if (!anchor || distance(anchor, target) < turnDistance) return;
    this.targetHeading = bearing(anchor, target);
    this.headingAnchor = target;
  }

  private routeHeading(along: number | undefined): number | undefined {
    if (!this.route || along === undefined) return undefined;
    const at = Math.min(along, this.route.length - 1);
    return bearing(this.route.pointAt(at), this.route.pointAt(at + LOOK_AHEAD));
  }

  /**
   * Glide for slightly longer than the usual gap between updates, so the marker
   * is still moving when the next one lands instead of stopping and starting.
   */
  private nextDuration(now: number): number {
    const { maxDuration = 15_000 } = this.options;
    const gap = this.lastArrival === null ? null : now - this.lastArrival;
    this.lastArrival = now;
    if (gap !== null && gap >= BURST_MS) this.gaps = [...this.gaps, gap].slice(-GAP_COUNT);
    // The median adapts within a few updates and shrugs off one long silence. Of
    // two gaps it takes the longer, as apps often start with a saved position
    // and a live one in quick succession.
    const sorted = [...this.gaps].sort((a, b) => a - b);
    const usual = sorted[Math.floor(sorted.length / 2)];
    const wanted = usual === undefined ? FIRST_DURATION : usual * 1.1;
    return Math.max(MIN_DURATION, Math.min(maxDuration, wanted));
  }
}

function isStopped(fix: Fix): boolean {
  return fix.speed !== undefined && fix.speed < 0.5;
}

function reachable(from: Fix, to: Fix, maxSpeed: number): boolean {
  const seconds = Math.max(1, Math.abs(to.time - from.time) / 1000);
  return distance(from, to) <= maxSpeed * seconds + from.accuracy + to.accuracy;
}
