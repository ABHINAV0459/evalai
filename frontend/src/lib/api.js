/* Call the backend. If anything goes wrong, throw an error whose message can be shown to the user. */
export async function callApi(path, { method = 'GET', body, teacherKey } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (teacherKey) headers['X-Teacher-Key'] = teacherKey;

  let response;
  try {
    response = await fetch('/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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
