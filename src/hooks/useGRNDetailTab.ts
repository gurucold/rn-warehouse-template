import { useState } from 'react';
import type { TabKey } from '@/components/grn-details';

/** Honor an explicit Overview or Dispatches link while keeping the usual GRN Items entry. */
export function useGRNDetailTab(id: string | string[] | undefined, requestedTab?: string | string[]) {
  const grnId = Array.isArray(id) ? id[0] : id;
  // Expo Router hands repeated query parameters over as arrays; honour the
  // first value the same way the id is unwrapped.
  const tab = Array.isArray(requestedTab) ? requestedTab[0] : requestedTab;
  const entryTab: TabKey = tab === 'overview' || tab === 'dispatches' ? tab : 'items';
  const [activeTab, setActiveTab] = useState<TabKey>(entryTab);
  // A new route starts at its own tab; set while rendering, so no frame shows the old one.
  const [route, setRoute] = useState({ grnId, entryTab });
  if (route.grnId !== grnId || route.entryTab !== entryTab) {
    setRoute({ grnId, entryTab });
    setActiveTab(entryTab);
  }
  return [activeTab, setActiveTab] as const;
}

const first = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value);

/** The lot and the dispatch a link asked for. A new route starts at its own; either can be forgotten on the page. */
export function useGRNAskedDispatch(id?: string | string[], lot?: string | string[], dispatch?: string | string[]) {
  const route = { grnId: first(id), lot: first(lot), dispatch: first(dispatch) };
  const [lotId, setLotId] = useState(route.lot);
  const [dispatchId, setDispatchId] = useState(route.dispatch);
  // Set while rendering, as the tab above is, so no frame shows the old target.
  const [seen, setSeen] = useState(route);
  if (seen.grnId !== route.grnId || seen.lot !== route.lot || seen.dispatch !== route.dispatch) {
    setSeen(route);
    setLotId(route.lot);
    setDispatchId(route.dispatch);
  }
  return [lotId, setLotId, dispatchId, setDispatchId] as const;
}
