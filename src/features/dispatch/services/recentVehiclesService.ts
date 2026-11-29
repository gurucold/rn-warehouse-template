/**
 * The vehicles on the keyboard strip of the Dispatch form (WH-444): the customer's last five different registrations
 * from their own dispatches at this facility, newest first.
 *
 * A backend that has `get_recent_vehicles` (feature `recentVehicles`) answers `{ success, data: string[] }`, already
 * normalised. An older backend has only the one suggestion of `getTopVehicleSuggestion`, which is shown as the only chip.
 * The call is kept here, in one place, so a change of the function's name or shape touches nothing else.
 */
import { backendHasFeature } from '@/config/backendFeatures';
import { getAuthenticatedClient } from '@/config/supabaseConfig';
import { executeRPC } from '@/utils/serviceErrorHandler';
import { getTopVehicleSuggestion } from '@/services/vehicle-suggestion-service';
import { t } from '@/i18n';

/** A registration worth a chip: it has a letter or a digit; an empty or placeholder value ("—", "-") is never offered. */
export const isVehicleChip = (value: string): boolean => /[\p{L}\p{N}]/u.test(value);

/** What the strip shows for at most one customer: a failed read throws, so the form can say nothing and keep typing working. */
export async function getRecentVehicles(customerId: string): Promise<string[]> {
  if (!backendHasFeature('recentVehicles')) {
    const top = await getTopVehicleSuggestion('', customerId);
    return top && isVehicleChip(top) ? [top] : [];
  }
  const result = await executeRPC<unknown, string[]>(
    getAuthenticatedClient,
    'get_recent_vehicles',
    { p_customer_id: customerId },
    {
      context: 'RecentVehiclesService.getRecentVehicles',
      errorMessage: t('errors.dispatch.vehicleSuggestionsFailed'),
      // The answer is `{ success, data: string[] }`: the list is `data`.
      transform: (list) =>
        Array.isArray(list) ? list.filter((value): value is string => typeof value === 'string' && isVehicleChip(value)).slice(0, 5) : [],
    }
  );
  if (!result.success) throw new Error(result.error ?? t('errors.dispatch.vehicleSuggestionsFailed'));
  return result.data ?? [];
}
