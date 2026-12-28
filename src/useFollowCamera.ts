import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { GestureResponderEvent } from 'react-native';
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

const FOLLOW_INTERVAL_MS = 1000;
/** Shorter than the interval, as Google Maps loads new tiles while the camera rests. */
const FOLLOW_MOVE_MS = 400;
const RECENTER_MS = 500;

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
    nextMoveAt: 0,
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

  // Recentring on every frame looks smoother but breaks dragging: on Apple Maps
  // a camera change that lands just after a finger does cancels the gesture. An
  // occasional animated move leaves the map free to respond to touches.
  const center = useCallback(() => {
    const { vehicle } = state;
    // Moving the camera under the user's fingers would fight a pinch zoom.
    if (!vehicle || !state.ready || !state.following || state.touches > 0) return;
    const now = Date.now();
    if (now < state.nextMoveAt) {
      // Try again later, in case this was the vehicle's last movement.
      state.timer ??= setTimeout(() => {
        state.timer = null;
        center();
      }, state.nextMoveAt - now);
      return;
    }
    state.nextMoveAt = now + FOLLOW_INTERVAL_MS;
    map.current?.animateCamera({ center: vehicle }, { duration: FOLLOW_MOVE_MS });
  }, [map, state]);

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
    state.nextMoveAt = Date.now() + RECENTER_MS;
    map.current?.animateCamera(
      { ...camera.current, center: state.vehicle },
      { duration: RECENTER_MS },
    );
  }, [follow, map, state]);

  const mapProps = useMemo(() => {
    const countTouches = (event: GestureResponderEvent) => {
      state.touches = event.nativeEvent.touches.length;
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
      },
    };
  }, [center, follow, state]);

  return { following, onMove, recenter, stop, mapProps };
}
