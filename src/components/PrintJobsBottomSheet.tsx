/**
 * PrintJobsBottomSheet - Print job queue management bottom sheet
 *
 * SAP Fiori Design System - Bottom Sheet Component
 *
 * Displays and manages print jobs with real-time status updates.
 * Shows job progress, printer status, and provides job cancellation.
 *
 * Features:
 * - Print job and printer status polling through usePrintJobPolling: one read of each at
 *   a time, only while the sheet is open and the app is in the foreground; jobs every
 *   10 s and status every 5 s while a job is queued or printing, 60 s and 30 s when idle
 * - Tab navigation between in-progress and completed jobs
 * - Pull-to-refresh for manual updates
 * - Job cancellation with confirmation
 *
 * @example
 * ```tsx
 * const printSheetRef = useRef<PrintJobsBottomSheetRef>(null);
 * <PrintJobsBottomSheet ref={printSheetRef} onDismiss={handleDismiss} />
 * // Open: printSheetRef.current?.open()
 * ```
 */

import React, { useState, useCallback, useEffect, useMemo, useRef, forwardRef, useImperativeHandle } from 'react';
import {
  View,
  Text,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Pressable,
  BackHandler,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import BottomSheet, {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  BottomSheetFlatList,
} from '@gorhom/bottom-sheet';
import { SHEET_A11Y, SHEET_BACKDROP_A11Y } from './common/sheetA11y';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import type { IconName } from '@/types/icon.types';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
} from '@/theme/tokens';
import type { ThemeTokens } from '@/theme/tokens';
import { getPrintJobs, cancelPrintJob, getPrinterStatus, serverNowMs, type PrintJob, type PrinterStatus } from '@/services/print-service';
import { listRefreshAccessibility } from '@/components/lists/listRefreshAccessibility';
import { createLogger, loggableError } from '@/utils/logger';
import { usePrintJobPolling } from '@/hooks/usePrintJobPolling';
import type { IsCurrent } from '@/hooks/usePolling';
import { formatRelativeTime } from '@/utils/formatters';
import { StatusTag, type StatusKind } from '@/components/ui/StatusTag';
import { localizeDigits, t as tr, type TranslationKey, formatIdentifier } from '@/i18n';

const log = createLogger('print-jobs');

/** The sheet's title. Its actions menu runs the list's refresh for screen readers, which cannot pull (WH-515). */
function RefreshableTitle({ style, title, onRefresh }: { style: StyleProp<TextStyle>; title: string; onRefresh: () => Promise<void> }) {
  // Kept from one render to the next: a render of the sheet alone must not hand the title a new handler.
  const refreshAccessibility = useMemo(() => listRefreshAccessibility(() => { void onRefresh(); }), [onRefresh]);
  return (
    <Text style={style} accessibilityRole="header" {...refreshAccessibility}>
      {title}
    </Text>
  );
}

/** Key of the message shown when the list cannot be loaded. */
const LOAD_ERROR_KEY: TranslationKey = 'components.printJobs.loadFailed';
/** Snackbars hide after 4 seconds (guide §13.9). */
const SNACKBAR_DURATION_MS = 4000;


/**
 * Cancel works only for a job that has the CUPS job id the submission returned (a queued row never has one, so Cancel
 * would always answer "can't be cancelled") and that the print service may still hold: one that is printing, and one the
 * printer did not confirm ('unknown': the printer is off or has no paper, and the job would print later, WH-754).
 * The server decides (backend cancelDecision); one that cannot cancel an 'unknown' job refuses, and the app says so.
 */
const canCancel = (job: PrintJob): boolean =>
  (job.status === 'printing' || job.status === 'unknown') && typeof job.cups_job_id === 'number' && Number.isInteger(job.cups_job_id) && job.cups_job_id > 0;

/** An 'unknown' job (the printer did not confirm it) stays In progress this long after its last change, then moves to history. */
const UNCONFIRMED_IN_PROGRESS_MS = 5 * 60 * 1000;
/** How often the sheet re-checks whether an unconfirmed job is old enough to move (no reload needed). */
const UNCONFIRMED_RECHECK_MS = 15 * 1000;

/**
 * True when an 'unknown' job's newest timestamp (updated_at, else created_at) is older than the In progress window,
 * or cannot be read. `now` is the server's time (serverNowMs); null, from an older server that sends none, falls
 * back to the phone's clock.
 */
const isUnconfirmedExpired = (job: Pick<PrintJob, 'status' | 'updated_at' | 'created_at'>, now: number | null): boolean => {
  if (job.status !== 'unknown') return false;
  const changed = Date.parse(job.updated_at || job.created_at);
  if (!Number.isFinite(changed)) return true;
  return (now ?? Date.now()) - changed >= UNCONFIRMED_IN_PROGRESS_MS;
};

