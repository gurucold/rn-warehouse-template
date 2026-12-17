/**
 * The phone number step of a sign-in (style guide §14.8 step 1): compact Sign in
 * header, the fixed +91 field, terms checkbox (on central first sign-in) and
 * "Send code".
 *
 * One layout for both sign-ins: a facility's own SMS sign-in (app/login.tsx,
 * with the facility line on top) and the association's central sign-in
 * (app/central-login.tsx, with the terms tick on a first sign-in). The screens
 * own the number, the request and what happens next; this component only draws.
 */
import React, { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo,
  AppState,
  type AppStateStatus,
  View,
  Text,
  StyleSheet,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Pressable,
} from 'react-native';
import * as ExpoRouter from 'expo-router';
import { EdgeToEdgeStatusBar } from '@/components/EdgeToEdgeStatusBar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '@expo/vector-icons/MaterialCommunityIcons';
import { PhoneInput } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { groupMobileDigits, limitMobileDigits } from '@/utils/mobileGrouping';
import { useThemedStyles, useTokens } from '@/hooks/useTheme';
import {
  fontWeight,
  iconSize,
  layout,
  radius,
  space,
  touchTarget,
  typography,
  type ThemeTokens,
  trackedText,
} from '@/theme/tokens';
import { t as tr } from '@/i18n';
import { getLanguage, onLanguageChange } from '@/i18n/language';
import type { TextInputRef } from '@/types/nativeRefs';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { RateLimitStrip, formatWaitCompact } from '@/components/auth/RateLimitStrip';

/** Splits the agreement sentence at its two link placeholders, keeping them. */
const AGREEMENT_LINKS = /(\{\{terms\}\}|\{\{privacy\}\})/;

/** Read route focus when inside an Expo Router navigator; default to focused in minimal test mocks. */
const useOptionalIsFocused: () => boolean =
  typeof ExpoRouter.useIsFocused === 'function' ? ExpoRouter.useIsFocused : () => true;

/** Ten digits, or twelve that begin with 91. */
export const isValidMobile = (phone: string): boolean => {
  const digitsOnly = phone.replace(/\D/g, '');
  if (digitsOnly.length === 10) {
    return true;
  } else if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
    return true;
  }
  return false;
};

/** `+91` and ten digits. */
export const toInternationalMobile = (phone: string): string => {
  const digitsOnly = phone.replace(/\D/g, '');
  if (digitsOnly.length === 10) {
    return `+91${digitsOnly}`;
  } else if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
    return `+${digitsOnly}`;
  }
  return phone;
};

export interface PhoneSignInFormProps {
  /** The facility this sign-in is for, with its "Change" action. Central sign-in passes none. */
  facility?: { name: string; host: string; onChange: () => void; changeLabel: string };
  /** A line under the subtitle. */
  note?: string;
  /** A strip at the very top, under the status bar (the reason of an earlier sign-out). */
  banner?: React.ReactNode;
  /** Digits only, as typed. */
  phoneNumber: string;
  onChangePhone: (digits: string) => void;
  /** What is wrong with the number, shown under the field (style guide §10). */
  phoneError?: string | null;
  /** A code is being requested. */
  busy: boolean;
  /** The countdown is already in the language's digits. */
  rateLimit: { isRateLimited: boolean; countdown: string; message: string; secondsRemaining?: number };
  onSubmit: () => void;
  /**
   * Shown as a tick box. "Send code" stays pressable while it is unticked: a tap sends nothing, moves the focus to the
   * box and calls `onBlocked`; `error` then shows "Tick the box above to continue." under the box (style guide §10).
   * `locked` shows an already-accepted number's consent as auto-ticked and disabled so the button never jumps.
   */
  terms?: { accepted: boolean; locked?: boolean; onToggle: () => void; error?: boolean; onBlocked?: () => void };
  onOpenTerms: () => void;
  onOpenPrivacy: () => void;
  /** A link under the button, for another way to sign in (central sign-in: a code from the facility). */
  alternative?: { label: string; hint: string; onPress: () => void; testID?: string };
  /** Replaces the sentence under the title ("Enter your mobile number to get a one-time code."). */
  subtitle?: string;
  /** Replaces "Send code" on the button, with the label for the busy state. */
  submitLabel?: { label: string; busy: string; hint: string };
}

