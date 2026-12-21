/**
 * The clash draft the open new GRN form was opened from (WH-693), as the form last showed it: read by the queued Save, which
 * names the draft's first refused request key and removes the draft in the same step. Set by the GRN form; null otherwise.
 */
import { registerSessionScoped } from '@/config/sessionScopedRegistry';

export interface OpenDraftLink {
  id: string;
  firstRequestKey: string;
}

let link: OpenDraftLink | null = null;
registerSessionScoped('open-clash-draft', () => {
  link = null;
});

export function setOpenDraftLink(next: OpenDraftLink | null): void {
  link = next;
}

export const getOpenDraftLink = (): OpenDraftLink | null => link;
