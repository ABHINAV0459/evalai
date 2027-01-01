// While developing, the backend runs on port 8000. Online, the website and the backend share one address.
// VITE_API_URL can point to a different backend.
const API_URL = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '');

/* Call the backend. If anything goes wrong, throw an error whose message can be shown to the user. */
export async function callApi(path, { method = 'GET', body, teacherKey } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (teacherKey) headers['X-Teacher-Key'] = teacherKey;

  let response;
  try {
    response = await fetch(API_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error('Could not reach the EvalAI server. Check your connection and try again.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = Array.isArray(data.detail) ? data.detail[0].msg : data.detail;
    const tooBig = response.status === 413 && 'The photos are too big to send together. Retake or remove one and try again.';
    const error = new Error(reason || tooBig || 'Something went wrong. Please try again.');
    error.status = response.status;
    throw error;
  }
  return data;
}
