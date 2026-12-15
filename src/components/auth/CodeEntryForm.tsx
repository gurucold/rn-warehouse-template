/**
 * The code step of a sign-in (style guide §14.8 step 2): six digit boxes
 * overlaid by a transparent TextInput in visible window bounds for reliable
 * one-time-code autofill, submit on the sixth digit, isolated countdown timers
 * (WH-596) and a way back.
 *
 * One layout for three uses: a facility's own SMS sign-in (app/otp.tsx), the
 * association's central sign-in (app/central-otp.tsx) and confirming a number
 * at a facility once to link an existing profile (app/facility-link.tsx). The
 * screens own the check of the code and what happens next.
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  AccessibilityInfo,
  type TextInputProps,
} from 'react-native';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { Button } from '@/components/ui/Button';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import { HeaderBackButton } from '@/components/ui/HeaderBackButton';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  typography,
  type ThemeTokens,
  trackedText,
} from '@/theme/tokens';

import { useInlineError } from '@/hooks/useInlineError';
import { formatMobile } from '@/utils/formatters';
import { localizeDigits, normalizeDigits, t as tr } from '@/i18n';
import { createLogger } from '@/utils/logger';
import type { ScrollViewRef, TextInputRef } from '@/types/nativeRefs';

export const CODE_LENGTH = 6;
const otpLog = createLogger('CodeEntryForm');

// Format timer display (a number: ૦-૯ in Gujarati)
function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return localizeDigits(`${mins}:${secs.toString().padStart(2, '0')}`);
}

type CodeEntryStyles = ReturnType<typeof makeStyles>;

interface OtpExpiryTextProps {
  resetKey: number;
  style: CodeEntryStyles['helperText'];
}

const OtpExpiryText = React.memo(function OtpExpiryText({
  resetKey,
  style,
}: OtpExpiryTextProps) {
  const [expiryTimer, setExpiryTimer] = useState(300); // 5 minutes
  const [syncedResetKey, setSyncedResetKey] = useState(resetKey);
  if (resetKey !== syncedResetKey) {
    setSyncedResetKey(resetKey);
    setExpiryTimer(300);
  }

  useEffect(() => {
    const timer = setInterval(() => {
      setExpiryTimer(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resetKey]);

  return (
    <Text style={style}>
      {tr('auth.otp.expiresIn', { time: formatTimer(expiryTimer) })}
    </Text>
  );
});

interface OtpResendSectionProps {
  resetKey: number;
  isRateLimited: boolean;
  countdown: string;
  resending: boolean;
  displayPhone: string;
  onResendPress: () => Promise<void>;
  styles: CodeEntryStyles;
}

const OtpResendSection = React.memo(function OtpResendSection({
  resetKey,
  isRateLimited,
  countdown,
  resending,
  displayPhone,
  onResendPress,
  styles,
}: OtpResendSectionProps) {
  const [resendTimer, setResendTimer] = useState(60);
  const [syncedResetKey, setSyncedResetKey] = useState(resetKey);
  if (resetKey !== syncedResetKey) {
    setSyncedResetKey(resetKey);
    setResendTimer(60);
  }

  useEffect(() => {
    const timer = setInterval(() => {
      setResendTimer(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resetKey]);

  const handlePress = () => {
    if (resendTimer > 0 || isRateLimited || resending) return;
    void onResendPress();
  };

  return (
    <View style={styles.resendSection}>
      <View style={styles.divider} />

      <Text style={styles.resendLabel}>
        {tr('auth.otp.notReceived')}
      </Text>

      {resendTimer > 0 || isRateLimited ? (
        <Text
          style={styles.resendTimer}
          accessible={true}
          accessibilityRole="timer"
          accessibilityLabel={
            isRateLimited
              ? tr('auth.otp.waitBeforeResending', { time: countdown })
              : tr('auth.otp.resendAvailableIn', { time: formatTimer(resendTimer) })
          }
          accessibilityLiveRegion="polite"
        >
          {isRateLimited
            ? tr('auth.rateLimit.wait', { time: countdown })
            : tr('auth.otp.resendIn', { time: formatTimer(resendTimer) })}
        </Text>
      ) : (
        <Button
          type="tertiary"
          variant="tint"
          size="auto"
          onPress={handlePress}
          disabled={resending}
          loading={resending}
          accessibilityLabel={tr('auth.otp.resend')}
          accessibilityHint={tr('auth.otp.resendHint', { phone: displayPhone })}
          accessibilityState={{
            disabled: resending,
            busy: resending,
          }}
        >
          {tr('auth.otp.resend')}
        </Button>
      )}
    </View>
  );
});

export interface CodeEntryFormProps {
  /** The number the code was sent to, as stored; shown formatted. */
  phoneNumber: string;
  /** The heading; "Verify your phone" when not given. */
  title?: string;
  /** The line above the phone number; "Enter the 6-digit code sent to" when not given. */
  lead?: string;
  /** The code is being checked. */
  verifying: boolean;
  /** Another code is being requested. */
  resending: boolean;
  /** The countdown is already in the language's digits. */
  rateLimit: { isRateLimited: boolean; countdown: string; message: string };
  /** Called with six digits, from the button or on the sixth digit. */
  onVerify: (code: string) => void | Promise<void>;
  /** Ask for another code. True when one was sent: the timers start again and the boxes empty. */
  onResend: () => Promise<boolean>;
  onBack: () => void;
  /**
   * A code made by the facility, not sent to the phone: nothing can be sent again and no countdown applies, so the
   * expiry line and the resend section are not drawn.
   */
  facilityMade?: boolean;
  /** A refusal of the code, shown under the code boxes; the typed code stays. */
  refusal?: string | null;
  /** The link under the form; "Wrong number?" when not given. */
  leave?: { label: string; accessibilityLabel: string; accessibilityHint: string };
}

