import { GestureHandlerRootView } from 'react-native-gesture-handler';

/**
 * `render(<Tab />, withGestures)`: the sideways line tables draw a `GestureDetector`, which must sit under a
 * `GestureHandlerRootView` (the app has one at its root). The wrapper stays on `rerender`.
 */
export const withGestures = { wrapper: GestureHandlerRootView };
