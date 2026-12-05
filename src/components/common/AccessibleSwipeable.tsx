import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import ReanimatedSwipeable, { type SwipeableProps } from 'react-native-gesture-handler/ReanimatedSwipeable';

/**
 * A list row with swipe actions whose actions a screen reader reaches only while the row is swiped open (WH-494).
 *
 * The library draws the actions behind the row all the time, so a screen reader would stop on them on a closed row.
 * The row offers the same actions as its own `accessibilityActions`, which stay reachable. Looks and swiping are the
 * library's. The open state follows the swipeable it belongs to: give this component the `key` the swipeable needs.
 */
type AccessibleSwipeableProps = Omit<SwipeableProps, 'renderRightActions' | 'onSwipeableWillOpen' | 'onSwipeableWillClose'> & {
  renderRightActions: () => React.ReactNode;
};

export function AccessibleSwipeable({ renderRightActions, ...props }: AccessibleSwipeableProps) {
  const [open, setOpen] = useState(false);
  return (
    <ReanimatedSwipeable
      {...props}
      onSwipeableWillOpen={() => setOpen(true)}
      onSwipeableWillClose={() => setOpen(false)}
      renderRightActions={() => (
        <View
          style={styles.actions}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        >
          {renderRightActions()}
        </View>
      )}
    />
  );
}

// A row, so that the actions keep the full height of the list row, as when they were the swipeable's direct child.
const styles = StyleSheet.create({ actions: { flexDirection: 'row' } });
