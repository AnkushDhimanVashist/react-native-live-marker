# Changelog

## 0.1.4 (2026-12-30)

- The follow camera now moves smoothly with the vehicle. Before, it moved for under half a second and then rested, once a second.

## 0.1.3 (2026-12-30)

- Added `rotateIcon`. Set it to `false` to keep a photo or other icon upright while it moves.
- Added a README example for showing a photo from the internet as the marker.

## 0.1.2 (2026-12-29)

- Fixed vehicles stopping and starting between updates. It happened when the first two updates came close together, for example a saved position followed by a live one, and lasted for many updates. The pace now comes from the last five gaps.
- Made the default arrow longer, with a notch at the back, so its direction is clear at a glance.
- Added "Use my location" to the example app, which follows your phone's real GPS.

## 0.1.1 (2026-12-29)

First version on npm.

- `LiveMarker`: smooth movement between GPS updates, route following, GPS clean-up and live, delayed or offline status.
- `useFollowCamera`: a camera that follows the vehicle until the user drags the map.
- `VehicleTrack`: the same logic without React, for other map libraries.