export function PhoneSignInForm({
  facility,
  note,
  banner,
  phoneNumber,
  onChangePhone,
  phoneError,
  busy,
  rateLimit,
  onSubmit,
  terms,
  onOpenTerms,
  onOpenPrivacy,
  alternative,
  subtitle,
  submitLabel,
}: PhoneSignInFormProps) {
  const insets = useSafeAreaInsets();
  const t = useTokens();
  const styles = useThemedStyles(makeStyles);
  const language = useSyncExternalStore(onLanguageChange, getLanguage, getLanguage);
  // A countdown is a number: ૦-૯ in Gujarati.
  const countdown = rateLimit.countdown;
  const compactCountdown =
    rateLimit.secondsRemaining !== undefined && rateLimit.secondsRemaining > 0
      ? formatWaitCompact(rateLimit.secondsRemaining, countdown)
      : countdown;
  const isScreenFocused = useOptionalIsFocused();
  const isScreenFocusedRef = useRef(isScreenFocused);
  const termsMissing = Boolean(terms && !terms.accepted);
  const termsDisabled = busy || Boolean(terms?.locked);
  const canAutoFocus = !busy && !rateLimit.isRateLimited;
  const canAutoFocusRef = useRef(canAutoFocus);
  const termsRef = useRef<React.ComponentRef<typeof Pressable>>(null);
  const phoneInputRef = useRef<TextInputRef | null>(null);
  const refocusFrameRef = useRef<number | null>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevLanguageRef = useRef(language);
  const appStateRef = useRef(AppState.currentState);

  useEffect(() => {
    isScreenFocusedRef.current = isScreenFocused;
  }, [isScreenFocused]);

  useEffect(() => {
    canAutoFocusRef.current = canAutoFocus;
  }, [canAutoFocus]);

  const clearScheduledFocus = useCallback(() => {
    if (focusTimerRef.current !== null) {
      clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
  }, []);

  const clearRefocusFrame = useCallback(() => {
    if (refocusFrameRef.current !== null) {
      cancelAnimationFrame(refocusFrameRef.current);
      refocusFrameRef.current = null;
    }
  }, []);

  const scheduleFocus = useCallback((delayMs: number) => {
    clearScheduledFocus();
    focusTimerRef.current = setTimeout(() => {
      focusTimerRef.current = null;
      if (canAutoFocusRef.current && isScreenFocusedRef.current) {
        phoneInputRef.current?.focus();
      }
    }, delayMs);
  }, [clearScheduledFocus]);

  // Focus on mount and when returning via navigation; cancel pending focus on blur.
  useEffect(() => {
    if (isScreenFocused) {
      scheduleFocus(Platform.OS === 'ios' ? 150 : 50);
    } else {
      clearScheduledFocus();
      clearRefocusFrame();
    }
  }, [isScreenFocused, scheduleFocus, clearScheduledFocus, clearRefocusFrame]);

  // Refocus after language switches (including post-LayoutAnimation settle).
  useEffect(() => {
    if (prevLanguageRef.current === language) return;
    prevLanguageRef.current = language;
    if (canAutoFocusRef.current && isScreenFocusedRef.current) {
      phoneInputRef.current?.focus();
      scheduleFocus(80);
    }
  }, [language, scheduleFocus]);

  // Refocus when returning from another app or the App Switcher.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const wasInactive = appStateRef.current !== 'active';
      appStateRef.current = nextState;
      if (wasInactive && nextState === 'active' && isScreenFocusedRef.current && canAutoFocusRef.current) {
        scheduleFocus(150);
      }
    });
    return () => {
      subscription.remove();
    };
  }, [scheduleFocus]);

  useEffect(() => {
    return () => {
      clearScheduledFocus();
      clearRefocusFrame();
    };
  }, [clearScheduledFocus, clearRefocusFrame]);

  const handleBeforeLanguageChange = () => {
    clearRefocusFrame();
    if (!canAutoFocusRef.current || !isScreenFocusedRef.current) return;
    refocusFrameRef.current = requestAnimationFrame(() => {
      refocusFrameRef.current = null;
      if (canAutoFocusRef.current && isScreenFocusedRef.current) {
        phoneInputRef.current?.focus();
      }
    });
    scheduleFocus(80);
  };
  // Tapping "Send code" goes through here.
  const submit = () => {
    if (termsMissing) {
      terms?.onBlocked?.();
      if (termsRef.current) AccessibilityInfo.sendAccessibilityEvent(termsRef.current, 'focus');
      return;
    }
    if (isValidMobile(phoneNumber)) Keyboard.dismiss();
    onSubmit();
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <EdgeToEdgeStatusBar barStyle={t.statusBarStyle} />
      {banner}

      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: insets.bottom + space.xxl },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Fiori: Welcome Screen Content */}
          <View style={styles.content}>
            {/* Language: English or Gujarati at the very top above Sign in */}
            <LanguageSwitch style={styles.languageSwitch} keepKeyboardOpen onBeforeChange={handleBeforeLanguageChange} />

            {/* Facility line: which warehouse this sign-in is for. Central sign-in has none. */}
            {facility ? (
              <View style={styles.facilityRow}>
                <Icon name="office-building-outline" size={iconSize.md} color={t.icon.secondary} />
                <View style={styles.facilityText}>
                  <Text style={styles.facilityName} numberOfLines={1}>
                    {facility.name || tr('auth.login.noWarehouse')}
                  </Text>
                  {facility.host ? (
                    <Text style={styles.facilityHost} numberOfLines={1}>
                      {facility.host}
                    </Text>
                  ) : null}
                </View>
                <Pressable
                  onPress={facility.onChange}
                  accessibilityRole="button"
                  accessibilityLabel={facility.changeLabel}
                  style={({ pressed }) => [styles.facilityChangeButton, pressed && styles.facilityChangePressed]}
                >
                  <Text style={styles.facilityChange}>{tr('common.change')}</Text>
                </Pressable>
              </View>
            ) : null}

            {/* A. Welcome Message Section */}
            <View
              style={styles.welcomeSection}
              accessible={true}
              accessibilityRole="header"
            >
              <Text style={styles.welcomeTitle}>{tr('auth.signIn')}</Text>
              <Text style={styles.welcomeSubtitle}>
                {subtitle ?? tr('auth.login.subtitle')}
              </Text>
              {note ? <Text style={[styles.welcomeSubtitle, styles.note]}>{note}</Text> : null}
            </View>

            {/* C. Rate Limit Warning (Fiori critical message strip) */}
            {rateLimit.isRateLimited && (
              <RateLimitStrip
                secondsRemaining={rateLimit.secondsRemaining}
                countdown={countdown}
              />
            )}

            {/* D. Form Section */}
            <View style={styles.formSection}>
              {/* Fiori Section Header */}
              <Text style={styles.sectionHeader} accessibilityRole="header">
                {tr('auth.login.mobileHeader')}
              </Text>

              <PhoneInput
                ref={phoneInputRef}
                placeholder="98765 43210"
                value={groupMobileDigits(phoneNumber)}
                onChangeText={(text) => onChangePhone(limitMobileDigits(text))}
                editable={!busy && !rateLimit.isRateLimited}
                autoFocus={Platform.OS !== 'ios' && canAutoFocus && isScreenFocused}
                accessibilityLabel={tr('common.mobileNumber')}
                accessibilityHint={phoneError ?? tr('auth.login.countryCodeHint', { code: '+91' })}
                error={phoneError ?? undefined}
                autoComplete="tel-national"
                textContentType="telephoneNumber"
                last
                leftIcon={
                  <View style={styles.countryCode}>
                    <Text style={styles.countryCodeText}>+91</Text>
                  </View>
                }
              />
            </View>

            {/* First sign-in on this phone: the terms are accepted with a tick (central sign-in) */}
            {terms ? (
              <Pressable
                ref={termsRef}
                style={[styles.termsRow, terms.locked && styles.termsRowLocked]}
                onPress={terms.onToggle}
                disabled={termsDisabled}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: terms.accepted, disabled: termsDisabled }}
                accessibilityLabel={tr('central.signIn.acceptTerms')}
                accessibilityHint={terms.locked ? undefined : tr('central.signIn.acceptTermsHint')}
                testID="accept-terms"
              >
                <View style={[styles.checkbox, terms.accepted && styles.checkboxChecked]}>
                  {terms.accepted ? <Icon name="check" size={iconSize.sm} color={t.brand.onFill} /> : null}
                </View>
                <Text style={styles.termsLabel}>{tr('central.signIn.acceptTerms')}</Text>
              </Pressable>
            ) : null}
            {terms?.error && termsMissing ? (
              <Text
                style={styles.termsError}
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                testID="accept-terms-error"
              >
                {tr('central.signIn.acceptFirst')}
              </Text>
            ) : null}

            {/* E. Primary Action Button (full width) */}
            <View style={styles.buttonSection}>
              <Button
                type="primary"
                size="fullWidth"
                onPress={submit}
                disabled={busy || rateLimit.isRateLimited}
                loading={busy}
                loadingText={submitLabel?.busy ?? tr('auth.login.sendingCode')}
                accessibilityLabel={
                  rateLimit.isRateLimited
                    ? tr('auth.login.waitBeforeSending', { time: compactCountdown })
                    : (submitLabel?.label ?? tr('auth.login.sendCode'))
                }
                accessibilityHint={termsMissing ? tr('central.signIn.acceptFirst') : (submitLabel?.hint ?? tr('auth.login.sendCodeHint'))}
                accessibilityState={{
                  disabled: busy || rateLimit.isRateLimited,
                  busy: busy,
                }}
              >
                {rateLimit.isRateLimited ? tr('auth.rateLimit.wait', { time: compactCountdown }) : (submitLabel?.label ?? tr('auth.login.sendCode'))}
              </Button>
              {alternative ? (
                <Button
                  type="tertiary"
                  variant="tint"
                  size="fullWidth"
                  onPress={alternative.onPress}
                  disabled={busy}
                  accessibilityLabel={alternative.label}
                  accessibilityHint={alternative.hint}
                  testID={alternative.testID}
                >
                  {alternative.label}
                </Button>
              ) : null}
            </View>

            {/* F. Footer Section */}
            <View
              style={styles.footerSection}
              accessible={true}
              accessibilityRole="text"
            >
              <View style={styles.footerDivider} />
              <Text style={styles.footerText}>
                {/* One sentence per language; the two links sit where its placeholders are. */}
                {tr('auth.legal.agreement').split(AGREEMENT_LINKS).map((part, index) => {
                  if (part === '{{terms}}') {
                    return (
                      <Text
                        key={index}
                        style={styles.footerLink}
                        onPress={onOpenTerms}
                        accessibilityRole="link"
                        accessibilityLabel={tr('auth.legal.termsOfService')}
                      >
                        {tr('auth.legal.termsOfService')}
                      </Text>
                    );
                  }
                  if (part === '{{privacy}}') {
                    return (
                      <Text
                        key={index}
                        style={styles.footerLink}
                        onPress={onOpenPrivacy}
                        accessibilityRole="link"
                        accessibilityLabel={tr('auth.legal.privacyPolicy')}
                      >
                        {tr('auth.legal.privacyPolicy')}
                      </Text>
                    );
                  }
                  return part;
                })}
              </Text>
              {/* The two pages are not translated: say so where they are linked. */}
              {language === 'gu' && (
                <Text style={[styles.footerText, styles.footerNote]}>{tr('auth.legal.englishOnly')}</Text>
              )}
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
    paddingTop: space.md,
  },

  // Centred form column, at most layout.maxFormWidth wide
  content: {
    paddingHorizontal: layout.marginCompact,
    maxWidth: layout.maxFormWidth,
    width: '100%' as const,
    alignSelf: 'center' as const,
  },

  // Facility line - compact, secondary to the sign-in form
  facilityRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    paddingLeft: space.lg,
    paddingRight: space.xs,
    paddingVertical: space.xs,
    borderRadius: radius.button,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.border.divider,
    backgroundColor: t.surface.card,
    marginBottom: space.lg,
  },
  facilityText: {
    flex: 1,
  },
  facilityName: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
  },
  facilityHost: {
    ...typography.caption1,
    color: t.text.secondary,
  },
  facilityChangeButton: {
    minHeight: touchTarget,
    minWidth: touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.button,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  facilityChangePressed: {
    backgroundColor: t.brand.subtle,
  },
  facilityChange: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    color: t.brand.tint,
  },

  welcomeSection: {
    alignItems: 'center' as const,
    marginBottom: space.lg,
  },

  welcomeTitle: {
    ...typography.title1,
    color: t.text.primary,
    textAlign: 'center' as const,
    marginBottom: space.xs,
  },

  welcomeSubtitle: {
    ...typography.subhead,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },

  note: {
    marginTop: space.xs,
  },

  // Terms checkbox (style guide §13.4): the whole row is the target
  termsRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    minHeight: touchTarget,
    marginBottom: space.md,
  },
  termsRowLocked: {
    opacity: t.interaction.disabledOpacity,
  },
  checkbox: {
    width: space.xxl,
    height: space.xxl,
    borderRadius: radius.field,
    borderWidth: 2,
    borderColor: t.border.field,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  checkboxChecked: {
    backgroundColor: t.brand.fill,
    borderColor: t.brand.fill,
  },
  termsError: {
    ...typography.footnote,
    color: t.status.negative.text,
    marginTop: space.xs,
    marginBottom: space.sm,
  },
  termsLabel: {
    ...typography.subhead,
    color: t.text.primary,
    flex: 1,
  },

  // Fixed country code inside the phone field
  countryCode: {
    paddingRight: space.sm,
    marginRight: space.xs,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: t.border.divider,
  },
  countryCodeText: {
    ...typography.body,
    fontWeight: fontWeight.semibold,
    color: t.text.primary,
  },

  formSection: {
    marginBottom: space.md,
  },

  // Section header: footnote, capitals, secondary text
  sectionHeader: {
    ...typography.footnote,
    fontWeight: fontWeight.semibold,
    letterSpacing: trackedText(0.5),
    color: t.text.secondary,
    marginBottom: space.sm,
  },

  buttonSection: {
    marginBottom: space.lg,
    gap: space.sm,
  },

  footerSection: {
    alignItems: 'center' as const,
    marginTop: space.lg,
  },

  footerDivider: {
    width: '100%' as const,
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.border.divider,
    marginBottom: space.lg,
  },

  footerText: {
    ...typography.caption1,
    color: t.text.secondary,
    textAlign: 'center' as const,
  },

  footerLink: {
    ...typography.caption1,
    color: t.brand.tint,
    textDecorationLine: 'underline' as const,
  },

  footerNote: {
    marginTop: space.xs,
  },

  languageSwitch: {
    marginBottom: space.lg,
  },
});
