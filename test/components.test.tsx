import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppState, Platform } from 'react-native';
import type MapView from 'react-native-maps';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveMarker, useFollowCamera, type FollowCamera, type LiveMarkerRef } from '../src';
import { drawnAt } from './mocks/react-native-maps';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = Date.UTC(2026, 0, 1);
const here = (dLng = 0, seconds = 0) => ({
  latitude: 28.6,
  longitude: 77.2 + dLng,
  timestamp: T0 + seconds * 1000,
});

let tree: ReactTestRenderer;
const render = (element: React.ReactElement) =>
  act(() => {
    if (tree) tree.update(element);
    else tree = create(element);
  });
/** One act per frame, as React would otherwise merge every frame into one render. */
const advance = (ms: number) => {
  const step = ms <= 10_000 ? 16 : ms;
  for (let left = ms; left > 0; left -= step) act(() => vi.advanceTimersByTime(Math.min(step, left)));
};
const marker = () => tree.root.findByType('Marker' as never);

beforeEach(() => {
  vi.useFakeTimers({ now: T0, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  // Node has no frames. These run on the fake timers at about 60 fps.
  vi.stubGlobal('requestAnimationFrame', (tick: () => void) => setTimeout(tick, 16));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  drawnAt.mockClear();
  Platform.OS = 'ios';
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined as never;
  vi.useRealTimers();
});

describe('LiveMarker', () => {
  it('draws nothing until there is a position', () => {
    render(<LiveMarker position={null} />);
    expect(tree.toJSON()).toBeNull();
    render(<LiveMarker position={here()} />);
    expect(marker().props.coordinate).toMatchObject({ latitude: 28.6, longitude: 77.2 });
  });

  it('glides to a new position and then stops its frame loop', () => {
    render(<LiveMarker position={here()} />);
    advance(5000);
    render(<LiveMarker position={here(0.0005, 5)} />);
    advance(2000);
    const longitudes = drawnAt.mock.calls.map(([c]) => c.longitude);
    expect(longitudes.length).toBeGreaterThan(50);
    expect(longitudes.some((l) => l > 77.2001 && l < 77.2004)).toBe(true);
    advance(5000);
    expect(drawnAt.mock.lastCall![0].longitude).toBeCloseTo(77.2005, 6);
    const settled = drawnAt.mock.calls.length;
    advance(5000);
    expect(drawnAt.mock.calls.length).toBe(settled);
  });

  it('does not redraw the icon on every frame', () => {
    const Icon = vi.fn(() => null);
    const icon = () => <Icon />;
    render(<LiveMarker position={here()}>{icon}</LiveMarker>);
    advance(5000);
    Icon.mockClear();
    render(<LiveMarker position={here(0.0005, 5)}>{icon}</LiveMarker>);
    advance(3000);
    expect(Icon).not.toHaveBeenCalled();
  });

  it('respects maxFps', () => {
    render(<LiveMarker position={here()} maxFps={10} />);
    advance(5000);
    drawnAt.mockClear();
    render(<LiveMarker position={here(0.0005, 5)} maxFps={10} />);
    advance(1000);
    expect(drawnAt.mock.calls.length).toBeLessThanOrEqual(12);
    expect(drawnAt.mock.calls.length).toBeGreaterThan(6);
  });

  it('reports each status once as the position ages', () => {
    const onStatusChange = vi.fn();
    render(<LiveMarker position={here()} staleAfter={30} onStatusChange={onStatusChange} />);
    advance(29_900);
    expect(onStatusChange.mock.lastCall![0]).toBe('live');
    advance(200);
    expect(onStatusChange.mock.lastCall).toEqual(['delayed', { lastFixAt: T0 }]);
    advance(90_000);
    expect(onStatusChange.mock.lastCall![0]).toBe('offline');
    const calls = onStatusChange.mock.calls.length;
    advance(600_000);
    expect(onStatusChange.mock.calls.length).toBe(calls);
  });

  it('does not treat a parent re-render as a new fix', () => {
    const onStatusChange = vi.fn();
    // No timestamp, new object each time.
    const element = () => (
      <LiveMarker
        position={{ latitude: 28.6, longitude: 77.2 }}
        staleAfter={30}
        onStatusChange={onStatusChange}
      />
    );
    render(element());
    advance(20_000);
    render(element());
    advance(11_000);
    expect(onStatusChange.mock.lastCall![0]).toBe('delayed');
  });

  it('rechecks the status when the app returns to the foreground', () => {
    const onStatusChange = vi.fn();
    render(<LiveMarker position={here()} staleAfter={30} onStatusChange={onStatusChange} />);
    vi.setSystemTime(T0 + 600_000); // Time passes but timers do not fire.
    act(() => (AppState as unknown as { emit(s: string): void }).emit('active'));
    expect(onStatusChange.mock.lastCall![0]).toBe('offline');
  });

  it('accepts updates through the ref and reports rejected ones', () => {
    const ref = createRef<LiveMarkerRef>();
    const onReject = vi.fn();
    render(<LiveMarker ref={ref} onReject={onReject} />);
    act(() => void ref.current!.push(here()));
    expect(marker()).toBeTruthy();
    act(() => void ref.current!.push(here(0, -5)));
    expect(onReject.mock.lastCall![0]).toBe('out-of-order');
  });

  it('keeps the icon upright on both maps when asked', () => {
    const east = { ...here(), heading: 90, speed: 10 };
    for (const provider of [null, 'google'] as const) {
      render(<LiveMarker position={east} provider={provider} rotateIcon={false}>photo</LiveMarker>);
      expect(marker().props).toMatchObject({ rotation: 0, flat: false, children: 'photo' });
    }
  });

  it('rotates the contents on Apple Maps and the marker on Google Maps', () => {
    const position = { ...here(), heading: 90 };
    render(<LiveMarker position={position} mapHeading={30} />);
    expect(marker().props.rotation).toBe(0);
    expect(marker().props.children.props.style.transform).toEqual([{ rotate: '60deg' }]);
    render(<LiveMarker position={position} provider="google" />);
    expect(marker().props.rotation).toBe(90);
  });

  it('redraws the bitmap briefly when the status changes', () => {
    render(<LiveMarker position={here()} staleAfter={30} />);
    expect(marker().props.tracksViewChanges).toBe(true);
    advance(2000);
    expect(marker().props.tracksViewChanges).toBe(false);
    advance(28_100);
    expect(marker().props.tracksViewChanges).toBe(true);
  });
});

describe('useFollowCamera', () => {
  const animateCamera = vi.fn();
  const setCamera = vi.fn();
  const map = { current: { animateCamera, setCamera } as unknown as MapView };
  let follow: FollowCamera;
  const Harness = () => {
    follow = useFollowCamera(map, { recenterCamera: { zoom: 16 } });
    return null;
  };
  const touches = (count: number) =>
    ({ nativeEvent: { touches: Array(count).fill({}) } }) as never;
  const move = (dLng: number) => act(() => follow.onMove(here(dLng)));
  const lastLongitude = () => animateCamera.mock.lastCall![0].center.longitude;

  beforeEach(() => {
    animateCamera.mockClear();
    setCamera.mockClear();
    render(<Harness />);
    act(() => follow.mapProps.onMapReady());
    move(0);
  });

  /** Drives at a steady speed, one position per frame. */
  const drive = (frames: number) => {
    for (let i = 1; i <= frames; i++) {
      advance(16);
      move(i / 1024);
    }
  };

  it('moves ten times a second on iOS, and always ends on the final position', () => {
    drive(100);
    // One catch-up of 500 ms, then a move every 100 ms for the other 1.1 seconds.
    expect(animateCamera.mock.calls.length).toBeGreaterThanOrEqual(9);
    expect(animateCamera.mock.calls.length).toBeLessThanOrEqual(13);
    expect(setCamera).not.toHaveBeenCalled();
    advance(1000);
    expect(lastLongitude()).toBe(77.2 + 100 / 1024);
    const calls = animateCamera.mock.calls.length;
    advance(5000);
    expect(animateCamera.mock.calls.length).toBe(calls);
  });

  it('moves on every frame on Android, without a jump after the catch-up', () => {
    Platform.OS = 'android';
    drive(100);
    expect(animateCamera).toHaveBeenCalledTimes(1);
    expect(setCamera.mock.calls.length).toBeGreaterThan(60);
    const longitudes = setCamera.mock.calls.map(([c]) => c.center.longitude);
    // The catch-up ended where the vehicle was at its start.
    expect(longitudes[0]).toBeLessThan(77.2 + 5 / 1024);
    expect(longitudes.every((l, i) => i === 0 || l >= longitudes[i - 1])).toBe(true);
    advance(3000);
    expect(setCamera.mock.lastCall![0].center.longitude).toBe(77.2 + 100 / 1024);
    const calls = setCamera.mock.calls.length;
    advance(5000);
    expect(setCamera.mock.calls.length).toBe(calls);
  });

  it.each(['ios', 'android'] as const)('leaves the map alone during a touch on %s', (os) => {
    Platform.OS = os;
    drive(60);
    act(() => follow.mapProps.onTouchStart(touches(1)));
    const calls = animateCamera.mock.calls.length + setCamera.mock.calls.length;
    drive(60);
    expect(animateCamera.mock.calls.length + setCamera.mock.calls.length).toBe(calls);
  });

  it('stops on drag and resumes on recenter', () => {
    act(() => follow.mapProps.onTouchStart(touches(1)));
    act(() => follow.mapProps.onPanDrag());
    act(() => follow.mapProps.onTouchEnd(touches(0)));
    move(0.0625);
    advance(3000);
    expect(follow.following).toBe(false);
    expect(animateCamera).toHaveBeenCalledTimes(1);

    act(() => follow.recenter());
    expect(follow.following).toBe(true);
    expect(animateCamera.mock.lastCall![0].zoom).toBe(16);
    expect(lastLongitude()).toBe(77.2625);
  });

  it('waits during a pinch, then keeps following', () => {
    act(() => follow.mapProps.onTouchStart(touches(2)));
    act(() => follow.mapProps.onPanDrag());
    advance(3000);
    move(0.0625);
    expect(animateCamera).toHaveBeenCalledTimes(1);
    expect(follow.following).toBe(true);
    act(() => follow.mapProps.onTouchEnd(touches(0)));
    expect(lastLongitude()).toBe(77.2625);
  });
});
