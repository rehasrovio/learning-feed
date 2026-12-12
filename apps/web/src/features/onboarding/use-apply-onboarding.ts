import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useServices } from '../../app/services.js';
import { queryKeys } from '../../data/queries.js';
import { applyOnboarding, type PickedOnboarding } from './apply-onboarding.js';

/**
 * Stores the first-run picks on the server. Afterwards the subjects and settings are
 * reloaded, so the Subjects tab shows what onboarding chose.
 */
export function useApplyOnboardingMutation() {
  const { feedSource } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (picked: PickedOnboarding) => applyOnboarding(feedSource, picked),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.subjects }),
        queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
      ]),
  });
}
