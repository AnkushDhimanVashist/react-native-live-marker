import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import type { PositionUpdate } from 'react-native-live-marker';

/** The phone's own GPS, passing on at most one fix every `everyMs`. */
export function useMyLocation(enabled: boolean, everyMs: number) {
  const [position, setPosition] = useState<PositionUpdate | null>(null);
  const [updates, setUpdates] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!enabled) return;
    setPosition(null);
    setUpdates(0);
    setError('');
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let subscription: Location.LocationSubscription | undefined;
    let lastSentAt = -Infinity;

    const start = async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (stopped) return;
      if (!permission.granted) {
        setError('Allow location access in Settings to try this.');
        return;
      }
      const watch = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 1000,
          // A parked phone must keep reporting, or it would look offline.
          distanceInterval: 0,
        },
        ({ coords, timestamp }) => {
          // Fixes arrive slightly early or late, hence the 200 ms.
          if (stopped || timestamp - lastSentAt < everyMs - 200) return;
          lastSentAt = timestamp;
          const { latitude, longitude, accuracy, speed, heading } = coords;
          setPosition({ latitude, longitude, accuracy, speed, heading, timestamp });
          setUpdates((count) => count + 1);
          setError('');
        },
        (reason) => {
          if (!stopped) setError(reason);
        },
      );
      if (stopped) watch.remove();
      else subscription = watch;
    };
    start().catch((e: unknown) => {
      if (!stopped) setError(e instanceof Error ? e.message : String(e));
    });

    return () => {
      stopped = true;
      subscription?.remove();
    };
  }, [enabled, everyMs]);

  return { position, updates, error };
}
