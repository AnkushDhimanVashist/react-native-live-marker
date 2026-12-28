import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { AppState, Platform, View } from 'react-native';
import { Marker, type MapMarker } from 'react-native-maps';

import { DefaultVehicle } from './DefaultVehicle';
import { angleDelta, normalizeAngle, type LatLng } from './geo';
import {
  VehicleTrack,
  toMillis,
  type LiveStatus,
  type PositionUpdate,
  type PushResult,
  type RejectReason,
  type TrackOptions,
  type TrackSample,
} from './VehicleTrack';

type MarkerProps = Omit<
  ComponentProps<typeof Marker>,
  'coordinate' | 'rotation' | 'children' | 'ref' | 'draggable'
>;

export interface LiveMarkerProps extends MarkerProps, TrackOptions {
  /** Latest update from any source. Nothing is drawn until the first valid one. */
  position?: PositionUpdate | null;
  /** The road the vehicle is expected to follow. */
  route?: readonly LatLng[] | null;
  /** Your own vehicle, drawn pointing north (up). Replaces the default arrow. */
  children?: ReactNode | ((state: { status: LiveStatus }) => ReactNode);
  /** Pass the same value as MapView's `provider`. iOS needs it to rotate correctly. */
  provider?: 'google' | null;
  /**
   * Current map rotation in degrees. Only needed for Apple Maps when users can
   * rotate the map.
   */
  mapHeading?: number;
  /** Frame rate limit. Lower it when showing many vehicles. Default 60. */
  maxFps?: number;
  /** Called when the status changes, and once with the initial status. */
  onStatusChange?: (status: LiveStatus, details: { lastFixAt: number | null }) => void;
  /** Called for each animated frame. Pass `useFollowCamera().onMove` here. */
  onMove?: (sample: TrackSample) => void;
  /** Called when an update is ignored, with the reason. Useful for logging. */
  onReject?: (reason: RejectReason, update: PositionUpdate) => void;
}

export interface LiveMarkerRef {
  /** Feed an update directly, without re-rendering the parent. */
  push(update: PositionUpdate): PushResult;
  /** The underlying react-native-maps marker, for callouts. */
  getMarker(): MapMarker | null;
}

/** Re-rendering for less than this is invisible. */
const MIN_ROTATION_STEP = 1;
/** Long enough for an icon image to load before the marker is frozen as a bitmap. */
const REDRAW_MS = 1000;

