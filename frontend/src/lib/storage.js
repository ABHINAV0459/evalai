/* Keep things in this browser, so refreshing the page does not lose them. All tabs of the browser share them.
   The fallback is used if nothing was saved. A saved null is something: for example, the student removed a photo. */
export function loadSaved(key, fallback) {
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? fallback : JSON.parse(saved);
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

/* Do something in only one tab at a time. If two tabs start at the same moment, the second one waits for the first,
   and half a second longer: on a busy computer, what the first one saved needs a moment to reach the other tabs. */
export function oneTabAtATime(name, action) {
  if (!navigator.locks) return action(); // very old browsers do not have locks
  return navigator.locks.request(name, async () => {
    await action();
    await new Promise((done) => setTimeout(done, 500));
  });
}
