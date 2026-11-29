/**
 * Which preference sheet of Settings was open when the language changed, and the group page it was on.
 *
 * A new language rebuilds the navigation tree (docs/I18N.md, "The language
 * switch and screen state"), so the Preferences page is drawn again from the start and its
 * open sheet would close under the person's finger. The page and the sheet are noted here
 * (memory only) just before such a change. The new Preferences page takes the sheet once;
 * a rebuilt Settings screen that has focus takes the page once and opens it (WH-431).
 */
export type PreferenceSheetId = 'appearance' | 'language' | 'brand';

/** The group page the sheet is on. Only Preferences has sheets. */
export type RememberedGroup = 'preferences';

let reopen: { sheet: PreferenceSheetId; group: RememberedGroup | null } | null = null;

/** Note the sheet (and its page) to show again after the rebuild that is about to happen. */
export function rememberSheetAcrossRebuild(sheet: PreferenceSheetId, group: RememberedGroup = 'preferences'): void {
  reopen = { sheet, group };
}

/** The sheet to show on a new Preferences page, once. It also forgets the page. */
export function takeRememberedSheet(): PreferenceSheetId | null {
  const sheet = reopen?.sheet ?? null;
  reopen = null;
  return sheet;
}

/** The page a rebuilt Settings screen should open, once; the sheet stays noted for that page. */
export function takeRememberedGroup(): RememberedGroup | null {
  if (!reopen) return null;
  const group = reopen.group;
  reopen = { ...reopen, group: null };
  return group;
}
