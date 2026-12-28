import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import MapView, { Circle, Polyline } from 'react-native-maps';
import { LiveMarker, useFollowCamera, type LiveStatus } from 'react-native-live-marker';

import { useMyLocation } from './useMyLocation';
import { ROUTE, useSimulatedBus } from './useSimulatedBus';

const STATUS_COLOR: Record<LiveStatus, string> = {
  live: '#188038',
  delayed: '#b06000',
  offline: '#5f6368',
};

export default function App() {
  const map = useRef<MapView>(null);
  const bus = useSimulatedBus();
  const follow = useFollowCamera(map);
  const [status, setStatus] = useState<LiveStatus>('offline');
  const [message, setMessage] = useState('');
  const [useRoute, setUseRoute] = useState(true);
  const [realGps, setRealGps] = useState(false);
  const [everyMs, setEveryMs] = useState(1000);
  const [ignored, setIgnored] = useState(0);
  const phone = useMyLocation(realGps, everyMs);

  const position = realGps ? phone.position : bus.position;

  const switchSource = () => {
    setRealGps((on) => !on);
    setMessage('');
    setIgnored(0);
    follow.recenter();
  };

  const title = realGps
    ? phone.position
      ? `Your location is ${status}`
      : 'Waiting for GPS'
    : `Bus is ${status}`;
  const accuracy = phone.position?.accuracy;
  const detail = realGps
    ? phone.error ||
      [
        accuracy != null && `Accurate to ${Math.round(accuracy)} m`,
        `${phone.updates} updates`,
        `${ignored} ignored`,
      ]
        .filter(Boolean)
        .join(', ')
    : message || 'The red dot is the raw GPS position.';

  return (
    <View style={styles.fill}>
      <MapView
        ref={map}
        style={styles.fill}
        rotateEnabled={false}
        initialRegion={{ ...ROUTE[0]!, latitudeDelta: 0.008, longitudeDelta: 0.008 }}
        {...follow.mapProps}
      >
        {!realGps && <Polyline coordinates={ROUTE} strokeWidth={5} strokeColor="#1a73e866" />}
        {position && (
          <Circle center={position} radius={6} fillColor="#d93025" strokeColor="white" />
        )}
        <LiveMarker
          // Start afresh when switching, as the two are not the same vehicle.
          key={realGps ? 'phone' : 'bus'}
          position={position}
          route={useRoute && !realGps ? ROUTE : null}
          // Short so you can watch it change. Use about 30 in a real app.
          staleAfter={8}
          offlineAfter={16}
          onMove={follow.onMove}
          onStatusChange={setStatus}
          onReject={(reason) => {
            setMessage(`Ignored an update: ${reason}`);
            setIgnored((count) => count + 1);
          }}
        />
      </MapView>

      <View style={styles.header}>
        <Text style={[styles.status, { color: STATUS_COLOR[status] }]}>{title}</Text>
        <Text style={styles.detail}>{detail}</Text>
      </View>

      <View style={styles.footer}>
        {!follow.following && <Button label={realGps ? 'Follow me' : 'Follow bus'} onPress={follow.recenter} />}
        {realGps ? (
          <Button
            label={everyMs === 1000 ? 'Update every 5 s' : 'Update every 1 s'}
            onPress={() => setEveryMs((ms) => (ms === 1000 ? 5000 : 1000))}
          />
        ) : (
          <>
            <Button
              label={bus.signal ? 'Lose signal' : 'Restore signal'}
              onPress={bus.toggleSignal}
            />
            <Button label="GPS jump" onPress={bus.sendJump} />
            <Button label="Old update" onPress={bus.sendOldFix} />
            <Button
              label={useRoute ? 'Ignore route' : 'Use route'}
              onPress={() => setUseRoute((on) => !on)}
            />
          </>
        )}
        <Button label={realGps ? 'Use simulated bus' : 'Use my location'} onPress={switchSource} />
      </View>
      <StatusBar style="dark" />
    </View>
  );
}

function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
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
  status: { fontSize: 18, fontWeight: '600' },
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
  button: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: 'white',
  },
  pressed: { opacity: 0.6 },
  buttonText: { fontSize: 15, fontWeight: '500', color: '#202124' },
});
