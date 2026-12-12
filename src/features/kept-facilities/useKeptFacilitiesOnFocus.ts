/**
 * Focus hook for "My facilities" (WH-543, contract §15.14): runs the 30-day sweep first, then the revocation check.
 */
import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { sweepKept } from './keptFacilities';
import { checkKeptFacilities } from './keptCheck';

export function useKeptFacilitiesOnFocus(): void {
  useFocusEffect(
    useCallback(() => {
      void (async () => {
        await sweepKept();
        await checkKeptFacilities();
      })();
    }, [])
  );
}
