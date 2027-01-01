import { useState } from 'react';

/* For buttons that talk to the server: remembers what is running right now, and what went wrong. */
export function useAction() {
  const [busy, setBusy] = useState(''); // the name of the running action, or '' when nothing is running
  const [error, setError] = useState('');

  const run = async (name, action) => {
    setBusy(name);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };
  return { busy, error, run };
}
