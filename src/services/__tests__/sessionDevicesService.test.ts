import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { resetRpcSupport, rpcSupport, type SupportedRpc } from '@/config/facilityRpcSupport';
import { advanceSessionGeneration } from '@/config/sessionLifecycle';
import * as sessionDevicesService from '../session-devices-service';
import { listUserSessions, revokeSession, type ListSessionsResult } from '../session-devices-service';

jest.mock('@/config/operatorServer', () => ({
  getActiveOperatorServer: () => ({ origin: 'https://warehouse.example.test', instanceId: 'instance-a' }),
  onOperatorServerChange: () => () => undefined,
}));
jest.mock('@/config/supabaseConfig', () => ({ getAuthenticatedClient: jest.fn(), getSupabaseClient: jest.fn(), getSessionIdentity: jest.fn(async () => null) }));
jest.mock('@/store', () => ({ store: { dispatch: jest.fn() } }));
jest.mock('@/store/slices/authSlice', () => ({ forceLogoutOnInvalidToken: jest.fn() }));

let rpc: jest.Mock;
beforeEach(() => {
  jest.clearAllMocks();
  resetRpcSupport();
  rpc = jest.fn();
  (getAuthenticatedClient as jest.Mock).mockResolvedValue({ rpc });
});

describe('listUserSessions', () => {
  it('asks for the person and reads the sessions, keeping the masked address as sent', async () => {
    rpc.mockResolvedValue({
      data: { success: true, data: { sessions: [
        { id: 's1', user_agent: 'WarehouseApp/1.2 (Android 15)', created_ip: '203.0.113.0/24', created_at: '2026-11-01T10:00:00+00:00', last_refreshed_at: '2026-11-01T10:30:00+00:00', expires_at: '2026-12-01T10:30:00+00:00', is_current: true },
        { id: 's2', user_agent: null, created_ip: null, is_current: false },
        { nonsense: true },
      ] } },
      error: null,
    });
    const result = await listUserSessions('u1');
    expect(rpc).toHaveBeenCalledWith('list_user_sessions', { p_user_id: 'u1' });
    expect(result.success && result.sessions.map(s => [s.id, s.is_current, s.created_ip])).toEqual([['s1', true, '203.0.113.0/24'], ['s2', false, null]]);
    expect(rpcSupport('userSessions')).toBe(true);
  });

  it('records an older backend (PGRST202) as unsupported', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.list_user_sessions' } });
    const result = await listUserSessions('u1');
    expect(result).toMatchObject({ success: false, unsupported: true });
    expect(rpcSupport('userSessions')).toBe(false);
  });

  it.each([
    ['PERMISSION_DENIED', 'You are not allowed to do this.'],
    ['NOT_FOUND', 'That device is not signed in any more.'],
  ])('words the refusal %s in the app\'s language', async (code, message) => {
    rpc.mockResolvedValue({ data: { success: false, error: code, message: 'server english' }, error: null });
    const result = await listUserSessions('u1');
    expect(result).toMatchObject({ success: false, code, message });
  });

  it('passes the 42501 of a person without the role on', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Administrator required' } });
    expect(await listUserSessions('u1')).toMatchObject({ success: false, code: '42501', message: 'You are not allowed to do this.' });
  });
});

describe('revokeSession', () => {
  it('reads revoked_current from the answer', async () => {
    rpc.mockResolvedValue({ data: { success: true, revoked_current: true }, error: null });
    expect(await revokeSession('s1')).toEqual({ success: true, revokedCurrent: true });
    expect(rpc).toHaveBeenCalledWith('revoke_session', { p_session_id: 's1' });
    rpc.mockResolvedValue({ data: { success: true, revoked_current: false }, error: null });
    expect(await revokeSession('s2')).toEqual({ success: true, revokedCurrent: false });
  });

  it('does not take a missing revoked_current for true', async () => {
    rpc.mockResolvedValue({ data: { success: true }, error: null });
    expect(await revokeSession('s2')).toEqual({ success: true, revokedCurrent: false });
  });

  it('tells NOT_FOUND (an administrator\'s unknown id) by its code', async () => {
    rpc.mockResolvedValue({ data: { success: false, error: 'NOT_FOUND', message: 'x' }, error: null });
    expect(await revokeSession('s9')).toMatchObject({ success: false, code: 'NOT_FOUND' });
  });

  it('marks a connection that dropped after the request left as a lost answer, not as a plain failure', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'TypeError: Network request failed', details: '', hint: '', code: '' } });
    expect(await revokeSession('s1')).toMatchObject({ success: false, lostAnswer: true });
  });

  it('does not call a refusal the server gave a lost answer', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Administrator required', status: 403 } });
    const result = await revokeSession('s1');
    expect(result).toMatchObject({ success: false, code: '42501' });
    expect(result).not.toHaveProperty('lostAnswer');
  });

  it.each([[502], [504]])('treats a gateway answer %i as a lost answer', async (status) => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Bad gateway', code: '' }, status });
    expect(await revokeSession('s1')).toMatchObject({ success: false, lostAnswer: true });
  });

  it('treats an empty 200 as a lost answer', async () => {
    rpc.mockResolvedValue({ data: null, error: null, status: 200 });
    expect(await revokeSession('s1')).toMatchObject({ success: false, lostAnswer: true });
  });
});

