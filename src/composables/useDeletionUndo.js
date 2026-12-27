import api from '../api/index.js';
import { useToast } from './useToast.js';

export function recoveryErrorMessage(error) {
  const details = (error.details ?? [])
    .slice(0, 3)
    .map((detail) => `${detail.field}: ${detail.message}`)
    .join(' ');
  return [error.message, details].filter(Boolean).join(' ');
}

export function useDeletionUndo() {
  const { toast } = useToast();
  return function showDeletionUndo(recovery, type, refresh) {
    const message = `${type[0].toUpperCase()}${type.slice(1)} deleted.`;
    if (!recovery?.token) {
      toast.success(message);
      return;
    }
    toast.action(message, {
      label: 'Undo',
      async run() {
        try {
          if (type === 'book') await api.books.restore(recovery.token);
          else await api.recovery.restore(recovery.token);
          toast.success('Item restored.');
        } catch (error) {
          toast.error(
            `${recoveryErrorMessage(error)} Check the recovery list for retained items.`,
          );
          return;
        }
        try {
          await refresh?.();
        } catch (error) {
          toast.error(`Item restored. Refresh failed. ${error.message}`);
        }
      },
    });
  };
}
