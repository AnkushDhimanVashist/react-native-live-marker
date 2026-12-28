# Contributing

Bug reports and fixes are welcome.

## Reporting a problem

[Open an issue](https://github.com/AnkushDhimanVashist/react-native-live-marker/issues) with:

- your versions of `react-native-live-marker`, `react-native-maps` and React Native
- the platform, and whether the map is Apple or Google
- a few of the position updates that caused it, with their timestamps

Movement problems nearly always depend on when updates arrive, so the timestamps help most. Shift the coordinates first if they show where someone lives or works.

## Setting up

You need Node 22.13 or later in the 22 series, or Node 24.3 or later.

```sh
npm install --legacy-peer-deps
npm test
npm run typecheck
```

To try a change in an app:

```sh
cd example
npm install
npx expo start
```

The example uses the code in `src` directly, so there is nothing to build.

## Where things are

- `src/VehicleTrack.ts`: when and where the vehicle moves. It has no React and no timers. The time is always passed in, which makes it easy to test.
- `src/LiveMarker.tsx`: draws the result on `react-native-maps`.
- `src/useFollowCamera.ts`: the camera.
- `docs`: the project page. Its demo runs a built copy of `VehicleTrack`, so run `npm run docs` after changing that file.

## Sending a change

- Add a test that fails without your change.
- Check movement changes on a map too, on iOS and Android if you can. They use different maps, and Apple Maps can't rotate markers.
- Add a line to `CHANGELOG.md` if people using the library will notice.

GitHub runs the tests on every pull request, against the oldest supported versions as well as the newest `react-native-maps`.