describe('WH-411: the phone name of a session', () => {
  it('reads device_name beside the user agent; a session without one has null', async () => {
    rpc.mockResolvedValue({
      data: { success: true, data: { sessions: [
        { id: 's1', user_agent: 'okhttp/4.9.2', device_name: 'Samsung SM-A156E (7F3A)', is_current: true },
        { id: 's2', user_agent: 'okhttp/4.9.2', device_name: null, is_current: false },
        { id: 's3', user_agent: 'okhttp/4.9.2', is_current: false },
      ] } },
      error: null,
    });
    const result = await listUserSessions('u1');
    expect(result.success && result.sessions.map(s => [s.id, s.device_name])).toEqual([['s1', 'Samsung SM-A156E (7F3A)'], ['s2', null], ['s3', null]]);
  });
});

describe('listOwnSessions (WH-432)', () => {
  const callListOwnSessions = async (): Promise<ListSessionsResult> => {
    const fn = (sessionDevicesService as Record<string, unknown>).listOwnSessions;
    expect(typeof fn).toBe('function');
    return (fn as () => Promise<ListSessionsResult>)();
  };
  const ownRpcSupport = () => (rpcSupport as (name: string) => boolean | undefined)('ownSessions' as unknown as SupportedRpc);

  it('calls list_own_sessions with no user-id argument, maps sessions, skips malformed rows, and records RPC support', async () => {
    rpc.mockResolvedValue({
      data: {
        success: true,
        data: {
          sessions: [
            {
              id: 's1',
              device_name: 'Samsung SM-A156E (7F3A)',
              user_agent: 'WarehouseApp/1.2 (Android 15)',
              created_ip: '203.0.113.0/24',
              created_at: '2026-11-01T10:00:00+00:00',
              last_refreshed_at: '2026-11-01T10:30:00+00:00',
              expires_at: '2026-12-01T10:30:00+00:00',
              is_current: true,
            },
            {
              id: 's2',
              device_name: null,
              user_agent: null,
              created_ip: '2001:db8:1::/48',
              created_at: null,
              last_refreshed_at: null,
              expires_at: null,
              is_current: false,
            },
            { nonsense: true },
          ],
        },
      },
      error: null,
    });

    const result = await callListOwnSessions();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('list_own_sessions');
    expect(result).toEqual({
      success: true,
      sessions: [
        {
          id: 's1',
          device_name: 'Samsung SM-A156E (7F3A)',
          user_agent: 'WarehouseApp/1.2 (Android 15)',
          created_ip: '203.0.113.0/24',
          created_at: '2026-11-01T10:00:00+00:00',
          last_refreshed_at: '2026-11-01T10:30:00+00:00',
          expires_at: '2026-12-01T10:30:00+00:00',
          is_current: true,
        },
        {
          id: 's2',
          device_name: null,
          user_agent: null,
          created_ip: '2001:db8:1::/48',
          created_at: null,
          last_refreshed_at: null,
          expires_at: null,
          is_current: false,
        },
      ],
    });
    expect(ownRpcSupport()).toBe(true);
  });

  it('records an older backend (PGRST202) as unsupported', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.list_own_sessions' } });
    const result = await callListOwnSessions();
    expect(result).toEqual({
      success: false,
      unsupported: true,
      message: "This facility's server cannot list signed-in devices yet.",
    });
    expect(ownRpcSupport()).toBe(false);
  });

  it('returns notAllowed message on 42501 error', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied' } });
    const result = await callListOwnSessions();
    expect(result).toEqual({
      success: false,
      code: '42501',
      message: 'You are not allowed to do this.',
    });
  });

  it('returns notAllowed message on PERMISSION_DENIED refusal', async () => {
    rpc.mockResolvedValue({ data: { success: false, error: 'PERMISSION_DENIED', message: 'server english' }, error: null });
    const result = await callListOwnSessions();
    expect(result).toEqual({
      success: false,
      code: 'PERMISSION_DENIED',
      message: 'You are not allowed to do this.',
    });
  });

  it('drops stale sessions when the session generation changes mid-flight', async () => {
    rpc.mockImplementation(async () => {
      advanceSessionGeneration();
      return {
        data: {
          success: true,
          data: {
            sessions: [{ id: 's-stale', user_agent: 'WarehouseApp/1.2 (Android 15)', is_current: true }],
          },
        },
        error: null,
      };
    });

    const result = await callListOwnSessions();
    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty('sessions');
    if (!result.success) {
      expect(result.message).toBe('Session changed');
    }
  });
});
