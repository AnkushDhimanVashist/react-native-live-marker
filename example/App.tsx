import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import MapView, { Circle, Polyline } from 'react-native-maps';
import { LiveMarker, useFollowCamera, type LiveStatus } from 'react-native-live-marker';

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

  return (
    <View style={styles.fill}>
      <MapView
        ref={map}
        style={styles.fill}
        rotateEnabled={false}
        initialRegion={{ ...ROUTE[0]!, latitudeDelta: 0.008, longitudeDelta: 0.008 }}
        {...follow.mapProps}
      >
        <Polyline coordinates={ROUTE} strokeWidth={5} strokeColor="#1a73e866" />
        {bus.position && (
          <Circle center={bus.position} radius={6} fillColor="#d93025" strokeColor="white" />
        )}
        <LiveMarker
          position={bus.position}
          route={useRoute ? ROUTE : null}
          // Short so you can watch it change. Use about 30 in a real app.
          staleAfter={8}
          offlineAfter={16}
          onMove={follow.onMove}
          onStatusChange={setStatus}
          onReject={(reason) => setMessage(`Ignored an update: ${reason}`)}
        />
      </MapView>

      <View style={styles.header}>
        <Text style={[styles.status, { color: STATUS_COLOR[status] }]}>Bus is {status}</Text>
        <Text style={styles.detail}>{message || 'The red dot is the raw GPS position.'}</Text>
      </View>

      <View style={styles.footer}>
        {!follow.following && <Button label="Follow bus" onPress={follow.recenter} />}
        <Button label={bus.signal ? 'Lose signal' : 'Restore signal'} onPress={bus.toggleSignal} />
        <Button label="GPS jump" onPress={bus.sendJump} />
        <Button label="Old update" onPress={bus.sendOldFix} />
        <Button
          label={useRoute ? 'Ignore route' : 'Use route'}
          onPress={() => setUseRoute((on) => !on)}
        />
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
