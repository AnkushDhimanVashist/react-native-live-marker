import { createElement } from 'react';

type Listener = (state: string) => void;
const listeners = new Set<Listener>();

export const Platform = { OS: 'ios' };
export const StyleSheet = { create: <T>(styles: T) => styles };
export const View = (props: object) => createElement('View', props);
export const AppState = {
  addEventListener: (_: string, listener: Listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  },
  emit: (state: string) => listeners.forEach((listener) => listener(state)),
};
