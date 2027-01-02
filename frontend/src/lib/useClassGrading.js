import { useEffect, useRef, useState } from 'react';
import { useAction } from './useAction';

/* Grading a whole class with AI: one student after another, never two at the same time.

   The server explains every problem in a sentence. Most problems are about one answer, so the next student is graded.
   The sentences below are about everybody. They are written in backend/ai_evaluator.py, and a test compares them. */

// AI is not available right now. The same student gets a second try after a minute.
const BUSY = [
  "The free AI limit has been reached. Please try again in a minute.",
  "Google's AI is too busy right now. Please try again in a few minutes.",
  "Could not reach Google's AI. Check the internet connection and try again.",
];
// AI will not work for the other students either. Grading stops at once.
const NO_AI = [
  "The free AI limit for today has been reached. Please try again tomorrow.",
  "The AI key is missing. Add GEMINI_API_KEY to backend/.env and restart the backend.",
  "Google did not accept the AI key. Check GEMINI_API_KEY, then restart the server.",
];
const ONE_MINUTE = 60_000; // milliseconds

/* Let AI grade one student. Says how it went: 'graded', 'failed' (only this student), 'busy' or 'no AI'. And why. */
async function attempt(student, grade) {
  try {
    const problems = (await grade(student)).map((problem) => problem.error);
    const oneOf = (sentences) => problems.find((problem) => sentences.includes(problem));
    if (oneOf(NO_AI)) return { went: 'no AI', why: oneOf(NO_AI) };
    if (oneOf(BUSY)) return { went: 'busy', why: oneOf(BUSY) };
    return { went: problems.length > 0 ? 'failed' : 'graded', why: [...new Set(problems)].join(' ') };
  } catch ({ status, message }) {
    // No status: the EvalAI server could not be reached. From 400 to 499: it refuses, for example because of today's limit.
    return { went: !status ? 'busy' : status < 500 ? 'no AI' : 'failed', why: message };
  }
}

/* Grade one student after another. Returns the result: how many were graded, who failed, and what ended it early. */
async function gradeOneByOne(students, { grade, tell, isStopped }) {
  const result = { of: students.length, graded: 0, failed: [], problem: '', stopped: false };
  for (const [index, student] of students.entries()) {
    if (isStopped()) return { ...result, stopped: true };
    const step = { number: index + 1, of: students.length, name: student.student_name };
    tell(step);
    let { went, why } = await attempt(student, grade);

    if (went === 'busy') {
      tell({ ...step, waiting: true });
      const until = Date.now() + ONE_MINUTE;
      while (Date.now() < until && !isStopped()) await new Promise((done) => setTimeout(done, 500));
      if (isStopped()) return { ...result, stopped: true };
      tell(step);
      ({ went, why } = await attempt(student, grade));
    }

    if (went === 'graded') result.graded += 1;
    else if (went === 'failed') result.failed.push({ name: student.student_name, why });
    else return { ...result, problem: why };
  }
  return result;
}

/* AI grades either a whole class or single students and answers, never both at once, in all tabs of this browser.
   So nothing is graded twice. If a tab is closed, the browser opens its lock by itself. */
const LOCK = 'evalai_grading';

function whileLocked(mode, action) {
  if (!navigator.locks) return action(); // very old browsers do not have locks
  return navigator.locks.request(LOCK, { mode, ifAvailable: true }, (lock) => {
    if (!lock) throw new Error('AI is already grading. Please wait until it is done, then try again.');
    return action();
  });
}

/* For one student or one answer. Several of these may run at the same time, but not next to a whole class. */
export const gradeAlone = (action) => whileLocked('shared', action);

async function classIsBeingGraded() {
  const { held } = navigator.locks ? await navigator.locks.query() : { held: [] };
  return held.some((lock) => lock.name === LOCK && lock.mode === 'exclusive');
}

/* Leaving the results page ends the grading of a class. App.jsx calls this before it shows another page. */
let isGradingHere = false;
export const mayLeavePage = () => !isGradingHere || window.confirm('Leave this page? AI stops after the current student. Marks that are finished stay.');

/* Everything the button for the whole class needs. grade(student) lets AI grade one student and returns the answers that failed. */
export function useClassGrading(grade) {
  const [progress, setProgress] = useState(null); // while it runs: { number, of, name, waiting, stopping }
  const [result, setResult] = useState(null); // how the last run ended
  const [elsewhere, setElsewhere] = useState(false); // true while another tab grades a class
  const { error, run } = useAction(); // an error means that it could not start
  const stopped = useRef(false);
  const startedAt = useRef(0);
  const isRunning = progress !== null;

  const start = (students) => run('grade', async () => {
    setResult(null);
    await whileLocked('exclusive', async () => {
      stopped.current = false;
      startedAt.current = Date.now();
      setResult(await gradeOneByOne(students, { grade, tell: setProgress, isStopped: () => stopped.current }));
    });
    setProgress(null); // only now, when the lock is open again
  });
  const stop = () => {
    if (Date.now() - startedAt.current < 500) return; // the second click of a double-click on the start button
    stopped.current = true;
    setProgress((now) => now && { ...now, stopping: true });
  };
  useEffect(() => () => { stopped.current = true; }, []); // leaving this page is the same as Stop

  // While it runs, the browser asks before it closes or reloads the page.
  useEffect(() => {
    if (!isRunning) return;
    const askFirst = (event) => event.preventDefault();
    window.addEventListener('beforeunload', askFirst);
    isGradingHere = true;
    return () => {
      window.removeEventListener('beforeunload', askFirst);
      isGradingHere = false;
    };
  }, [isRunning]);

  // Look for another tab that grades a class, every 2 seconds.
  useEffect(() => {
    if (isRunning) return;
    let isOver = false;
    const look = async () => {
      const isBeingGraded = await classIsBeingGraded();
      if (!isOver) setElsewhere(isBeingGraded);
    };
    look();
    const timer = setInterval(look, 2000);
    return () => {
      isOver = true;
      clearInterval(timer);
    };
  }, [isRunning]);

  return { progress, result, error, elsewhere, start, stop };
}
