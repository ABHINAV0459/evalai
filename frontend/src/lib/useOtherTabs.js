import { useEffect, useRef } from 'react';

/* Tells this tab to look at the saved things again: when another tab of this browser changes one of them (then it gets
   the name of what changed), and when the student comes back to this tab, because a sleeping tab can miss a change. */
export function useOtherTabs(onChange) {
  const newest = useRef(onChange);
  useEffect(() => { newest.current = onChange; });

  useEffect(() => {
    const onStorage = (event) => newest.current(event.key);
    const onReturn = () => { if (!document.hidden) newest.current(null); };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, []);
}
