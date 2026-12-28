import { Component, createElement } from 'react';
import { vi } from 'vitest';

/** Called with the coordinate each time a marker is drawn. */
export const drawnAt = vi.fn();

export class Marker extends Component<{ coordinate: { latitude: number; longitude: number } }> {
  // Not available in every version and platform, so the library must not use them.
  setCoordinates = () => {
    throw new Error('No command found with name "setCoordinates"');
  };
  animateMarkerToCoordinate = this.setCoordinates;

  render() {
    drawnAt(this.props.coordinate);
    return createElement('Marker', this.props);
  }
}