export const LiveMarker = forwardRef<LiveMarkerRef, LiveMarkerProps>(function LiveMarker(
  props,
  ref,
) {
  const {
    position,
    route,
    children,
    provider,
    mapHeading = 0,
    maxFps,
    onStatusChange,
    onMove,
    onReject,
    staleAfter,
    offlineAfter,
    maxSpeed,
    maxAccuracy,
    routeTolerance,
    snapDistance,
    minTurnDistance,
    maxDuration,
    clockOffset,
    tracksViewChanges,
    ...markerProps
  } = props;

  const [track] = useState(() => new VehicleTrack());
  const marker = useRef<MapMarker>(null);
  const [drawn, setDrawn] = useState<TrackSample | null>(null);
  const [status, setStatus] = useState<LiveStatus>('offline');

  // The frame loop and timers outlive a render, so they read the latest props here.
  const latest = useRef({ maxFps, onMove, onReject });
  latest.current = { maxFps, onMove, onReject };
  const current = useRef<TrackSample | null>(null);
  const drawnHeading = useRef<number | null>(null);
  const frame = useRef<number | null>(null);
  const lastFrameAt = useRef(0);

  track.setOptions({
    staleAfter,
    offlineAfter,
    maxSpeed,
    maxAccuracy,
    routeTolerance,
    snapDistance,
    minTurnDistance,
    maxDuration,
    clockOffset,
  });

  const draw = useCallback(() => {
    const sample = track.sample(Date.now());
    if (!sample) return false;
    current.current = sample;
    const shown = drawnHeading.current;
    if (shown === null || Math.abs(angleDelta(shown, sample.heading)) >= MIN_ROTATION_STEP) {
      drawnHeading.current = sample.heading;
      setDrawn(sample);
    }
    // Position changes every frame, so it bypasses React. It also avoids the
    // native animateMarkerToCoordinate, which on Apple Maps rounds durations
    // down to whole seconds.
    marker.current?.setCoordinates(sample);
    latest.current.onMove?.(sample);
    return sample.moving;
  }, [track]);

  const startLoop = useCallback(() => {
    if (frame.current !== null) return;
    const tick = () => {
      const now = Date.now();
      const { maxFps: limit = 60 } = latest.current;
      // The 2 ms allows for frames arriving slightly early.
      const due = Math.abs(now - lastFrameAt.current) >= 1000 / limit - 2;
      if (due) lastFrameAt.current = now;
      const moving = due ? draw() : true;
      frame.current = moving ? requestAnimationFrame(tick) : null;
    };
    frame.current = requestAnimationFrame(tick);
  }, [draw]);

  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkStatus = useCallback(() => {
    if (statusTimer.current !== null) clearTimeout(statusTimer.current);
    const now = Date.now();
    setStatus(track.status(now));
    const wait = track.msUntilStatusChange(now);
    // Long timers are capped because setTimeout overflows after 24.8 days.
    statusTimer.current =
      wait === null ? null : setTimeout(checkStatus, Math.min(wait, 86_400_000));
  }, [track]);

  const push = useCallback(
    (update: PositionUpdate): PushResult => {
      const result = track.push(update, Date.now());
      if (result.accepted) {
        // Draw now so the first fix, or a snap, does not wait for a frame.
        if (draw()) startLoop();
        checkStatus();
      } else {
        latest.current.onReject?.(result.reason, update);
      }
      return result;
    },
    [track, draw, startLoop, checkStatus],
  );

  useImperativeHandle(ref, () => ({ push, getMarker: () => marker.current }), [push]);

  // The route goes in before the position, so a fix delivered in the same
  // render already follows it.
  const previousRoute = useRef<LiveMarkerProps['route']>(null);
  useEffect(() => {
    if (sameRoute(previousRoute.current, route)) return;
    previousRoute.current = route;
    track.setRoute(route);
  }, [track, route]);

  // Compared by value: a parent re-rendering with an equal inline object is not
  // a new GPS fix and must not make an old position look live.
  const positionKey = position
    ? [
        position.latitude,
        position.longitude,
        position.timestamp == null ? '' : toMillis(position.timestamp),
      ].join()
    : null;
  const latestPosition = useRef(position);
  latestPosition.current = position;
  const pushedKey = useRef<string | null>(null);
  useEffect(() => {
    if (positionKey === pushedKey.current) return;
    pushedKey.current = positionKey;
    if (latestPosition.current) push(latestPosition.current);
  }, [positionKey, push]);

  useEffect(checkStatus, [checkStatus, staleAfter, offlineAfter]);

  useEffect(() => {
    // Timers and frames pause in the background, so catch up on return.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      checkStatus();
      if (draw()) startLoop();
    });
    if (draw()) startLoop();
    return () => {
      subscription.remove();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      if (statusTimer.current !== null) clearTimeout(statusTimer.current);
      frame.current = null;
      statusTimer.current = null;
    };
  }, [checkStatus, draw, startLoop]);

  const statusCallback = useRef(onStatusChange);
  statusCallback.current = onStatusChange;
  useEffect(() => {
    statusCallback.current?.(status, { lastFixAt: track.lastFixAt });
  }, [status, track]);

  // Google Maps shows custom markers as a bitmap. Redrawing it all the time is
  // slow, so only do that briefly after the contents may have changed.
  const [redrawing, setRedrawing] = useState(true);
  const visible = drawn !== null;
  useEffect(() => {
    setRedrawing(true);
    const timer = setTimeout(() => setRedrawing(false), REDRAW_MS);
    return () => clearTimeout(timer);
  }, [status, visible]);

  if (!drawn) return null;

  const content =
    typeof children === 'function'
      ? children({ status })
      : (children ?? (markerProps.image || markerProps.icon ? null : <DefaultVehicle status={status} />));

  // Apple Maps has no marker rotation, so the contents are rotated instead.
  // Google Maps rotates the marker itself, flat on the map.
  const rotatesNatively = Platform.OS !== 'ios' || provider === 'google';

  return (
    <Marker
      anchor={CENTER}
      flat
      {...markerProps}
      ref={marker}
      coordinate={current.current ?? drawn}
      rotation={rotatesNatively ? drawn.heading : 0}
      tracksViewChanges={tracksViewChanges ?? redrawing}
    >
      {rotatesNatively || content === null ? (
        content
      ) : (
        <View
          style={{ transform: [{ rotate: `${normalizeAngle(drawn.heading - mapHeading)}deg` }] }}
        >
          {content}
        </View>
      )}
    </Marker>
  );
});

const CENTER = { x: 0.5, y: 0.5 };

function sameRoute(a: LiveMarkerProps['route'], b: LiveMarkerProps['route']): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((p, i) => p.latitude === b[i]!.latitude && p.longitude === b[i]!.longitude);
}
