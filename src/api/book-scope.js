let activeBookId = null;

export function setRequestBook(id) {
  activeBookId = id ?? null;
}

export function requestBook() {
  return activeBookId;
}
