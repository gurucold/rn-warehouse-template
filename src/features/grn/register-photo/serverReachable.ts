/**
 * Whether the facility's server can be reached now, asked before the camera opens (WH-706): the page is read by the server. The
 * same reading of the connection as `useIsOffline`: on the warehouse network with the internet down the server is reachable
 * (it says itself that it has no internet), and a connection the phone cannot judge counts as reachable.
 */
import NetInfo from '@react-native-community/netinfo';
import { getLanStatus } from '@/config/lanTransport';

export async function serverReachable(): Promise<boolean> {
  let connection: { isConnected: boolean | null; isInternetReachable: boolean | null };
  try {
    connection = await NetInfo.fetch();
  } catch {
    // Failure to observe the connection does not prove the server is down.
    return true;
  }
  if (connection.isConnected === false) return false;
  if (connection.isInternetReachable !== false) return true;
  const lan = getLanStatus();
  return lan.trying === true || (lan.path === 'lan' && lan.failure === null);
}