/** Print job status → Fiori status (guide §3.5). */
const JOB_STATUS: Record<PrintJob['status'], { kind: StatusKind; icon: IconName; labelKey: TranslationKey }> = {
  queued: { kind: 'neutral', icon: 'circle-outline', labelKey: 'common.pending' },
  printing: { kind: 'informative', icon: 'information', labelKey: 'components.printJobs.status.printing' },
  completed: { kind: 'positive', icon: 'check-circle', labelKey: 'components.printJobs.status.completed' },
  failed: { kind: 'negative', icon: 'alert-circle', labelKey: 'components.printJobs.status.failed' },
  cancelled: { kind: 'neutral', icon: 'circle-outline', labelKey: 'components.printJobs.status.cancelled' },
  // Accepted by the printer, not confirmed: staff check at the printer, nobody resubmits it.
  unknown: { kind: 'critical', icon: 'alert-circle', labelKey: 'components.printJobs.status.unknown' },
};

const PRINTER_STATUS: Record<PrinterStatus, { kind: StatusKind; icon: IconName; labelKey: TranslationKey }> = {
  online: { kind: 'positive', icon: 'check-circle', labelKey: 'components.printJobs.printer.online' },
  offline: { kind: 'negative', icon: 'alert-circle', labelKey: 'components.printJobs.printer.offline' },
  error: { kind: 'negative', icon: 'alert-circle', labelKey: 'components.printJobs.printer.error' },
  busy: { kind: 'informative', icon: 'information', labelKey: 'components.printJobs.printer.busy' },
};

const JOB_TYPE: Record<string, { icon: IconName; labelKey: TranslationKey }> = {
  grn: { icon: 'package-down', labelKey: 'common.grn' },
  dispatch: { icon: 'truck-delivery-outline', labelKey: 'common.dispatch' },
  invoice: { icon: 'file-document-outline', labelKey: 'common.invoice' },
};

const getJobType = (jobType: string): { icon: IconName; labelKey: TranslationKey } =>
  JOB_TYPE[jobType.toLowerCase()] ?? { icon: 'file-outline', labelKey: 'components.printJobs.typeDocument' };

export interface PrintJobsBottomSheetRef {
  open: () => void;
  close: () => void;
}

interface PrintJobsBottomSheetProps {
  onDismiss?: () => void;
  /** 'grn', 'dispatch' or 'invoice'. */
  documentType?: string;
}

const PrintJobsBottomSheet: React.ForwardRefRenderFunction<
  PrintJobsBottomSheetRef,
  PrintJobsBottomSheetProps
