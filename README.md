# react-native-live-marker

A marker for `react-native-maps` that shows a bus, driver or delivery moving smoothly, and says honestly when its location is old.

**[Live demo, videos and sample code](https://ankushdhimanvashist.github.io/react-native-live-marker/)**

![A bus marker gliding along a street and turning the corner, while red dots show each raw GPS position](https://ankushdhimanvashist.github.io/react-native-live-marker/media/demo.gif)

```tsx
<LiveMarker position={gpsUpdate} route={routeCoords} staleAfter={30} />
```

- **Smooth movement** between GPS updates, however far apart they arrive.
- **Turns the short way**, and doesn't spin while parked.
- **Follows the road** when you give it a route, including round corners, on loops and out-and-back.
- **Cleans up bad data**: GPS jumps, repeated, late and out-of-order updates.
- **Live, delayed or offline**, based on the age of the GPS fix and not on whether your socket is connected.
- **Follow camera** that stops when the user drags the map.

It is all TypeScript, with no native code and no dependencies beyond `react-native-maps`. It only handles display, so it works with any source of locations: Socket.IO, Firebase, polling or your own.

## Install

```sh
npm install react-native-live-marker react-native-maps
```

Set up `react-native-maps` as its own documentation describes.

Needs React 18.3.1 or later, React Native 0.76 or later and `react-native-maps` 1.20 or later.

## Use

```tsx
import { useRef, useState } from 'react';
import MapView, { Polyline } from 'react-native-maps';
import { LiveMarker, useFollowCamera, type LiveStatus } from 'react-native-live-marker';

function TrackBus({ gpsUpdate, routeCoords }) {
  const map = useRef<MapView>(null);
  const follow = useFollowCamera(map);
  const [status, setStatus] = useState<LiveStatus>('offline');

  return (
    <>
      <MapView ref={map} style={{ flex: 1 }} {...follow.mapProps}>
        <Polyline coordinates={routeCoords} />
        <LiveMarker
          position={gpsUpdate}
          route={routeCoords}
          staleAfter={30}
          onStatusChange={setStatus}
          onMove={follow.onMove}
        />
      </MapView>
      <Text>Bus is {status}</Text>
      {!follow.following && <Button title="Follow bus" onPress={follow.recenter} />}
    </>
  );
}
```

### Send the time of the GPS fix

```ts
{
  latitude: 28.6139,
  longitude: 77.209,
  timestamp: 1767225600000, // when the phone got the fix, not when the server sent it
  accuracy: 12,             // optional, metres
  speed: 8.3,               // optional, m/s
  heading: 90,              // optional, degrees
}
```

`timestamp` is optional but matters most. Without it the library can only use the time of arrival, so a 10-minute-old location sent on reconnect will look live, and late updates can't be put in order. It can be epoch milliseconds or seconds, an ISO string, a `Date` or a Firestore `Timestamp`.

A parked vehicle must keep sending fixes with new timestamps to stay live.

### Your own icon

Draw it pointing **up**. It is rotated for you. For a photo or anything else that should stay upright, add `rotateIcon={false}`.

```tsx
<LiveMarker position={gpsUpdate}>
  {({ status }) => (
    <Image source={bus} style={{ width: 40, height: 40, opacity: status === 'live' ? 1 : 0.5 }} />
  )}
</LiveMarker>
```

Google Maps draws your icon as a picture and stops updating it after a second. If it shows an image from the internet, keep it updating until the image has loaded:

```tsx
<LiveMarker position={gpsUpdate} rotateIcon={false} tracksViewChanges={!loaded}>
  <Image source={{ uri: photo }} style={{ width: 40, height: 40 }} onLoadEnd={() => setLoaded(true)} />
</LiveMarker>
```

### Without re-rendering the parent

```tsx
const bus = useRef<LiveMarkerRef>(null);

useEffect(() => {
  const onLocation = (update: PositionUpdate) => bus.current?.push(update);
  socket.on('location', onLocation);
  return () => socket.off('location', onLocation);
}, []);

<LiveMarker ref={bus} />;
```

### Many vehicles

Give each one its own marker and a steady `key`:

```tsx
{vehicles.map((v) => (
  <LiveMarker key={v.id} title={v.name} position={v.position} />
))}
```

With 100 moving at once, the map drew 60 frames a second on an iPhone simulator and about 42 on an Android emulator. Phones will differ, so try it on the slowest one you support.

## `<LiveMarker>`

It also takes any `react-native-maps` `Marker` prop except `coordinate`, `rotation` and `draggable`.

| Prop | Default | |
| --- | --- | --- |
| `position` | | Latest update. Nothing is drawn until the first valid one. |
| `route` | | Coordinates of the road to follow. |
| `staleAfter` | `30` | Seconds until "delayed". |
| `offlineAfter` | 4 × `staleAfter` | Seconds until "offline". |
| `children` | an arrow | Your icon, or a function given `{ status }`. |
| `rotateIcon` | `true` | Set to `false` to keep the icon upright. |
| `provider` | | Pass `"google"` if your `MapView` uses it on iOS. |
| `mapHeading` | `0` | Map rotation in degrees. See [Apple Maps](#apple-maps). |
| `maxFps` | `60` | Most moves a second. Lower it to do less work for each vehicle. |
| `onStatusChange` | | `(status, { lastFixAt })` |
| `onMove` | | Called on each animated frame with position and heading. |
| `onReject` | | `(reason, update)` when an update is ignored. |

Tuning, if the defaults don't suit you:

| Prop | Default | |
| --- | --- | --- |
| `maxSpeed` | `70` | m/s. Anything needing more is a GPS jump, unless the next fix agrees with it. |
| `maxAccuracy` | `100` | Metres. Vaguer fixes are ignored. |
| `routeTolerance` | `40` | Metres from the route before the vehicle counts as off it. |
| `snapDistance` | `1000` | Metres. Longer moves are instant. |
| `minTurnDistance` | `5` | Metres of movement needed before turning. |
| `maxDuration` | `15000` | Longest glide, in ms. |
| `clockOffset` | `0` | Server clock minus device clock, in ms. |

Updates are ignored as `invalid`, `duplicate`, `out-of-order`, `inaccurate` or `jump`. An ignored update never makes the vehicle look live.

## `useFollowCamera(mapRef, options?)`

Returns `following`, `recenter()`, `stop()`, plus `mapProps` for the `MapView` and `onMove` for the `LiveMarker`. Dragging with one finger stops it. Pinching to zoom doesn't. The camera moves along with the vehicle, on every frame on Android and ten times a second on iOS, because Apple Maps stops responding to touch if the camera changes on every frame.

Options: `initiallyFollowing` (default `true`) and `recenterCamera`, for example `{ zoom: 16 }`.

`mapProps` sets `onMapReady`, `onPanDrag`, `onTouchStart`, `onTouchEnd` and `onTouchCancel`. If you need any of those yourself, call the one from `mapProps` inside yours.

## `VehicleTrack`

The logic on its own, with no React or map dependency. Use it with another map library:

```ts
const track = new VehicleTrack({ staleAfter: 30 });
track.setRoute(routeCoords);
track.push(update, Date.now());
track.sample(Date.now()); // { latitude, longitude, heading, moving }
track.status(Date.now()); // 'live' | 'delayed' | 'offline'
```

## Good to know

- **The marker runs about one update behind.** It glides to each fix after receiving it, and doesn't guess ahead.
- **Status trusts the device clock.** If phones in your app may have the wrong time, work out `clockOffset` from a server response.

### Apple Maps

Apple Maps can't rotate markers, so the library rotates the icon inside instead. That icon doesn't turn with the map. Either set `rotateEnabled={false}` on the `MapView` or pass the current map heading as `mapHeading`. The `image` and `icon` props can't be rotated there, so use `children`.

### iPhone GPS that stops after an error

If a vehicle goes offline and never comes back, check the phone that sends its location. On iPhone, `watchPositionAsync` in `expo-location` can stop for good after an error. Before 55.1.4, even a short loss of GPS does this. Update if you can, and start watching again after any error:

```ts
useEffect(() => {
  let stopped = false;
  let watch: Location.LocationSubscription | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const start = async () => {
    watch?.remove();
    try {
      const next = await Location.watchPositionAsync(options, sendFix, startAgain);
      if (stopped) next.remove();
      else watch = next;
    } catch {
      startAgain();
    }
  };
  const startAgain = () => {
    clearTimeout(retry);
    if (!stopped) retry = setTimeout(start, 5000);
  };
  start();

  return () => {
    stopped = true;
    clearTimeout(retry);
    watch?.remove();
  };
}, []);
```

## Example app

```sh
cd example
npm install
npx expo start
```

It simulates a bus with noisy GPS. Its buttons drop the signal, send a GPS jump and send an old update.

"Use my location" follows your phone's real GPS instead. Walk or drive with it to see how the marker feels, but let a passenger hold the phone.

## Contributing

See [CONTRIBUTING.md](https://github.com/AnkushDhimanVashist/react-native-live-marker/blob/main/CONTRIBUTING.md) to set the project up, and [CHANGELOG.md](https://github.com/AnkushDhimanVashist/react-native-live-marker/blob/main/CHANGELOG.md) for what changed in each version.

## License

MIT
