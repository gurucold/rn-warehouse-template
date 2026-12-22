/**
 * Reading one photographed register page (WH-706): the photo goes to the facility's server (`read-grn-page`), which has it read.
 * A page is sent once per tap, because each reading counts for the day; only a page refused for an expired sign-in, which was
 * neither read nor counted, is sent once more by itself. Nothing of the photo or the answer is logged: only which of the
 * design's failures it was.
 */
import { AppState } from 'react-native';
import { File } from 'expo-file-system';
import { discardBody } from '@/config/discardBody';
import { createAuthenticatedFetch, getCurrentConfig } from '@/config/supabaseConfig';
import { getAuthTokenString } from '@/utils/authTokenUtils';
import { createLogger } from '@/utils/logger';
import { isNetworkError, isTimeoutError } from '@/utils/serverText';
import { pageItemsOf } from './pageItems';
import { parseReading } from './parseReading';
import type { ScanFailure } from './scanFailure';
import { serverReachable } from './serverReachable';
import type { PageItem, PageReading } from './types';

const log = createLogger('grn');

/** The server gives up at 55 s; the app waits a little longer for that answer. */
const GIVE_UP_MS = 65_000;

/** The server's `code`, as the failure the person is told. Any other code is `failed`. */
const FAILURE_OF_CODE: Record<string, ScanFailure | undefined> = {
  NOT_ALLOWED: 'notAllowed',
  PHOTO_REFUSED: 'photoRefused',
  LIMIT_PERSON: 'limitPerson',
  LIMIT_FACILITY: 'limitFacility',
  SERVER_NO_INTERNET: 'serverNoInternet',
  TOOK_TOO_LONG: 'tookTooLong',
  UNREADABLE: 'unreadable',
  NOT_A_PAGE: 'notAPage',
  SEVERAL_GRNS: 'severalGrns',
};

export type PageOutcome =
  | { kind: 'read'; reading: PageReading; items: Map<string, PageItem> }
  | { kind: 'failed'; failure: ScanFailure }
  /** The person stopped it: nothing is said. */
  | { kind: 'stopped' };

/** Reads the page, or tries again. */
export type PageReader = (stop: AbortSignal) => Promise<PageOutcome>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Sends the photo. The answer's reading, or the failure the server named. Rejects when there is no answer. */
async function askServer(photoUri: string, signal: AbortSignal): Promise<PageReading | ScanFailure> {
  const token = await getAuthTokenString();
  // No session: an expired one that could not be renewed, most often for want of a connection.
  if (!token) return (await serverReachable()) ? 'failed' : 'noConnection';
  // An ArrayBuffer: a request over the warehouse network is signed over its bytes.
  const photo = await new File(photoUri).arrayBuffer();
  const send = (bearer: string) =>
    createAuthenticatedFetch()(`${getCurrentConfig().url}/functions/v1/read-grn-page`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${bearer}` },
      body: photo,
      signal,
    });
  let response = await send(token);
  if (response.status === 401) {
    // The request layer renews an expired sign-in but sends no change again. The server refuses before it reads or counts.
    const renewed = await getAuthTokenString();
    if (renewed && renewed !== token && !signal.aborted) {
      discardBody(response);
      response = await send(renewed);
    }
  }
  const answer: unknown = await response.json();
  if (!isRecord(answer)) return 'failed';
  if (!response.ok || answer.success !== true) return (typeof answer.code === 'string' ? FAILURE_OF_CODE[answer.code] : undefined) ?? 'failed';
  return parseReading(answer.reading) ?? 'failed';
}

/** One reader for one photo. A page the server has read is not sent again when only its items could not be fetched. */
export function pageReader(photoUri: string): PageReader {
  let reading: PageReading | null = null;

  return async stop => {
    const request = new AbortController();
    const stopRequest = () => request.abort();
    let gaveUp = false;
    let leftApp = false;
    const timer = setTimeout(() => {
      gaveUp = true;
      stopRequest();
    }, GIVE_UP_MS);
    stop.addEventListener('abort', stopRequest);
    const appState = AppState.addEventListener('change', next => {
      if (next === 'background') leftApp = true;
    });
    const failed = (failure: ScanFailure): PageOutcome => {
      log.warn('A register page was not read', { failure });
      return { kind: 'failed', failure };
    };

    try {
      if (stop.aborted) return { kind: 'stopped' };
      if (reading === null) {
        const answer = await askServer(photoUri, request.signal);
        if (stop.aborted) return { kind: 'stopped' };
        if (typeof answer === 'string') return failed(answer);
        reading = answer;
      }
      const items = await pageItemsOf(reading, request.signal);
      return stop.aborted ? { kind: 'stopped' } : { kind: 'read', reading, items };
    } catch (error) {
      if (stop.aborted) return { kind: 'stopped' };
      // A phone that was locked or left cuts the request itself: that says nothing about the connection or the server.
      if (leftApp) return failed('failed');
      if (gaveUp || isTimeoutError(error)) return failed('tookTooLong');
      return failed(isNetworkError(error) ? 'noConnection' : 'failed');
    } finally {
      clearTimeout(timer);
      stop.removeEventListener('abort', stopRequest);
      appState.remove();
    }
  };
}