> = ({ onDismiss }, ref) => {
    const bottomSheetRef = useRef<BottomSheet>(null);
    const [fetchedJobs, setPrintJobs] = useState<PrintJob[]>([]);
    // The one "now" of the list and the strip: the server's time, null until a read carried it.
    const [now, setNow] = useState<number | null>(() => serverNowMs());
    // The newest job when it is an unconfirmed one: the strip follows its age, as the list does.
    const [stripJob, setStripJob] = useState<PrintJob | null>(null);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [isOpen, setIsOpen] = useState(false);
    const [activeTab, setActiveTab] = useState<'inProgress' | 'completed'>('inProgress');
    const [snackbarVisible, setSnackbarVisible] = useState(false);
    const [snackbarMessage, setSnackbarMessage] = useState('');

    // Printer status state
    const [printerStatus, setPrinterStatus] = useState<PrinterStatus | null>(null);
    const [printerMessage, setPrinterMessage] = useState<string>(() => tr('components.printJobs.checking'));

    const styles = useThemedStyles(makeStyles);
    const t = useTokens();
    const insets = useSafeAreaInsets();

    // Expose open/close methods to parent
    useImperativeHandle(ref, () => ({
      open: () => {
        bottomSheetRef.current?.expand();
        setIsOpen(true);
      },
      close: () => {
        bottomSheetRef.current?.close();
        setIsOpen(false);
      },
    }));

    // The printer's own status from the print server. When the server cannot answer it (printing not set up, an older
    // server, no connection), the status is derived from the most recent print job. usePrintJobPolling owns
    // the schedule; `isCurrent()` is false once the sheet closed, so a late answer is dropped.
    const updatePrinterStatus = useCallback(async (isCurrent: IsCurrent) => {
      try {
        const printer = await getPrinterStatus();
        if (!isCurrent()) return;
        // A refusal that carries the server's own status (offline, error) is shown as it is: no fallback to the jobs.
        if (printer.status) {
          setStripJob(null);
          setPrinterStatus(printer.status);
          setPrinterMessage(
            printer.status === 'online'
              ? tr('components.printJobs.message.ready')
              : printer.status === 'busy'
                ? tr('components.printJobs.message.printing')
                : printer.status === 'offline'
                  ? tr('components.printJobs.message.offline')
                  : tr('components.printJobs.message.problem')
          );
          return;
        }

        // The most recent job, whatever its type, status or printer.
        const result = await getPrintJobs(undefined, 1, undefined);
        if (!isCurrent()) return;

        if (!result.success || !result.data || result.data.length === 0) {
          setStripJob(null);
          setPrinterStatus(null);
          setPrinterMessage(
            result.success ? tr('components.printJobs.message.noActivity') : tr('components.printJobs.message.unavailable')
          );
          return;
        }

        const recentJob = result.data[0];
        const readNow = serverNowMs();
        setNow(readNow);
        setStripJob(recentJob.status === 'unknown' ? recentJob : null);

        // Derive printer status from job status
        if (recentJob.status === 'completed') {
          // ✅ Printer online (last job succeeded)
          setPrinterStatus('online');
          setPrinterMessage(tr('components.printJobs.message.ready'));
        } else if (recentJob.status === 'failed') {
          // ❌ Printer offline (last job failed)
          setPrinterStatus('offline');
          setPrinterMessage(recentJob.error_message?.length ? recentJob.error_message : tr('components.printJobs.message.lastFailed'));
        } else if (recentJob.status === 'printing') {
          // 🔄 Currently printing
          setPrinterStatus('busy');
          setPrinterMessage(tr('components.printJobs.message.printing'));
        } else if (recentJob.status === 'queued') {
          // ⏳ Job queued
          setPrinterStatus('busy');
          setPrinterMessage(tr('components.printJobs.message.queued'));
        } else if (recentJob.status === 'unknown' && !isUnconfirmedExpired(recentJob, readNow)) {
          // The printer did not confirm the job: not "ready", and not to be printed again on a guess.
          setPrinterStatus('error');
          setPrinterMessage(tr('components.printJobs.message.unconfirmed'));
        } else if (recentJob.status === 'cancelled') {
          // Last job was cancelled, assume printer is online
          setPrinterStatus('online');
          setPrinterMessage(tr('components.printJobs.message.ready'));
        } else {
          // Unknown status, assume online
          setPrinterStatus('online');
          setPrinterMessage(tr('components.printJobs.message.ready'));
        }
      } catch (error) {
        log.error('Error fetching printer status', loggableError(error));
        if (!isCurrent()) return;
        setPrinterStatus(null);
        setPrinterMessage(tr('components.printJobs.message.unavailable'));
      }
    }, []);

    /** A pull to refresh is in progress: its errors show no snackbar. */
    const refreshingRef = useRef(false);

    // Fetch print jobs based on active tab. The printer status has its own read.
    const fetchPrintJobs = useCallback(async (isCurrent: IsCurrent) => {
      const isRefreshing = refreshingRef.current;
      if (!isRefreshing) {
        setLoading(true);
      }

      try {
        // Fetch jobs based on active tab by making multiple RPC calls
        // This is more efficient for large datasets as we only fetch relevant statuses
        let allJobs: PrintJob[] = [];

        if (activeTab === 'inProgress') {
          // Fetch pending and printing jobs separately using Promise.allSettled
          // to handle partial failures gracefully
          const [pendingSettled, printingSettled, unknownSettled] = await Promise.allSettled([
            getPrintJobs(undefined, 50, 'queued'),
            getPrintJobs(undefined, 50, 'printing'),
            getPrintJobs(undefined, 50, 'unknown'),
          ]);
          if (!isCurrent()) return;

          // Extract results, handling rejected promises
          const pendingResult = pendingSettled.status === 'fulfilled'
            ? pendingSettled.value
            : { success: false, error: 'Failed to fetch pending jobs' };
          const printingResult = printingSettled.status === 'fulfilled'
            ? printingSettled.value
            : { success: false, error: 'Failed to fetch printing jobs' };

          // A job the printer accepted but did not confirm stays here until someone has checked it.
          const unknownResult = unknownSettled.status === 'fulfilled'
            ? unknownSettled.value
            : { success: false, error: 'Failed to fetch unconfirmed jobs' };

          log.debug('In progress results', {
            pending: pendingResult.data?.length ?? 0,
            printing: printingResult.data?.length ?? 0,
          });

          if (pendingResult.success && pendingResult.data) {
            allJobs = [...allJobs, ...pendingResult.data];
          }
          if (printingResult.success && printingResult.data) {
            allJobs = [...allJobs, ...printingResult.data];
          }

          if (unknownResult.success && unknownResult.data) {
            allJobs = [...allJobs, ...unknownResult.data];
          }

          // Check for errors
          if (!pendingResult.success || !printingResult.success || !unknownResult.success) {
            const error = pendingResult.error ?? printingResult.error ?? unknownResult.error;
            log.error('Failed to fetch in-progress jobs', loggableError(error));
            if (!isRefreshing) {
              setSnackbarMessage(tr(LOAD_ERROR_KEY));
              setSnackbarVisible(true);
            }
          }
        } else {
          // Fetch completed, failed, and cancelled jobs separately using Promise.allSettled
          // to handle partial failures gracefully
          const [completedSettled, failedSettled, cancelledSettled, unknownSettled] = await Promise.allSettled([
            getPrintJobs(undefined, 50, 'completed'),
            getPrintJobs(undefined, 50, 'failed'),
            getPrintJobs(undefined, 50, 'cancelled'),
            getPrintJobs(undefined, 50, 'unknown'),
          ]);
          if (!isCurrent()) return;

          // Extract results, handling rejected promises
          const completedResult = completedSettled.status === 'fulfilled'
            ? completedSettled.value
            : { success: false, error: 'Failed to fetch completed jobs' };
          const failedResult = failedSettled.status === 'fulfilled'
            ? failedSettled.value
            : { success: false, error: 'Failed to fetch failed jobs' };
          const cancelledResult = cancelledSettled.status === 'fulfilled'
            ? cancelledSettled.value
            : { success: false, error: 'Failed to fetch cancelled jobs' };

          // Unconfirmed jobs older than the In progress window are history, still marked "Not confirmed" (filtered below).
          const unknownResult = unknownSettled.status === 'fulfilled'
            ? unknownSettled.value
            : { success: false, error: 'Failed to fetch unconfirmed jobs' };
          if (unknownResult.success && unknownResult.data) {
            allJobs = [...allJobs, ...unknownResult.data];
          }

          if (completedResult.success && completedResult.data) {
            allJobs = [...allJobs, ...completedResult.data];
          }
          if (failedResult.success && failedResult.data) {
            allJobs = [...allJobs, ...failedResult.data];
          }
          if (cancelledResult.success && cancelledResult.data) {
            allJobs = [...allJobs, ...cancelledResult.data];
          }

          // Check for errors
          if (!completedResult.success || !failedResult.success || !cancelledResult.success || !unknownResult.success) {
            const error = completedResult.error ?? failedResult.error ?? cancelledResult.error ?? unknownResult.error;
            log.error('Failed to fetch completed jobs', loggableError(error));
            if (!isRefreshing) {
              setSnackbarMessage(tr(LOAD_ERROR_KEY));
              setSnackbarVisible(true);
            }
          }
        }

        // Sort by created_at descending (most recent first)
        allJobs.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

        log.debug('Final merged jobs', { count: allJobs.length });

        setNow(serverNowMs());
        setPrintJobs(allJobs);
      } catch (error) {
        log.error('Error fetching jobs', loggableError(error));
        if (isCurrent() && !isRefreshing) {
          setSnackbarMessage(tr(LOAD_ERROR_KEY));
          setSnackbarVisible(true);
        }
      } finally {
        if (isCurrent()) setLoading(false);
      }
    }, [activeTab]);

    // One owner polls the jobs and the printer status (see usePrintJobPolling for the
    // cadence): faster while a job is queued or printing, slower when idle.
    // Which tab an unconfirmed job is on depends on its age, so the list is re-evaluated on a timer while any is shown.
    const hasUnconfirmed = fetchedJobs.some((j) => j.status === 'unknown') || stripJob !== null;
    useEffect(() => {
      if (!isOpen || !hasUnconfirmed) return;
      // A server without migration 183 sends no time (serverNowMs is null): the phone's clock keeps the recheck moving.
      const readNow = () => serverNowMs() ?? Date.now();
      let live = true;
      void Promise.resolve().then(() => {
        if (live) setNow(readNow());
      });
      const id = setInterval(() => setNow(readNow()), UNCONFIRMED_RECHECK_MS);
      return () => {
        live = false;
        clearInterval(id);
      };
    }, [isOpen, hasUnconfirmed]);

    // The strip leaves "not confirmed" in the same tick as the job leaves In progress.
    const stripExpired = stripJob !== null && isUnconfirmedExpired(stripJob, now);

    const printJobs = useMemo(
      () =>
        fetchedJobs.filter((j) => {
          if (j.status !== 'unknown') return true;
          return (activeTab === 'inProgress') !== isUnconfirmedExpired(j, now);
        }),
      [fetchedJobs, activeTab, now],
    );

    const hasActiveJob = printerStatus === 'busy' || (activeTab === 'inProgress' && printJobs.length > 0);
    const { fetchNow, updateStatusNow, refetchNow, refreshStatusNow } = usePrintJobPolling({
      isActive: isOpen,
      onFetchJobs: fetchPrintJobs,
      onUpdateStatus: updatePrinterStatus,
      hasActiveJob,
      jobsKey: activeTab,
    });

    // Handle pull-to-refresh: through the polling owner, joining reads in flight
    const handleRefresh = useCallback(async () => {
      refreshingRef.current = true;
      setRefreshing(true);
      try {
        await Promise.all([fetchNow(), updateStatusNow()]);
      } finally {
        refreshingRef.current = false;
        setRefreshing(false);
      }
    }, [fetchNow, updateStatusNow]);

    // Handle job cancellation
    const handleCancelJob = useCallback(async (jobId: string) => {
      try {
        const result = await cancelPrintJob(jobId);

        if (result.success) {
          setSnackbarMessage(tr('components.printJobs.cancelled'));
          setSnackbarVisible(true);
          // Read again after the cancel: a read already in flight was sent before it committed.
          void Promise.all([refetchNow(), refreshStatusNow()]);
        } else {
          // RECORD_FAILED: cancelled at the printer, record not updated: the list shows what the database holds, so read again.
          if (result.code === 'RECORD_FAILED') void Promise.all([refetchNow(), refreshStatusNow()]);
          // A refusal the backend explained (cannot be stopped, already finished, not confirmed) is shown as it is.
          setSnackbarMessage(result.code && result.error ? result.error : tr('components.printJobs.cancelFailed'));
          setSnackbarVisible(true);
        }
      } catch (error) {
        log.error('Error cancelling job', loggableError(error));
        setSnackbarMessage(tr('components.printJobs.cancelFailed'));
        setSnackbarVisible(true);
      }
    }, [refetchNow, refreshStatusNow]);

    // Snackbars dismiss themselves after 4 seconds
    useEffect(() => {
      if (!snackbarVisible) return undefined;
      const timer = setTimeout(() => setSnackbarVisible(false), SNACKBAR_DURATION_MS);
      return () => clearTimeout(timer);
    }, [snackbarVisible, snackbarMessage]);

    // Android back closes the sheet first
    useEffect(() => {
      if (!isOpen) return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        bottomSheetRef.current?.close();
        return true;
      });
      return () => sub.remove();
    }, [isOpen]);

    // Handle sheet changes
    const handleSheetChanges = useCallback((index: number) => {
      if (index === -1) {
        setIsOpen(false);
        onDismiss?.();
      }
    }, [onDismiss]);

    // Navigate to list screen with range filter based on job type
    const handleJobCardPress = useCallback((job: PrintJob) => {
      const rangeStart = job.document_range_start;
      const rangeEnd = job.document_range_end;

      // Determine the route based on job type
      let route = '';
      if (job.job_type.toLowerCase() === 'grn') {
        route = `/grn?rangeStart=${encodeURIComponent(rangeStart)}&rangeEnd=${encodeURIComponent(rangeEnd)}`;
      } else if (job.job_type.toLowerCase() === 'dispatch') {
        route = `/dispatch?rangeStart=${encodeURIComponent(rangeStart)}&rangeEnd=${encodeURIComponent(rangeEnd)}`;
      } else if (job.job_type.toLowerCase() === 'invoice') {
        route = `/invoices?rangeStart=${encodeURIComponent(rangeStart)}&rangeEnd=${encodeURIComponent(rangeEnd)}`;
      }

      if (route) {
        log.debug('Navigating with a range filter');
        router.push(route);
      }
    }, []);

    // Status tag: icon + word on the status background (guide §13.5)
    const renderStatusTag = (kind: StatusKind, icon: IconName, label: string) => (
      <StatusTag status={kind} icon={icon} label={label} />
    );

    // Render job card
    const renderJobCard = ({ item: job }: { item: PrintJob }) => {
      const status = JOB_STATUS[job.status] ?? JOB_STATUS.queued;
      const type = getJobType(job.job_type);
      const docCount = tr('components.printJobs.documentCount', { count: job.document_count ?? 0 });
      const typeLabel = tr(type.labelKey);
      const statusLabel = tr(status.labelKey);

      return (
        <Pressable
          onPress={() => handleJobCardPress(job)}
          style={({ pressed }) => [styles.jobCard, pressed && styles.jobCardPressed]}
          accessibilityRole="button"
          accessibilityLabel={tr('components.printJobs.jobLabel', {
            type: typeLabel,
            start: formatIdentifier(job.document_range_start),
            end: formatIdentifier(job.document_range_end),
            count: docCount,
            status: statusLabel,
          })}
          accessibilityHint={tr('components.printJobs.jobHint')}
        >
          {/* Header Row: Job Type + Status */}
          <View style={styles.jobHeader}>
            <View style={styles.typeTag}>
              <Icon name={type.icon} size={iconSize.sm} color={t.status.neutral.text} />
              <Text style={styles.typeTagText} maxFontSizeMultiplier={1.6}>
                {typeLabel}
              </Text>
            </View>
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              {renderStatusTag(status.kind, status.icon, statusLabel)}
            </View>
          </View>

          {/* Range */}
          <Text style={styles.rangeText}>
            {job.document_range_start} – {job.document_range_end}
          </Text>

          {/* Printer Info */}
          <View style={styles.printerInfo}>
            <Icon name="printer-outline" size={iconSize.sm} color={t.icon.secondary} />
            <Text style={styles.metaText}>
              {job.printer_name} · {docCount}
            </Text>
          </View>

          {/* Footer: Timestamp + Cancel Button */}
          <View style={styles.jobFooter}>
            <Text style={styles.timestampText}>{formatRelativeTime(job.created_at)}</Text>

            {/* An unconfirmed job moves to Finished after five minutes; the print service may hold it for much longer. */}
            {canCancel(job) && (activeTab === 'inProgress' || job.status === 'unknown') && (
              <Pressable
                onPress={() => handleCancelJob(job.id)}
                style={({ pressed }) => [
                  styles.cancelButton,
                  pressed && styles.cancelButtonPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={tr('components.printJobs.cancelJobLabel', { start: formatIdentifier(job.document_range_start), end: formatIdentifier(job.document_range_end) })}
              >
                <Text style={styles.cancelButtonText}>{tr('components.printJobs.cancelJob')}</Text>
              </Pressable>
            )}
          </View>

          {/* Success message strip */}
          {job.status === 'completed' && !job.error_message && (
            <View style={[styles.messageStrip, styles.messageStripPositive]}>
              <Icon name="check-circle" size={iconSize.sm} color={t.status.positive.text} />
              <Text style={[styles.messageText, { color: t.status.positive.text }]}>
                {tr('components.printJobs.printed')}
              </Text>
            </View>
          )}

          {/* Error message strip */}
          {job.error_message && (
            <View style={[styles.messageStrip, styles.messageStripNegative]}>
              <Icon name="alert-circle" size={iconSize.sm} color={t.status.negative.text} />
              <Text style={[styles.messageText, { color: t.status.negative.text }]}>
                {job.error_message}
              </Text>
            </View>
          )}
        </Pressable>
      );
    };

    // Empty state (guide §13.6)
    const renderEmpty = () => (
      <View style={styles.emptyContainer}>
        <Icon name="printer-outline" size={iconSize.hero} color={t.icon.secondary} />
        <Text style={styles.emptyTitle}>
          {activeTab === 'inProgress' ? tr('components.printJobs.emptyInProgressTitle') : tr('components.printJobs.emptyFinishedTitle')}
        </Text>
        <Text style={styles.emptySubtext}>
          {activeTab === 'inProgress'
            ? tr('components.printJobs.emptyInProgressSubtitle')
            : tr('components.printJobs.emptyFinishedSubtitle')}
        </Text>
      </View>
    );

    // Loading state
    const renderLoading = () => (
      <View style={styles.loadingContainer} accessibilityRole="progressbar" accessibilityLabel={tr('components.printJobs.loadingLabel')}>
        <ActivityIndicator size="large" color={t.brand.tint} />
        <Text style={styles.loadingText}>{tr('components.printJobs.loading')}</Text>
      </View>
    );

    const renderBackdrop = useCallback(
      (props: BottomSheetBackdropProps) => (
        <BottomSheetBackdrop
          {...props}
          {...SHEET_BACKDROP_A11Y}
          disappearsOnIndex={-1}
          appearsOnIndex={0}
          opacity={1}
          style={[props.style, { backgroundColor: t.overlay.scrim }]}
        />
      ),
      [t]
    );

    const shownStatus = stripExpired ? 'online' : printerStatus;
    const shownMessage = stripExpired ? tr('components.printJobs.message.ready') : printerMessage;
    const printer = shownStatus ? PRINTER_STATUS[shownStatus] : null;

    const renderTab = (key: 'inProgress' | 'completed', label: string, accessibilityLabel: string) => {
      const selected = activeTab === key;
      return (
        <Pressable
          style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
          onPress={() => setActiveTab(key)}
          accessibilityRole="tab"
          accessibilityLabel={accessibilityLabel}
          accessibilityState={{ selected }}
        >
          <Text style={[styles.tabText, selected && styles.tabTextSelected]}>{label}</Text>
          {selected && <View style={styles.tabIndicator} />}
        </Pressable>
      );
    };

    return (
      <>
        <BottomSheet
          {...SHEET_A11Y}
          ref={bottomSheetRef}
          index={-1}
          snapPoints={['50%', '90%']}
          enablePanDownToClose
          onChange={handleSheetChanges}
          backdropComponent={renderBackdrop}
          backgroundStyle={styles.sheetBackground}
          handleIndicatorStyle={styles.handleIndicator}
        >
          <View style={styles.contentContainer}>
            {/* Header */}
            <View style={styles.header}>
              <View style={styles.headerLeft}>
                <RefreshableTitle style={styles.title} title={tr('components.printJobs.title')} onRefresh={handleRefresh} />
                <View
                  style={styles.jobCountBadge}
                  accessible
                  accessibilityLabel={tr('components.printJobs.jobCount', { count: printJobs.length })}
                >
                  <Text style={styles.jobCountText} maxFontSizeMultiplier={1.6}>
                    {localizeDigits(String(printJobs.length))}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => bottomSheetRef.current?.close()}
                style={({ pressed }) => [styles.closeButton, pressed && styles.closeButtonPressed]}
                accessibilityRole="button"
                accessibilityLabel={tr('common.close')}
              >
                <Icon name="close" size={iconSize.lg} color={t.icon.primary} />
              </Pressable>
            </View>

            {/* Printer status */}
            <View
              style={styles.printerStatusContainer}
              accessible
              accessibilityLabel={tr('components.printJobs.printerLabel', { status: printer ? tr(printer.labelKey) : tr('components.printJobs.statusChecking'), message: shownMessage })}
            >
              <Text style={styles.printerStatusLabel}>{tr('components.printJobs.printerTitle')}</Text>
              {printer
                ? renderStatusTag(printer.kind, printer.icon, tr(printer.labelKey))
                : renderStatusTag('neutral', 'circle-outline', tr('components.printJobs.checking'))}
              {!!shownMessage && (
                <Text style={styles.printerStatusMessage}>{shownMessage}</Text>
              )}
            </View>

            {/* Tabs */}
            <View style={styles.tabContainer} accessibilityRole="tablist">
              {renderTab('inProgress', tr('components.printJobs.tabInProgress'), tr('components.printJobs.tabInProgressLabel'))}
              {renderTab('completed', tr('components.printJobs.tabFinished'), tr('components.printJobs.tabFinishedLabel'))}
            </View>

            {/* Job List */}
            {loading && printJobs.length === 0 ? (
              renderLoading()
            ) : (
              <BottomSheetFlatList
                data={printJobs}
                renderItem={renderJobCard}
                keyExtractor={(item: PrintJob) => item.id}
                ListEmptyComponent={renderEmpty}
                refreshControl={
                  <RefreshControl
                    refreshing={refreshing}
                    onRefresh={handleRefresh}
                    colors={[t.brand.tint]}
                    tintColor={t.brand.tint}
                    progressBackgroundColor={t.surface.card}
                  />
                }
                contentContainerStyle={[
                  styles.listContent,
                  { paddingBottom: space.xxl + insets.bottom },
                ]}
                showsVerticalScrollIndicator={false}
              />
            )}
          </View>
        </BottomSheet>

        {/* Snackbar (guide §13.9) */}
        {snackbarVisible && (
          <View style={[styles.snackbar, { bottom: space.xxl + insets.bottom }]}>
            <View style={styles.snackbarContent} accessibilityLiveRegion="polite">
              <Text style={styles.snackbarText}>{snackbarMessage}</Text>
              <Pressable
                onPress={() => setSnackbarVisible(false)}
                style={styles.snackbarDismiss}
                accessibilityRole="button"
                accessibilityLabel={tr('components.printJobs.dismissMessage')}
              >
                <Icon name="close" size={iconSize.md} color={t.text.inverse} />
              </Pressable>
            </View>
          </View>
        )}
      </>
    );
};

