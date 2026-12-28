import { StyleSheet, View } from 'react-native';
import type { LiveStatus } from './VehicleTrack';

const COLORS: Record<LiveStatus, string> = {
  live: '#1a73e8',
  delayed: '#e8860c',
  offline: '#80868b',
};

/** A dot with an arrow pointing north, coloured by status. */
export function DefaultVehicle({ status }: { status: LiveStatus }) {
  return (
    <View style={[styles.dot, { backgroundColor: COLORS[status] }]}>
      <View style={styles.arrow} />
    </View>
  );
}

const styles = StyleSheet.create({
  dot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 3,
    borderColor: 'white',
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrow: {
    width: 0,
    height: 0,
    marginBottom: 3,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderBottomWidth: 13,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: 'white',
  },
});
