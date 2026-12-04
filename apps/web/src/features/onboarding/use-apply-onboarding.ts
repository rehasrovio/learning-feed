import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useServices } from '../../app/services.js';
import { queryKeys } from '../../data/queries.js';
import { applyOnboarding, type PickedOnboarding } from './apply-onboarding.js';

/**
 * Stores the first-run picks on the server. Afterwards the topic and source lists are
 * reloaded, so the Sources tab shows what onboarding added.
 */
export function useApplyOnboardingMutation() {
  const { feedSource } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    // A mutation is not cancelled when the screen changes; the lookup simply finishes.
    mutationFn: (picked: PickedOnboarding) =>
      applyOnboarding(feedSource, picked, new AbortController().signal),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.topics }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sources }),
      ]),
  });
}