export default forwardRef(PrintJobsBottomSheet);

// ============================================================================
// Styles (docs/STYLE_GUIDE.md §13.9 bottom sheets)
// ============================================================================
const makeStyles = (t: ThemeTokens) => ({
  sheetBackground: {
    backgroundColor: t.surface.sheet,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    ...t.shadow[4],
  },
  handleIndicator: {
    backgroundColor: t.border.separator,
    width: 36,
    height: 4,
  },
  contentContainer: {
    flex: 1,
    paddingHorizontal: layout.marginCompact,
  },
  header: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget + space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  headerLeft: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    flexShrink: 1,
  },
  title: {
    ...typography.headline,
    color: t.text.primary,
  },
  jobCountBadge: {
    borderRadius: radius.pill,
    minWidth: 18,
    minHeight: 18,
    paddingHorizontal: space.s6,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    backgroundColor: t.brand.fill,
  },
  jobCountText: {
    ...typography.caption2,
    fontWeight: fontWeight.semibold,
    color: t.brand.onFill,
    fontVariant: ['tabular-nums' as const],
  },
  closeButton: {
    width: touchTarget,
    height: touchTarget,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderRadius: radius.pill,
    marginRight: -space.sm,
  },
  closeButtonPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  printerStatusContainer: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flexWrap: 'wrap' as const,
    gap: space.sm,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.divider,
  },
  printerStatusLabel: {
    ...typography.subhead,
    color: t.text.secondary,
  },
  printerStatusMessage: {
    ...typography.footnote,
    color: t.text.secondary,
    width: '100%' as const,
  },
  typeTag: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.field,
    backgroundColor: t.status.neutral.background,
  },
  typeTagText: {
    ...typography.caption1,
    fontWeight: fontWeight.semibold,
    color: t.status.neutral.text,
  },
  tabContainer: {
    flexDirection: 'row' as const,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: t.border.separator,
  },
  tab: {
    flex: 1,
    minHeight: touchTarget,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  tabPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  tabText: {
    ...typography.subhead,
    fontWeight: fontWeight.semibold,
    color: t.text.secondary,
  },
  tabTextSelected: {
    color: t.brand.tint,
  },
  tabIndicator: {
    position: 'absolute' as const,
    bottom: 0,
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: t.brand.tint,
  },
  listContent: {
    paddingTop: space.lg,
  },
  jobCard: {
    backgroundColor: t.surface.card,
    borderRadius: radius.card,
    padding: space.lg,
    marginBottom: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.border.divider,
  },
  jobCardPressed: {
    backgroundColor: t.surface.cardPressed,
  },
  jobHeader: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    marginBottom: space.md,
  },
  rangeText: {
    ...typography.headline,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
    marginBottom: space.xs,
  },
  printerInfo: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.s6,
  },
  metaText: {
    ...typography.subhead,
    color: t.text.secondary,
    flexShrink: 1,
  },
  jobFooter: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    minHeight: touchTarget,
  },
  timestampText: {
    ...typography.footnote,
    color: t.text.secondary,
  },
  cancelButton: {
    minHeight: touchTarget,
    paddingHorizontal: space.lg,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.status.negative.border,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  cancelButtonPressed: {
    backgroundColor: t.status.negative.background,
  },
  cancelButtonText: {
    ...typography.callout,
    color: t.status.negative.text,
  },
  messageStrip: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    marginTop: space.md,
    padding: space.md,
    borderRadius: radius.button,
    borderWidth: 1,
  },
  messageStripPositive: {
    backgroundColor: t.status.positive.background,
    borderColor: t.status.positive.border,
  },
  messageStripNegative: {
    backgroundColor: t.status.negative.background,
    borderColor: t.status.negative.border,
  },
  messageText: {
    ...typography.footnote,
    flex: 1,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingVertical: space.giant,
    paddingHorizontal: space.xxxl,
    gap: space.sm,
  },
  emptyTitle: {
    ...typography.title3,
    color: t.text.primary,
    textAlign: 'center' as const,
    marginTop: space.sm,
  },
  emptySubtext: {
    ...typography.subhead,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    paddingVertical: space.giant,
  },
  loadingText: {
    ...typography.subhead,
    color: t.text.secondary,
    marginTop: space.lg,
  },
  snackbar: {
    position: 'absolute' as const,
    left: space.lg,
    right: space.lg,
    zIndex: 1000,
  },
  snackbarContent: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    borderRadius: radius.button,
    paddingVertical: space.xs,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    backgroundColor: t.surface.inverse,
    ...t.shadow[3],
  },
  snackbarText: {
    ...typography.subhead,
    flex: 1,
    color: t.text.inverse,
  },
  snackbarDismiss: {
    width: touchTarget,
    height: touchTarget,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
});
