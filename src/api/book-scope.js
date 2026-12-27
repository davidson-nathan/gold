let activeBookId = null;
export const entrySessions = new Map();

export function setRequestBook(id) {
  if (activeBookId !== (id ?? null)) entrySessions.clear();
  activeBookId = id ?? null;
}

export function requestBook() {
  return activeBookId;
}

let draftGuard = null;

export function registerEntryDraftGuard(guard) {
  draftGuard = guard;
  return () => {
    if (draftGuard === guard) draftGuard = null;
  };
}

export async function guardBookSwitch() {
  return draftGuard ? draftGuard() : true;
}
