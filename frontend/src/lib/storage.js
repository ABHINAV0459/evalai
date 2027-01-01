/* Keep things in this browser, so refreshing the page does not lose them. */
export function loadSaved(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveInBrowser(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // the browser's storage is full or turned off
  }
}

export function removeSaved(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // storage is turned off, so there is nothing to remove
  }
}
