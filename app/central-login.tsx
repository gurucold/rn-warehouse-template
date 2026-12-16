/**
 * Central sign-in (style guide §14.8 step 1, docs/CENTRAL_LOGIN.md): the
 * person proves who they are once, to the association's identity service.
 * Shown only in a build that names the central origin. The layout is the
 * facility sign-in's: src/components/auth/PhoneSignInForm.tsx.
 */
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { router } from 'expo-router';
import { PhoneSignInForm, isValidMobile, toInternationalMobile } from '@/components/auth/PhoneSignInForm';
import { useRateLimitCountdown } from '@/hooks/useRateLimitCountdown';
import { useInlineError } from '@/hooks/useInlineError';
import { useCentralState } from '@/hooks/useCentralState';
import { setCentralState } from '@/config/centralState';
import { requestCentralCode } from '@/config/centralSession';
import { getCentralLoginConfig } from '@/config/envConfig';
import { hasAcceptedTerms } from '@/config/centralTerms';
import { SignOutReasonStrip } from '@/components/central/SignOutReasonStrip';
import { CantSendStrip } from '@/components/central/CantSendStrip';
import { showAlert } from '@/utils/alert';
import { localizeDigits, t as tr } from '@/i18n';
import { getLanguage, onLanguageChange } from '@/i18n/language';
import { clearSignInDraft, readSignInDraft, saveSignInDraft } from '@/utils/signInDraft';

/** The failures that mean the service cannot send a code now (not a wait it named, not a mistake in the number). */
const CANT_SEND_CODES: readonly string[] = ['network', 'timeout', 'unavailable', 'sms_unavailable', 'failed'];

export default function CentralLoginScreen() {
  const central = useCentralState();
  const language = useSyncExternalStore(onLanguageChange, getLanguage, getLanguage);
  // The draft of a half-typed number is kept per sign-in service, as the facility sign-in keeps it per facility.
  const draftKey = getCentralLoginConfig()?.origin ?? 'central';
  const [phoneNumber, setPhoneNumberState] = useState(() => readSignInDraft(draftKey));
  // What is wrong with the number, said under the field until it is typed in again.
  const { error: phoneError, showError: showPhoneError, clearError: clearPhoneError } = useInlineError();
  const prevLanguageRef = useRef(language);
  useEffect(() => {
    if (prevLanguageRef.current !== language) {
      prevLanguageRef.current = language;
      clearPhoneError();
    }
  }, [language, clearPhoneError]);
  const setPhoneNumber = useCallback((value: string) => {
    setPhoneNumberState(value);
    saveSignInDraft(value, draftKey);
    clearPhoneError();
  }, [draftKey, clearPhoneError]);
  const typedNumber = useRef(phoneNumber);
  useEffect(() => {
    typedNumber.current = phoneNumber;
  }, [phoneNumber]);
  useEffect(() => {
    const languageAtMount = language;
    saveSignInDraft(typedNumber.current, draftKey);
    // Leaving for another screen forgets the number; a rebuild or toggle to a new language keeps it.
    return () => {
      if (getLanguage() === languageAtMount) clearSignInDraft();
    };
  }, [draftKey, language]);

  const [busy, setBusy] = useState(false);
  // The service could not send a code (error, outage, no answer in time): the facility's own SMS sign-in is offered.
  const [cantSend, setCantSend] = useState(false);
  // The first sign-in of a NUMBER on this phone: the terms are accepted with a tick.
  // The box is shown unless the number on screen is the one the store was asked
  // about and it has accepted before; a number just typed therefore shows the box
  // in the very frame it appears, never a stale answer for the previous number.
  const [checked, setChecked] = useState<{ number: string; accepted: boolean } | null>(null);
  const alreadyAccepted = checked?.number === phoneNumber && checked.accepted;
  const termsNeeded = !alreadyAccepted;
  const [termsAccepted, setTermsAccepted] = useState(false);
  // "Send code" was tapped with the box unticked: the line under the box says to tick it.
  const [termsError, setTermsError] = useState(false);
  useEffect(() => {
    let active = true;
    void hasAcceptedTerms(phoneNumber).then(accepted => {
      if (active) setChecked({ number: phoneNumber, accepted });
    });
    return () => { active = false; };
  }, [phoneNumber]);

  // A session the service ended is explained once.
  const endedMessage = central.endedMessage;
  useEffect(() => {
    if (!endedMessage) return;
    setCentralState({ endedMessage: null });
    showAlert(tr('central.signIn.endedTitle'), endedMessage);
  }, [endedMessage]);

  const { isRateLimited, secondsRemaining, countdownText, message: rateLimitMessage, triggerRateLimit } = useRateLimitCountdown();
  // A countdown is a number: ૦-૯ in Gujarati.
  const countdown = localizeDigits(countdownText);

  const sendCode = async () => {
    if (isRateLimited || busy) return;
    if (termsNeeded && !termsAccepted) {
      setTermsError(true);
      return;
    }
    if (!phoneNumber.trim()) {
      showPhoneError(tr('auth.login.enterMobileMessage'));
      return;
    }
    if (!isValidMobile(phoneNumber)) {
      showPhoneError(tr('auth.login.checkMobileMessage'));
      return;
    }
    clearPhoneError();
    const formattedPhone = toInternationalMobile(phoneNumber);
    setBusy(true);
    try {
      const result = await requestCentralCode(formattedPhone);
      if (result.ok) {
        setCantSend(false);
        setCentralState({ signInPhone: formattedPhone });
        router.push('/central-otp');
      } else if (result.retryAfterSeconds) {
        // A wait the service named: count it down instead of an alert.
        triggerRateLimit(result.retryAfterSeconds * 1000, result.message);
      } else if (CANT_SEND_CODES.includes(result.code)) {
        setCantSend(true);
      } else {
        setCantSend(false);
        showAlert(tr('auth.login.couldNotSendTitle'), result.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <PhoneSignInForm
      phoneNumber={phoneNumber}
      onChangePhone={setPhoneNumber}
      phoneError={phoneError}
      busy={busy}
      rateLimit={{ isRateLimited, countdown, message: rateLimitMessage, secondsRemaining: isRateLimited ? secondsRemaining : undefined }}
      onSubmit={() => { void sendCode(); }}
      terms={{
        accepted: alreadyAccepted || termsAccepted,
        locked: alreadyAccepted,
        onToggle: () => {
          if (alreadyAccepted) return;
          setTermsError(false);
          setTermsAccepted(value => !value);
        },
        error: termsNeeded && termsError,
        onBlocked: () => setTermsError(true),
      }}
      onOpenTerms={() => router.push('/terms-of-service')}
      onOpenPrivacy={() => router.push('/privacy-policy')}
      banner={<>
        <SignOutReasonStrip />
        {cantSend ? <CantSendStrip onPress={() => router.push({ pathname: '/facility-code', params: { mode: 'sms' } })} /> : null}
      </>}
      alternative={{
        label: tr('auth.facilityCode.link'),
        hint: tr('auth.facilityCode.linkHint'),
        onPress: () => router.push('/facility-code'),
        testID: 'sign-in-with-facility-code',
      }}
    />
  );
}
