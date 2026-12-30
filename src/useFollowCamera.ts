import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Platform, type GestureResponderEvent } from 'react-native';
import type MapView from 'react-native-maps';
import type { Camera } from 'react-native-maps';

import type { LatLng } from './geo';

export interface FollowCameraOptions {
  /** Follow from the start. Default true. */
  initiallyFollowing?: boolean;
  /** Extra camera settings applied by `recenter`, such as `{ zoom: 16 }`. */
  recenterCamera?: Partial<Omit<Camera, 'center'>>;
}

export interface FollowCamera {
  following: boolean;
  /** Pass to `<LiveMarker onMove>`. */
  onMove: (position: LatLng) => void;
  /** Go back to the vehicle and follow it again. */
  recenter: () => void;
  /** Stop following. Dragging the map does this for you. */
  stop: () => void;
  /** Spread onto `<MapView>`. */
  mapProps: {
    onMapReady: () => void;
    onPanDrag: () => void;
    onTouchStart: (event: GestureResponderEvent) => void;
    onTouchEnd: (event: GestureResponderEvent) => void;
    onTouchCancel: (event: GestureResponderEvent) => void;
  };
}

/** How long a catch-up takes: the first move, after a pinch, or on recenter. */
const CATCH_UP_MS = 500;
/**
 * Apple Maps drops the user's drag or pinch if the camera jumps on every frame.
 * Short animated moves at this spacing look just as smooth and leave touch alone.
 */
const IOS_STEP_MS = 100;
/** What is left of a gap after this long is about a third. */
const EASE_MS = 150;
/** About a centimetre, in degrees. */
const CLOSE_ENOUGH = 1e-7;

/** Keeps the map centred on a vehicle until the user drags the map away. */
export function useFollowCamera(
  map: RefObject<MapView | null>,
  { initiallyFollowing = true, recenterCamera }: FollowCameraOptions = {},
): FollowCamera {
  const [following, setFollowing] = useState(initiallyFollowing);
  // Frames arrive faster than renders, so the live values are kept in a ref.
  const state = useRef({
    following: initiallyFollowing,
    ready: false,
    touches: 0,
    /** The camera is not on the vehicle, so go there smoothly first. */
    behind: true,
    /** When the current animated move ends. */
    busyUntil: 0,
    /** Where the last animated move is heading. */
    target: null as LatLng | null,
    /** From the vehicle to the camera, in degrees. */
    gap: { latitude: 0, longitude: 0 },
    movedAt: 0,
    vehicle: null as LatLng | null,
    timer: null as ReturnType<typeof setTimeout> | null,
  }).current;
  const camera = useRef(recenterCamera);
  camera.current = recenterCamera;

  const follow = useCallback(
    (value: boolean) => {
      state.following = value;
      setFollowing(value);
    },
    [state],
  );

  const catchUp = useCallback(
    (settings?: Partial<Camera>) => {
      const { vehicle } = state;
      if (!vehicle) return;
      const now = Date.now();
      state.behind = false;
      state.busyUntil = now + CATCH_UP_MS;
      state.movedAt = state.busyUntil;
      state.target = vehicle;
      map.current?.animateCamera({ ...settings, center: vehicle }, { duration: CATCH_UP_MS });
    },
    [map, state],
  );

  const center = useCallback(() => {
    const { vehicle } = state;
    // Moving the camera under the user's fingers would fight their gesture.
    if (!vehicle || !state.ready || !state.following || state.touches > 0) return;
    if (state.behind) return catchUp();
    // Call again later, in case this was the vehicle's last movement.
    const again = (ms: number) => {
      state.timer ??= setTimeout(() => {
        state.timer = null;
        center();
      }, ms);
    };
    const now = Date.now();
    if (now < state.busyUntil) return again(state.busyUntil - now);

    if (Platform.OS === 'ios') {
      state.busyUntil = now + IOS_STEP_MS;
      const { target } = state;
      if (target?.latitude === vehicle.latitude && target.longitude === vehicle.longitude) return;
      state.target = vehicle;
      map.current?.animateCamera({ center: vehicle }, { duration: IOS_STEP_MS });
      return;
    }

    // The vehicle moved on during the catch-up, so close that gap gradually.
    if (state.target) {
      state.gap = {
        latitude: state.target.latitude - vehicle.latitude,
        longitude: state.target.longitude - vehicle.longitude,
      };
      state.target = null;
    }
    const left = Math.exp((state.movedAt - now) / EASE_MS);
    state.movedAt = now;
    state.gap.latitude *= left;
    state.gap.longitude *= left;
    if (Math.abs(state.gap.latitude) + Math.abs(state.gap.longitude) < CLOSE_ENOUGH) {
      state.gap = { latitude: 0, longitude: 0 };
    } else {
      again(EASE_MS / 10);
    }
    map.current?.setCamera({
      center: {
        latitude: vehicle.latitude + state.gap.latitude,
        longitude: vehicle.longitude + state.gap.longitude,
      },
    });
  }, [catchUp, map, state]);

  useEffect(
    () => () => {
      if (state.timer !== null) clearTimeout(state.timer);
      state.timer = null;
    },
    [state],
  );

  const onMove = useCallback(
    ({ latitude, longitude }: LatLng) => {
      state.vehicle = { latitude, longitude };
      center();
    },
    [center, state],
  );

  const stop = useCallback(() => follow(false), [follow]);

  const recenter = useCallback(() => {
    follow(true);
    if (!state.vehicle) return;
    catchUp(camera.current);
  }, [catchUp, follow, state]);

  const mapProps = useMemo(() => {
    const countTouches = (event: GestureResponderEvent) => {
      state.touches = event.nativeEvent.touches.length;
      state.behind = true;
      // Catch up after a pinch, even if the vehicle is standing still.
      center();
    };
    return {
      onMapReady: () => {
        state.ready = true;
        center();
      },
      // Two fingers are zooming or rotating, which should not stop following.
      onPanDrag: () => {
        if (state.following && state.touches < 2) follow(false);
      },
      onTouchStart: countTouches,
      onTouchEnd: countTouches,
      onTouchCancel: () => {
        state.touches = 0;
        state.behind = true;
        center();
      },
    };
  }, [center, follow, state]);

  return { following, onMove, recenter, stop, mapProps };
}
