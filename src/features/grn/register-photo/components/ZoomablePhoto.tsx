/** A photo fitted to the room it has, made larger with two fingers and moved about (WH-706, design 2.3). */
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

export interface ZoomablePhotoProps {
  uri: string;
  accessibilityLabel: string;
}

interface Room {
  width: number;
  height: number;
}

interface Place {
  scale: number;
  x: number;
  y: number;
}

const MAX_SCALE = 5;

/** The photo's edges are never pulled inside the edges of its room. */
function within(room: Room, { scale, x, y }: Place): Place {
  'worklet';
  const size = Math.min(Math.max(scale, 1), MAX_SCALE);
  const right = ((size - 1) * room.width) / 2;
  const down = ((size - 1) * room.height) / 2;
  return { scale: size, x: Math.min(Math.max(x, -right), right), y: Math.min(Math.max(y, -down), down) };
}

export function ZoomablePhoto({ uri, accessibilityLabel }: ZoomablePhotoProps) {
  const room = useSharedValue<Room>({ width: 0, height: 0 });
  const place = useSharedValue<Place>({ scale: 1, x: 0, y: 0 });
  const pinch = usePinchGesture({
    onUpdate: event => {
      'worklet';
      const now = place.get();
      place.set(within(room.get(), { ...now, scale: now.scale * event.scaleChange }));
    },
  });
  const pan = usePanGesture({
    averageTouches: true,
    onUpdate: event => {
      'worklet';
      const now = place.get();
      place.set(within(room.get(), { scale: now.scale, x: now.x + event.changeX, y: now.y + event.changeY }));
    },
  });
  const gesture = useSimultaneousGestures(pinch, pan);
  const placed = useAnimatedStyle(() => {
    const { scale, x, y } = place.get();
    return { transform: [{ translateX: x }, { translateY: y }, { scale }] };
  });

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={styles.room}
        onLayout={({ nativeEvent: { layout } }) => room.set({ width: layout.width, height: layout.height })}
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        collapsable={false}
      >
        <Animated.View style={[StyleSheet.absoluteFill, placed]}>
          <Image source={{ uri }} style={styles.photo} contentFit="contain" cachePolicy="memory" />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  room: { flex: 1, overflow: 'hidden' },
  photo: { flex: 1 },
});
