import { Component, createElement } from 'react';
import { vi } from 'vitest';

export const setCoordinates = vi.fn();

export class Marker extends Component<object> {
  setCoordinates = setCoordinates;
  render() {
    return createElement('Marker', this.props);
  }
}
