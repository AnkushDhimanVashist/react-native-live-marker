import { memo, useEffect, useRef, useState } from 'react';
import { AppState, Image, Platform, StyleSheet, Text, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import MapView from 'react-native-maps';
import { LiveMarker, useFollowCamera, type PositionUpdate, type TrackSample } from 'react-native-live-marker';

import { Button } from './Button';
import { ROUTE, UPDATE_MS, fixAt } from './useSimulatedBus';

const COUNTS = [20, 50, 100];
const WINDOW_MS = 10_000;
const TEST_MS = 5 * 60_000;
/** Set EXPO_PUBLIC_REPORT_URL to also send each measurement to a computer. */
const REPORT_URL = process.env.EXPO_PUBLIC_REPORT_URL;

/** Many vehicles at once, some with an upright photo. For testing on real phones. */
export function ManyVehicles({ onBack }: { onBack: () => void }) {
  useKeepAwake();
  const map = useRef<MapView>(null);
  const follow = useFollowCamera(map);
  const [count, setCount] = useState(50);
  const speed = useFrameRate(count);

  return (
    <View style={styles.fill}>
      <MapView
        ref={map}
        style={styles.fill}
        rotateEnabled={false}
        initialRegion={{ ...ROUTE[0]!, latitudeDelta: 0.012, longitudeDelta: 0.012 }}
        {...follow.mapProps}
      >
        {Array.from({ length: count }, (_, i) => (
          <Vehicle key={i} index={i} onMove={i === 0 ? follow.onMove : undefined} />
        ))}
      </MapView>

      <View style={styles.header}>
        <Text style={styles.title}>
          {count} vehicles, {speed.now === null ? 'measuring' : `${speed.now} frames a second`}
        </Text>
        <Text style={styles.detail}>{speed.message}</Text>
      </View>

      <View style={styles.footer}>
        {!follow.following && <Button label="Follow" onPress={follow.recenter} />}
        <Button
          label={speed.testing ? 'Stop test' : 'Run 5-minute test'}
          onPress={speed.toggleTest}
        />
        {!speed.testing && (
          <Button
            label="Change number"
            onPress={() => setCount((n) => COUNTS[(COUNTS.indexOf(n) + 1) % COUNTS.length]!)}
          />
        )}
        <Button label="Back" onPress={onBack} />
      </View>
    </View>
  );
}

const Vehicle = memo(function Vehicle({
  index,
  onMove,
}: {
  index: number;
  onMove?: (sample: TrackSample) => void;
}) {
  const [position, setPosition] = useState<PositionUpdate | null>(null);
  const [loaded, setLoaded] = useState(false);
  // The first vehicle is the one the camera follows. Every fifth has a photo.
  const photo = index % 5 === 0;

  useEffect(() => {
    const startedAt = Date.now();
    const send = () => {
      const now = Date.now();
      const fix = fixAt(((now - startedAt) / 1000) * 14 + index * 97, now);
      // Spread the vehicles over nearby blocks.
      setPosition({
        ...fix,
        latitude: fix.latitude + ((index % 5) - 2) * 0.0013,
        longitude: fix.longitude + ((index % 7) - 3) * 0.0012,
      });
    };
    // Updates arrive at different times, as they would from real vehicles.
    let timer: ReturnType<typeof setInterval> | undefined;
    const first = setTimeout(() => {
      send();
      timer = setInterval(send, UPDATE_MS);
    }, (index * 137) % UPDATE_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [index]);

  if (!photo) return <LiveMarker position={position} />;
  return (
    <LiveMarker
      position={position}
      rotateIcon={false}
      onMove={onMove}
      tracksViewChanges={!loaded}
    >
      <Image
        source={require('./assets/icon.png')}
        style={[styles.photo, index === 0 && styles.followed]}
        onLoadEnd={() => setLoaded(true)}
      />
    </LiveMarker>
  );
});

/** Counts JavaScript frames, which is where the markers are moved. */
function useFrameRate(vehicles: number) {
  const [now, setNow] = useState<number | null>(null);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState('Drag and pinch the map to see if it stays smooth.');

  useEffect(() => {
    let frames = 0;
    let longest = 0;
    let windowAt = Date.now();
    let last = windowAt;
    const testAt = windowAt;
    const rates: number[] = [];
    let id = requestAnimationFrame(function tick() {
      const time = Date.now();
      frames += 1;
      longest = Math.max(longest, time - last);
      last = time;
      const length = testing ? WINDOW_MS : 2000;
      if (time - windowAt >= length) {
        const rate = Math.round((frames * 1000) / (time - windowAt));
        setNow(rate);
        if (testing) {
          rates.push(rate);
          const seconds = Math.round((time - testAt) / 1000);
          const done = time - testAt >= TEST_MS;
          const average = Math.round(rates.reduce((sum, r) => sum + r, 0) / rates.length);
          const summary = `average ${average}, lowest ${Math.min(...rates)}, first ${rates[0]}, last ${rate}`;
          report({ vehicles, seconds, rate, longest, done, summary });
          setMessage(done ? `Test finished: ${summary}` : `${seconds} s of 300: ${summary}`);
          if (done) setTesting(false);
        }
        frames = 0;
        longest = 0;
        windowAt = time;
      }
      id = requestAnimationFrame(tick);
    });
    // Frames stop in the background, which would count as a slow phone.
    const subscription = AppState.addEventListener('change', () => {
      frames = 0;
      longest = 0;
      windowAt = last = Date.now();
    });
    return () => {
      cancelAnimationFrame(id);
      subscription.remove();
    };
  }, [testing, vehicles]);

  return {
    now,
    testing,
    message,
    toggleTest: () => {
      setMessage(testing ? 'Test stopped.' : 'Test started. Keep the app open for 5 minutes.');
      setTesting(!testing);
    },
  };
}

function report(result: object) {
  if (!REPORT_URL) return;
  const body = JSON.stringify({ os: Platform.OS, version: Platform.Version, ...result });
  fetch(REPORT_URL, { method: 'POST', body }).catch(() => {});
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    position: 'absolute',
    top: 64,
    left: 16,
    right: 16,
    padding: 14,
    borderRadius: 12,
    backgroundColor: 'white',
  },
  title: { fontSize: 18, fontWeight: '600', color: '#202124' },
  detail: { marginTop: 2, fontSize: 14, color: '#3c4043' },
  footer: {
    position: 'absolute',
    bottom: 40,
    left: 16,
    right: 16,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  photo: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: 'white' },
  followed: { borderColor: '#d93025' },
});
