import { useCallback, useEffect, useRef, useState } from 'react';
import type { LatLng, PositionUpdate } from 'react-native-live-marker';

// A loop through downtown Chicago.
export const ROUTE: LatLng[] = [
  { latitude: 41.88445, longitude: -87.63385 },
  { latitude: 41.88462, longitude: -87.62785 },
  { latitude: 41.87815, longitude: -87.62765 },
  { latitude: 41.878, longitude: -87.63365 },
  { latitude: 41.88445, longitude: -87.63385 },
];

export const UPDATE_MS = 4000;
const SPEED = 14; // m/s
const NOISE = 6; // metres
const METRES_PER_DEGREE = 111_195;
const LNG_SCALE = Math.cos((ROUTE[0]!.latitude * Math.PI) / 180);

const legs = ROUTE.slice(1).map((b, i) => {
  const a = ROUTE[i]!;
  const dy = (b.latitude - a.latitude) * METRES_PER_DEGREE;
  const dx = (b.longitude - a.longitude) * METRES_PER_DEGREE * LNG_SCALE;
  return { a, b, length: Math.hypot(dx, dy) };
});
const LAP = legs.reduce((sum, leg) => sum + leg.length, 0);

export function fixAt(metres: number, timestamp: number): PositionUpdate {
  let left = metres % LAP;
  let leg = legs[0]!;
  for (leg of legs) {
    if (left <= leg.length) break;
    left -= leg.length;
  }
  const t = left / leg.length;
  const noise = () => ((Math.random() - 0.5) * 2 * NOISE) / METRES_PER_DEGREE;
  return {
    latitude: leg.a.latitude + (leg.b.latitude - leg.a.latitude) * t + noise(),
    longitude: leg.a.longitude + (leg.b.longitude - leg.a.longitude) * t + noise(),
    timestamp,
    speed: SPEED,
  };
}

/** Stands in for your socket: one noisy GPS fix every few seconds. */
export function useSimulatedBus() {
  const [position, setPosition] = useState<PositionUpdate | null>(null);
  const [signal, setSignal] = useState(true);
  const startedAt = useRef(Date.now()).current;

  const fix = useCallback(
    (time: number) => fixAt(((time - startedAt) / 1000) * SPEED + 150, time),
    [startedAt],
  );

  useEffect(() => {
    if (!signal) return;
    const send = () => setPosition(fix(Date.now()));
    send();
    const timer = setInterval(send, UPDATE_MS);
    return () => clearInterval(timer);
  }, [fix, signal]);

  return {
    position,
    signal,
    toggleSignal: () => setSignal((on) => !on),
    /** A single fix 3 km away. */
    sendJump: () => {
      const now = Date.now();
      const real = fix(now);
      setPosition({ ...real, latitude: real.latitude + 0.027 });
    },
    /** A fix from 20 seconds ago that was stuck in a queue. */
    sendOldFix: () => setPosition(fix(Date.now() - 20_000)),
  };
}
