import { useEffect, useRef, useState } from 'react';
import { Page } from '../components/Page';
import { PhotoPicker } from '../components/PhotoPicker';
import { QuestionText } from '../components/QuestionText';
import { Button, Field, Notice, Sheet } from '../components/ui';
import { callApi } from '../lib/api';
import { photoLimit, photosForServer } from '../lib/photo';
import { loadSaved, removeSaved, saveInBrowser } from '../lib/storage';
import { useAction } from '../lib/useAction';
import { useOtherTabs } from '../lib/useOtherTabs';

/* Counts down once a second. It starts from the time left on the server, so a wrong clock on this device does not matter. */
function useSecondsLeft(secondsAtStart) {
  const [endsAt] = useState(() => Date.now() + secondsAtStart * 1000);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

function asClock(seconds) {
  const twoDigits = (number) => String(number).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours ? `${hours}:${twoDigits(minutes)}` : minutes}:${twoDigits(seconds % 60)}`;
}

/* The exam itself: one question at a time, then a last page to check everything and submit. */
export function ExamRoom({ session, onSubmitted }) {
  const { questions, session_token: token } = session;
  const secondsLeft = useSecondsLeft(session.seconds_left);

  // Every answer is saved in this browser while the student works. Text and photo are saved apart, so typing stays fast.
  const savedKey = (question, field) => `evalai_answer_${token}_${question.id}_${field}`;
  const positionKey = `evalai_answer_${token}_position`;
  const handedInKey = `evalai_handed_in_${token}`;
  const notSaved = useRef(new Set()); // what did not fit into the browser's storage. This tab has the only copy of it

  /* The newest answers. Two tabs with the same exam share the saved ones, so another tab may have changed them.
     changedKey: read only this one again, because it was just changed. */
  const newestAnswers = (shown, changedKey) => Object.fromEntries(questions.map(({ id }) => {
    const newest = (field) => {
      const key = savedKey({ id }, field);
      const readAgain = changedKey ? key === changedKey : !notSaved.current.has(key);
      return readAgain ? loadSaved(key, shown[id][field]) : shown[id][field];
    };
    return [id, { text: newest('text'), photo: newest('photo') }];
  }));

  const [answers, setAnswers] = useState(() => newestAnswers(Object.fromEntries(questions.map(({ id }) => [id, { text: '', photo: null }]))));
  const [position, setPosition] = useState(() => loadSaved(positionKey, 0)); // after the last question comes the review page
  const [saveFailed, setSaveFailed] = useState(false);
  const { busy, error, run } = useAction();

  const question = questions[position]; // undefined on the review page
  const isAnswered = ({ id }) => answers[id].text.trim() !== '' || answers[id].photo !== null;
  const answeredCount = questions.filter(isAnswered).length;

  const change = (field, value) => {
    setAnswers((all) => ({ ...all, [question.id]: { ...all[question.id], [field]: value } }));
    const key = savedKey(question, field);
    if (saveInBrowser(key, value)) notSaved.current.delete(key);
    else notSaved.current.add(key);
    setSaveFailed(notSaved.current.size > 0);
  };
  const goTo = (newPosition) => {
    setPosition(newPosition);
    saveInBrowser(positionKey, newPosition);
    window.scrollTo(0, 0);
  };

  const finish = (result) => {
    removeSaved(positionKey);
    questions.forEach((each) => ['text', 'photo'].forEach((field) => removeSaved(savedKey(each, field))));
    onSubmitted(result);
  };
  const submit = () => run('submit', async () => {
    const newest = newestAnswers(answers);
    setAnswers(newest);
    const texts = questions.map(({ id }) => ({ question_id: id, student_answer: newest[id].text }));
    const photos = await photosForServer(questions.map(({ id }) => newest[id].photo), texts);
    try {
      const result = await callApi('/student/submit', {
        method: 'POST',
        body: { session_token: token, answers: texts.map((answer, index) => ({ ...answer, answer_image_b64: photos[index] })) },
      });
      finish(result);
      saveInBrowser(handedInKey, result); // tells other tabs that the exam is over
    } catch (err) {
      if (err.status !== 409) throw err;
      finish({ handed_in_by: 'other answers' });
    }
  });
  useOtherTabs((changedKey) => {
    const handedIn = loadSaved(handedInKey, null);
    if (handedIn) {
      finish({ ...handedIn, handed_in_by: 'other tab' });
    } else {
      notSaved.current.delete(changedKey);
      setAnswers((shown) => newestAnswers(shown, changedKey));
    }
  });

  const header = (
    <header className="sticky top-0 z-10 border-b border-line bg-white">
      <div className="mx-auto max-w-5xl px-4 py-3 sm:px-6">
        <div className="flex items-baseline justify-between gap-4">
          <p className="truncate font-semibold">{session.exam_title}</p>
          <p role="timer" className={`shrink-0 text-lg font-bold tabular-nums ${secondsLeft <= 300 ? 'text-red-ink' : ''}`}>
            {secondsLeft > 0 ? `${asClock(secondsLeft)} left` : 'Time is up'}
          </p>
        </div>
        <nav aria-label="Questions" className="-mx-1 mt-2 flex items-center gap-2 overflow-x-auto p-1">
          {questions.map((each, index) => (
            <button
              key={each.id}
              type="button"
              onClick={() => goTo(index)}
              aria-label={`Question ${index + 1}, ${isAnswered(each) ? 'answered' : 'no answer yet'}`}
              aria-current={index === position ? 'step' : undefined}
              className={`size-10 shrink-0 rounded-md border font-semibold tabular-nums ${isAnswered(each) ? 'border-brand bg-brand text-white' : 'border-line-strong bg-white'} ${index === position ? 'outline-2 outline-offset-2 outline-ink' : ''}`}
            >
              {index + 1}
            </button>
          ))}
          <span className="ml-2 whitespace-nowrap text-sm text-muted">{answeredCount} of {questions.length} answered</span>
        </nav>
      </div>
    </header>
  );

  return (
    <Page header={header}>
      {secondsLeft === 0 && <Notice tone="warning">Time is up. Your answers are safe, and you can still submit them. Your teacher will see that they are late.</Notice>}
      {saveFailed && <Notice tone="error">This browser has no space left to keep a copy of your answers. Do not refresh or close this page before you submit.</Notice>}

      {question ? (
        <>
          <Sheet key={question.id} aria-label={`Question ${position + 1}`} className="space-y-6">
            <QuestionText number={position + 1} question={question} />
            <AnswerBox answer={answers[question.id]} onChange={change} photoLimit={photoLimit(questions.length)} spellingCounts={session.spelling_counts} />
            {!saveFailed && isAnswered(question) && <p className="text-sm text-muted">Saved in this browser. Not submitted yet.</p>}
          </Sheet>
          <div className="flex justify-between gap-3">
            <Button look="secondary" onClick={() => goTo(position - 1)} disabled={position === 0}>Previous</Button>
            <Button onClick={() => goTo(position + 1)}>{position === questions.length - 1 ? 'Review and submit' : 'Next'}</Button>
          </div>
        </>
      ) : (
        <Sheet aria-label="Review and submit">
          <h1 className="text-2xl">Check your answers</h1>
          <p className="mt-1 text-muted">You can go back and change them. After you submit, they cannot be changed.</p>
          <ul className="my-5 divide-y divide-line border-y border-line">
            {questions.map((each, index) => (
              <li key={each.id} className="flex items-center justify-between gap-4 py-1">
                <span>Question {index + 1}: {isAnswered(each) ? <span className="text-muted">answered</span> : <strong className="text-amber-ink">no answer</strong>}</span>
                <Button look="link" onClick={() => goTo(index)} disabled={busy !== ''} aria-label={`Change question ${index + 1}`}>Change</Button>
              </li>
            ))}
          </ul>
          {error && <Notice tone="error" className="mb-5">{error} Your answers are still saved in this browser.</Notice>}
          <Button onClick={submit} disabled={busy !== ''} className="w-full sm:w-auto">{busy ? 'Submitting…' : 'Submit my answers'}</Button>
        </Sheet>
      )}
    </Page>
  );
}

/* Where the student answers: by typing, with a photo, or both. */
function AnswerBox({ answer, onChange, photoLimit: limit, spellingCounts }) {
  const [pasteBlocked, setPasteBlocked] = useState(false);
  const block = (e) => e.preventDefault();
  const blockPaste = (e) => { block(e); setPasteBlocked(true); };

  return (
    <div className="space-y-4">
      <div>
        <Field
          label="Your answer"
          hint={spellingCounts ? 'Spelling counts in this exam.' : ''}
          {...(spellingCounts && { spellCheck: false, autoCorrect: 'off' })} // no help from the browser, so it is the same for everybody
          as="textarea"
          rows={8}
          value={answer.text}
          onChange={(e) => { onChange('text', e.target.value); setPasteBlocked(false); }}
          onPaste={blockPaste}
          onDrop={blockPaste}
          onCopy={block}
          onCut={block}
          onContextMenu={block}
        />
        {pasteBlocked && <p role="status" className="mt-1 text-amber-ink">Pasting is turned off in this exam.</p>}
      </div>
      <PhotoPicker
        photo={answer.photo}
        onChange={(photo) => onChange('photo', photo)}
        limit={limit}
        label={answer.text.trim() ? 'Add a photo too (optional)' : 'Or add a photo of your handwritten answer'}
        hint="Lay the paper flat in good light, with all the writing in the picture"
        alt="Your handwritten answer"
      />
      {answer.photo && <p className="text-sm text-muted">Can you read every word in the photo? If not, please retake it.</p>}
    </div>
  );
}