export function CodeEntryForm({
  phoneNumber,
  title,
  lead,
  verifying,
  resending,
  rateLimit,
  onVerify,
  onResend,
  onBack,
  facilityMade,
  refusal,
  leave,
}: CodeEntryFormProps) {
  const [otpCode, setOtpCode] = useState('');
  const [timerResetKey, setTimerResetKey] = useState(0);
  const inputRef = useRef<TextInputRef | null>(null);
  const autoSubmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyPressFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insets = useSafeAreaInsets();
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  // A countdown is a number: ૦-૯ in Gujarati.
  const countdown = rateLimit.countdown;
  // "Verify code" pressed with fewer than six digits: told in the same line as a refusal.
  const { error: shortCode, showError: showShortCode, clearError: clearShortCode } = useInlineError();
  const codeError = shortCode ?? refusal;

  // The line under the boxes stays in view when the keyboard shortens the screen: it is scrolled to when it is
  // drawn and when the visible height changes. Its top wins when it is taller than what is left.
  const scrollRef = useRef<ScrollViewRef | null>(null);
  const viewportHeightRef = useRef(0);
  const errorPlaceRef = useRef<{ y: number; height: number } | null>(null);
  const revealError = () => {
    const place = errorPlaceRef.current;
    if (!place || viewportHeightRef.current === 0) return;
    const bottomInView = place.y + place.height + space.md - viewportHeightRef.current;
    scrollRef.current?.scrollTo({ y: Math.max(0, Math.min(place.y, bottomInView)), animated: false });
  };

  // Android reads the line as a live region; iOS has none.
  useEffect(() => {
    if (refusal && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(refusal);
  }, [refusal]);

  useEffect(() => {
    if (__DEV__) {
      otpLog.info('[WH-596 OTP] mount', { platform: Platform.OS });
    }
    if (Platform.OS === 'ios') {
      const timer = setTimeout(() => {
        if (__DEV__) {
          otpLog.info('[WH-596 OTP] delayedFocus');
        }
        inputRef.current?.focus();
      }, 200);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, []);

  useEffect(() => {
    return () => {
      if (autoSubmitTimerRef.current) {
        clearTimeout(autoSubmitTimerRef.current);
      }
      if (keyPressFallbackTimerRef.current) {
        clearTimeout(keyPressFallbackTimerRef.current);
      }
    };
  }, []);

  const submit = (code: string) => {
    if (code.length !== CODE_LENGTH) {
      showShortCode(tr(facilityMade ? 'auth.facilityCode.incompleteMessage' : 'auth.otp.incompleteMessage'));
      // A line already drawn is not laid out again, and may have been scrolled away.
      revealError();
      return;
    }
    clearShortCode();
    // One submit per code: the button must not be followed by the sixth-digit timer.
    if (autoSubmitTimerRef.current) {
      clearTimeout(autoSubmitTimerRef.current);
      autoSubmitTimerRef.current = null;
    }
    void onVerify(code);
  };

  const handleOtpChange = (value: string) => {
    if (keyPressFallbackTimerRef.current) {
      clearTimeout(keyPressFallbackTimerRef.current);
      keyPressFallbackTimerRef.current = null;
    }

    // ૦-૯ typed on a Gujarati keyboard count as 0-9; the code is stored and sent in 0-9.
    const digits = normalizeDigits(value).replace(/[^0-9]/g, '');
    let numericValue: string;
    if (digits.length > CODE_LENGTH) {
      if (
        otpCode.length === CODE_LENGTH &&
        digits.length === CODE_LENGTH + 1 &&
        digits.startsWith(otpCode)
      ) {
        if (__DEV__) {
          otpLog.info('[WH-596 OTP] onChangeText', {
            rawLen: value.length,
            digitCount: digits.length,
            nextLen: otpCode.length,
          });
        }
        return;
      }
      numericValue = digits.slice(-CODE_LENGTH);
    } else {
      numericValue = digits;
    }

    if (__DEV__) {
      otpLog.info('[WH-596 OTP] onChangeText', {
        rawLen: value.length,
        digitCount: digits.length,
        nextLen: numericValue.length,
      });
    }

    setOtpCode(numericValue);
    clearShortCode();

    if (autoSubmitTimerRef.current) {
      clearTimeout(autoSubmitTimerRef.current);
      autoSubmitTimerRef.current = null;
    }

    // Auto-submit when 6 digits are entered
    if (numericValue.length === CODE_LENGTH && !verifying) {
      autoSubmitTimerRef.current = setTimeout(() => {
        submit(numericValue);
      }, 300);
    }
  };

  const handleOtpChangeRef = useRef(handleOtpChange);
  useEffect(() => {
    handleOtpChangeRef.current = handleOtpChange;
  });

  const handleKeyPress: NonNullable<TextInputProps['onKeyPress']> = (event) => {
    const raw = event.nativeEvent.key ?? '';
    const digits = normalizeDigits(raw).replace(/[^0-9]/g, '');
    if (__DEV__) {
      otpLog.info('[WH-596 OTP] onKeyPress', {
        rawLen: raw.length,
        digitCount: digits.length,
      });
    }
    if (digits.length >= CODE_LENGTH) {
      if (keyPressFallbackTimerRef.current) {
        clearTimeout(keyPressFallbackTimerRef.current);
      }
      const candidate = digits.slice(-CODE_LENGTH);
      keyPressFallbackTimerRef.current = setTimeout(() => {
        keyPressFallbackTimerRef.current = null;
        if (__DEV__) {
          otpLog.info('[WH-596 OTP] keyPressFallback', {
            digitCount: candidate.length,
          });
        }
        handleOtpChangeRef.current(candidate);
      }, 50);
    }
  };

  const handleResendPress = useCallback(async () => {
    if (await onResend()) {
      if (autoSubmitTimerRef.current) {
        clearTimeout(autoSubmitTimerRef.current);
        autoSubmitTimerRef.current = null;
      }
      if (keyPressFallbackTimerRef.current) {
        clearTimeout(keyPressFallbackTimerRef.current);
        keyPressFallbackTimerRef.current = null;
      }
      setOtpCode('');
      clearShortCode();
      setTimerResetKey(prev => prev + 1);
      inputRef.current?.focus();
    }
  }, [onResend, clearShortCode]);

  const displayPhone = formatMobile(phoneNumber);

  return (
    <View style={[styles.container, { paddingTop: insets.top + space.sm }]}>
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />

      {/* Navigation bar - back button, outside the ScrollView */}
      <HeaderBackButton onPress={onBack} style={styles.backButton} />

      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? space.md : 0}
      >
        <ScrollView
          ref={scrollRef}
          onLayout={event => {
            viewportHeightRef.current = event.nativeEvent.layout.height;
            if (codeError) revealError();
          }}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: insets.bottom + space.max },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.content}>
            {/* A. Header Section */}
            <View
              style={styles.headerSection}
              accessible={true}
              accessibilityRole="header"
            >
              <View style={styles.iconContainer}>
                <Icon
                  name="shield-check-outline"
                  size={iconSize.xl}
                  color={t.brand.tint}
                />
              </View>
              <Text style={styles.title}>{title ?? tr('auth.otp.title')}</Text>
              <Text style={styles.description}>
                {lead ?? tr('auth.otp.sentToLead')}
              </Text>
              <Text style={styles.phoneNumber}>{displayPhone}</Text>
            </View>

            {/* B. Code Input Section */}
            <View style={styles.otpSection}>
              <Text style={styles.sectionHeader} accessibilityRole="header">
                {tr('auth.otp.codeHeader')}
              </Text>

              <View style={styles.otpContainer}>
                <View
                  style={styles.otpBoxes}
                  pointerEvents="none"
                  importantForAccessibility="no-hide-descendants"
                  accessibilityElementsHidden
                >
                  {Array.from({ length: CODE_LENGTH }, (_, index) => {
                    const digit = otpCode[index] || '';
                    const isCurrent =
                      index === otpCode.length && otpCode.length < CODE_LENGTH;

                    return (
                      <View
                        key={index}
                        style={[styles.otpBox, isCurrent && styles.otpBoxFocused]}
                      >
                        <Text style={styles.otpDigit}>{digit}</Text>
                      </View>
                    );
                  })}
                </View>

                <TextInput
                  ref={inputRef}
                  style={styles.overlayInput}
                  selectionColor={Platform.OS === 'ios' ? `${t.text.primary}03` : 'transparent'}
                  underlineColorAndroid="transparent"
                  caretHidden={Platform.OS !== 'ios'}
                  contextMenuHidden={false}
                  value={otpCode}
                  onChangeText={handleOtpChange}
                  onKeyPress={handleKeyPress}
                  onFocus={() => {
                    if (__DEV__) {
                      otpLog.info('[WH-596 OTP] onFocus');
                    }
                  }}
                  onBlur={() => {
                    if (__DEV__) {
                      otpLog.info('[WH-596 OTP] onBlur');
                    }
                  }}
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  autoComplete="sms-otp"
                  autoFocus={Platform.OS !== 'ios'}
                  editable={!verifying}
                  accessibilityLabel={tr('auth.otp.codeLabel')}
                  accessibilityHint={tr('auth.otp.codeHint', { phone: displayPhone })}
                  accessibilityValue={{
                    text: tr('auth.otp.codeProgress', { entered: otpCode.length, total: CODE_LENGTH }),
                  }}
                />
              </View>

              {/* Helper text */}
              {facilityMade ? null : (
                <OtpExpiryText resetKey={timerResetKey} style={styles.helperText} />
              )}
            </View>

            {codeError ? (
              <View
                style={styles.messageStrip}
                accessible={true}
                accessibilityRole="alert"
                accessibilityLabel={codeError}
                accessibilityLiveRegion="polite"
                testID="code-refusal"
                onLayout={event => {
                  // Measured in `content`, which starts at the top of the scrolled area.
                  const { y, height } = event.nativeEvent.layout;
                  errorPlaceRef.current = { y, height };
                  revealError();
                }}
              >
                <Icon name="alert" size={iconSize.md} color={t.status.critical.text} />
                <View style={styles.messageStripContent}>
                  <Text style={styles.messageStripTitle}>{codeError}</Text>
                </View>
              </View>
            ) : null}

            {/* C. Rate Limit Warning (Fiori critical message strip) */}
            {rateLimit.isRateLimited && (
              <View
                style={styles.messageStrip}
                accessible={true}
                accessibilityRole="alert"
                accessibilityLabel={tr('auth.rateLimit.warningLabel', { message: rateLimit.message, time: countdown })}
                accessibilityLiveRegion="polite"
              >
                <Icon name="alert" size={iconSize.md} color={t.status.critical.text} />
                <View style={styles.messageStripContent}>
                  <Text style={styles.messageStripTitle}>{rateLimit.message}</Text>
                  <Text style={styles.messageStripText}>
                    {tr('auth.rateLimit.tryAgainIn', { time: countdown })}
                  </Text>
                </View>
              </View>
            )}

            {/* D. Primary Action Button: never disabled to signal a short code (§10) */}
            <View style={styles.buttonSection}>
              <Button
                type="primary"
                size="fullWidth"
                onPress={() => submit(otpCode)}
                disabled={verifying}
                loading={verifying}
                loadingText={tr('auth.otp.verifying')}
                accessibilityLabel={tr('auth.otp.verify')}
                accessibilityHint={tr('auth.otp.verifyHint')}
                accessibilityState={{
                  disabled: verifying,
                  busy: verifying,
                }}
              >
                {tr('auth.otp.verify')}
              </Button>
            </View>

            {/* E. Resend Section */}
            {facilityMade ? null : (
              <OtpResendSection
                resetKey={timerResetKey}
                isRateLimited={rateLimit.isRateLimited}
                countdown={countdown}
                resending={resending}
                displayPhone={displayPhone}
                onResendPress={handleResendPress}
                styles={styles}
              />
            )}

            {/* F. Wrong number: back to sign-in */}
            <View style={styles.changeNumberSection}>
              <Button
                type="tertiary"
                variant="tint"
                size="auto"
                onPress={onBack}
                accessibilityLabel={leave?.accessibilityLabel ?? tr('auth.otp.wrongNumberLabel')}
                accessibilityHint={leave?.accessibilityHint ?? tr('auth.otp.wrongNumberHint')}
              >
                {leave?.label ?? tr('auth.otp.wrongNumber')}
              </Button>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

// ============================================================================
// STYLES (style guide §14.8)
// ============================================================================

const makeStyles = (t: ThemeTokens) => ({
  container: {
    flex: 1,
    backgroundColor: t.background.base,
  },

  keyboardView: {
    flex: 1,
  },

  scrollContent: {
    flexGrow: 1,
  },

  // Navigation bar - back button
  // Custom back button (same on every headerless screen): platform glyph,
  // brand.tint, no word beside it, at least touchTarget in size (§8)
  backButton: {
    alignSelf: 'flex-start' as const,
    marginLeft: space.xs,
    paddingLeft: space.xs,
  },

  content: {
    flex: 1,
    paddingHorizontal: layout.marginCompact,
    maxWidth: layout.maxFormWidth,
    width: '100%' as const,
    alignSelf: 'center' as const,
  },

  // A. Header Section
  headerSection: {
    alignItems: 'center' as const,
    marginBottom: space.lg,
    marginTop: space.sm,
  },

  iconContainer: {
    width: layout.avatar.lg,
    height: layout.avatar.lg,
    borderRadius: radius.pill,
    backgroundColor: t.brand.subtle,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    marginBottom: space.sm,
  },

  title: {
    ...typography.title1,
    color: t.text.primary,
    textAlign: 'center' as const,
    marginBottom: space.sm,
  },

  description: {
    ...typography.body,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },

  // Phone number - emphasised by weight, not colour
  phoneNumber: {
    ...typography.headline,
    color: t.text.primary,
    textAlign: 'center' as const,
    marginTop: space.xs,
    fontVariant: ['tabular-nums' as const],
  },

  // B. Code Section
  otpSection: {
    marginBottom: space.xxl,
  },

  // Section header: footnote, capitals, secondary text
  sectionHeader: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    letterSpacing: trackedText(0.5),
    color: t.text.secondary,
    marginBottom: space.lg,
  },

  otpContainer: {
    position: 'relative' as const,
    justifyContent: 'center' as const,
    marginBottom: space.lg,
    minHeight: 70,
    paddingVertical: space.sm,
  },

  otpBoxes: {
    flexDirection: 'row' as const,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    width: '100%' as const,
  },

  overlayInput: {
    position: 'absolute' as const,
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    color: `${t.text.primary}03`,
    fontSize: typography.title2.fontSize,
    backgroundColor: 'transparent' as const,
    opacity: 1,
    zIndex: 1,
  },

  // One code box; shrinks on narrow phones so six always fit
  otpBox: {
    flex: 1,
    maxWidth: 48,
    height: 56,
    borderWidth: 1,
    borderColor: t.border.field,
    borderRadius: radius.button,
    backgroundColor: t.surface.field,
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
  },
  otpBoxFocused: {
    borderWidth: 2,
    borderColor: t.border.fieldFocus,
  },

  otpDigit: {
    ...typography.title2,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
    fontVariant: ['tabular-nums' as const],
  },

  helperText: {
    ...typography.footnote,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },

  // C. Critical message strip (style guide §13.9)
  messageStrip: {
    flexDirection: 'row' as const,
    alignItems: 'flex-start' as const,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: t.status.critical.border,
    backgroundColor: t.status.critical.background,
    padding: space.md,
    marginBottom: space.xxl,
  },

  messageStripContent: {
    flex: 1,
    marginLeft: space.sm,
  },

  messageStripTitle: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    color: t.status.critical.text,
  },

  messageStripText: {
    ...typography.footnote,
    color: t.status.critical.text,
    marginTop: space.xs,
  },

  // D. Button Section
  buttonSection: {
    marginBottom: space.lg,
  },

  // E. Resend Section
  resendSection: {
    alignItems: 'center' as const,
    marginBottom: space.sm,
  },

  divider: {
    width: '100%' as const,
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.border.divider,
    marginBottom: space.xxl,
  },

  resendLabel: {
    ...typography.footnote,
    color: t.text.secondary,
    marginBottom: space.sm,
  },

  resendTimer: {
    ...typography.callout,
    color: t.text.secondary,
    fontVariant: ['tabular-nums' as const],
  },

  // F. Wrong number
  changeNumberSection: {
    alignItems: 'center' as const,
    marginTop: space.lg,
  },
});
