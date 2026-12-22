/**
 * The one dialog of a full-screen form (WH-706), drawn inside the form's own Modal: on iPhone one from outside is refused while
 * the form is up. What an answer does runs once the dialog has gone, as nothing can be opened over one that is still closing.
 */
import { useRef, useState } from 'react';
import { Platform } from 'react-native';
import type { ConfirmDialogProps } from '@/components/ConfirmDialog';
import { t as tr } from '@/i18n';

export interface FormQuestion {
  title: string;
  message?: string;
  confirmText: string;
  /** "Cancel" by default; empty for a message with one button. */
  cancelText?: string;
  middleText?: string;
  variant?: ConfirmDialogProps['variant'];
  onConfirm?: () => void;
  onMiddle?: () => void;
}

export function useFormDialog() {
  const [question, setQuestion] = useState<FormQuestion | null>(null);
  const [visible, setVisible] = useState(false);
  const afterwards = useRef<(() => void) | null>(null);

  const answer = (run?: () => void) => {
    setVisible(false);
    if (Platform.OS === 'ios') afterwards.current = run ?? null;
    else run?.();
  };
  const ask = (next: FormQuestion) => {
    setQuestion(next);
    setVisible(true);
  };
  const say = (title: string, message: string) => ask({ title, message, confirmText: tr('common.ok'), cancelText: '' });

  const dialog: ConfirmDialogProps | null = question && {
    visible,
    title: question.title,
    message: question.message ?? '',
    confirmText: question.confirmText,
    cancelText: question.cancelText,
    middleText: question.middleText,
    variant: question.variant,
    onConfirm: () => answer(question.onConfirm),
    onMiddle: question.onMiddle ? () => answer(question.onMiddle) : undefined,
    onCancel: () => answer(),
    onDismissed: () => {
      const run = afterwards.current;
      afterwards.current = null;
      run?.();
    },
  };

  return { ask, say, dialog };
}
