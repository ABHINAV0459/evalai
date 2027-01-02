import { useRef } from 'react';
import { Button, Loading, Notice, Sheet } from './ui';

/* The box with the button that grades the whole class. While it runs, it shows how far it is and a Stop button.
   At the end, it says what happened. students: the ones that AI can grade right now. */
export function ClassGrading({ students, progress, result, error, elsewhere, start, stop }) {
  const box = useRef(null);
  const press = (action) => {
    box.current.focus(); // the pressed button goes away. So keyboard users stay here and do not land at the top of the page
    action();
  };
  const isWaiting = elsewhere && students.length > 0;
  const canStart = !elsewhere && students.length >= 2;
  if (!progress && !result && !error && !isWaiting && !canStart) return null;

  return (
    <Sheet ref={box} tabIndex={-1} aria-label="Grade the whole class" className="space-y-4">
      {progress ? (
        <>
          <Loading>
            <span className="min-w-0 break-words"><strong>Grading {progress.number} of {progress.of}:</strong> {progress.name}</span>
          </Loading>
          {progress.waiting && <Notice tone="warning">AI is not available right now. The next try starts in a minute.</Notice>}
          <p className="text-sm text-muted">Keep this page open. Marks appear in the list as they come.</p>
          {progress.stopping
            ? <p className="font-semibold">Stopping after this student…</p>
            : <Button look="secondary" onClick={() => press(stop)}>Stop</Button>}
        </>
      ) : (
        <>
          {error && <Notice tone="error">{error}</Notice>}
          {result && <Result {...result} rest={students} />}
          {isWaiting && <Loading>AI is already grading a class in this browser. The buttons for grading work again when it is done.</Loading>}
          {canStart && (
            <div>
              <Button onClick={() => press(() => start(students))}>Grade all {students.length} students with AI</Button>
              <p className="mt-2 text-sm text-muted">One student after another. Each student counts as 1 of your 50 AI uses a day. Keep this page open until it is done.</p>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

/* How many students were graded, how many were not, and why. rest: the students that can still be graded. */
function Result({ of, graded, failed, problem, stopped, rest }) {
  const notGraded = of - graded;
  return (
    <Notice tone={problem || failed.length > 0 ? 'error' : 'info'}>
      <p>
        <strong>{notGraded === 0 ? `All ${of} students were graded.` : `${graded} of ${of} students were graded, ${notGraded} ${notGraded === 1 ? 'was' : 'were'} not.`}</strong>
        {problem && ` ${problem}`}
        {stopped && ' You pressed Stop.'}
      </p>
      {failed.length > 0 && (
        <ul className="my-2 list-disc space-y-1 pl-5">
          {failed.map(({ name, why }, index) => <li key={index} className="break-words"><strong>{name}:</strong> {why}</li>)}
        </ul>
      )}
      {notGraded > 0 && rest.length >= 2 && <p>Press the button again to continue with the rest.</p>}
      {notGraded > 0 && rest.length === 1 && <p className="break-words">Open {rest[0].student_name} in the list to try again.</p>}
    </Notice>
  );
}
