import { isDeepStrictEqual } from 'node:util';
import { AppError } from '../errors.js';
import { validateStore } from '../store/schema.js';

function conflict(message, details) {
  return new AppError('UNDO_CONFLICT', 409, message, details);
}

/** Recovery records live in the active book's database and are consumed on commit. */
export function restoreDeletion({ store }, token) {
  return store
    .restoreDeletion(token, (draft, record) => {
      const collection =
        record.type === 'account'
          ? 'accounts'
          : record.type === 'transaction'
            ? 'transactions'
            : null;
      if (!collection)
        throw conflict('This recovery item has an unsupported type.');
      const entity = record.payload[record.type];
      if (draft[collection].some((item) => item.id === entity.id))
        throw conflict(
          'An item with this identifier already exists. Keep the existing item or discard the recovery record.',
        );
      draft[collection].push(structuredClone(entity));
      if (record.type === 'transaction') {
        for (const previous of record.payload.contributions) {
          const current = draft.contributions.find(
            (item) => item.id === previous.id,
          );
          if (!current || !isDeepStrictEqual(current, previous))
            throw conflict(
              'A linked contribution was removed or changed. Resolve the contribution conflict before restoring.',
            );
          current.transactionId = entity.id;
        }
      }
      try {
        validateStore(draft);
      } catch (error) {
        throw conflict(
          'The item cannot be restored because its references or data conflict with the current book.',
          error.details,
        );
      }
    })
    .then(() => ({ restored: true }));
}
