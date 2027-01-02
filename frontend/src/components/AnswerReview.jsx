import { useEffect, useState } from 'react';
import { callApi } from '../lib/api';
import { photoFromServer } from '../lib/photo';
import { useAction } from '../lib/useAction';
import { gradeAlone } from '../lib/useClassGrading';
import { ZoomPhoto } from './PhotoPicker';
import { QuestionText } from './QuestionText';
import { Button, Field, Loading, Notice } from './ui';

/* One answer as the teacher sees it: the question, the answer, and the marks with the AI's reasoning.
   aiIsOff: AI is grading the whole class, so only marks can be set here. */
export function AnswerReview({ number, question, answer, teacherKey, problem, disabled, aiIsOff, onChange }) {
  const [form, setForm] = useState(''); // which form is open: 'mark', 'text' or ''
  const { busy, error, run } = useAction();
  const locked = disabled || busy !== '';

  const save = (path, body) => callApi(`/submission/${answer.id}/${path}`, { method: 'PUT', teacherKey, body });
  const grade = async () => onChange(await gradeAlone(() => callApi(`/evaluate/${answer.id}`, { method: 'POST', teacherKey })));
  const setMark = (marks) => run('mark', async () => {
    onChange(await save('marks', { marks }));
    setForm('');
  });
  const correctText = (text) => run('text', async () => {
    onChange(await save('text', { text }));
    setForm('');
    await grade();
  });

  const failure = error || problem;
  const sum = [...answer.breakdown.map((point) => point.marks_awarded), ...answer.changes.map((change) => change.marks)].reduce((a, b) => a + b, 0);
  const openMarkForm = <Button look="link" onClick={() => setForm('mark')} disabled={locked}>{answer.marks === null ? 'Set the mark yourself' : 'Change mark'}</Button>;

  return (
    <article aria-label={`Answer ${number}`} className="space-y-5 py-7">
      <QuestionText number={number} question={question} />

      <div className="space-y-4 sm:pl-7">
        {answer.student_answer.trim() && (
          <div>
            <h4 className="mb-1 text-sm text-muted">Typed answer</h4>
            <p className="whitespace-pre-wrap break-words border-l-4 border-line pl-4">{answer.student_answer}</p>
          </div>
        )}
        {answer.has_photo && (
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <h4 className="mb-1 text-sm text-muted">Photo from the student</h4>
              <AnswerPhoto answerId={answer.id} teacherKey={teacherKey} alt={`Handwritten answer ${number}`} />
            </div>
            {form === 'text' ? (
              <TextForm text={answer.corrected_text ?? answer.ai_read_text ?? ''} onSave={correctText} onCancel={() => setForm('')} disabled={locked || aiIsOff} />
            ) : (
              <PhotoText answer={answer} onCorrect={() => setForm('text')} disabled={locked || aiIsOff} />
            )}
          </div>
        )}
        {!answer.student_answer.trim() && !answer.has_photo && <p className="text-muted">The student left this question blank.</p>}

        {busy === 'text' && <Loading>AI is grading the corrected text…</Loading>}
        {busy === 'grade' && <Loading>AI is grading this answer…</Loading>}
        {failure && !busy && <Notice tone="error"><strong>{answer.marks === null ? 'Not graded.' : 'Not saved.'}</strong> {failure}</Notice>}

        {answer.review_reason && answer.teacher_marks === null && (
          <Notice tone="warning">
            <strong>Needs teacher review.</strong> {answer.review_reason} {answer.has_photo ? 'Check the photo, then correct the text or set the mark yourself.' : 'You set the final mark.'}
            {answer.ai_marks !== null && (
              <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                AI suggests {answer.ai_marks} of {question.total_marks}. This does not count yet.
                <Button look="secondary" className="text-ink" onClick={() => setMark(answer.ai_marks)} disabled={locked}>Accept {answer.ai_marks} {answer.ai_marks === 1 ? 'mark' : 'marks'}</Button>
              </p>
            )}
          </Notice>
        )}

        <div>
          <div className="flex flex-wrap items-center justify-between gap-x-5 border-b border-line pb-1">
            <h4 className="flex items-baseline gap-3">
              <span className="shrink-0 whitespace-nowrap text-2xl font-bold tabular-nums">{answer.marks ?? '–'} / {question.total_marks}</span>
              <span className="text-sm font-normal text-muted"><MarkOrigin answer={answer} /></span>
            </h4>
            {form !== 'mark' && openMarkForm}
          </div>
          {form === 'mark' && <MarkForm answer={answer} most={question.total_marks} onSave={setMark} onCancel={() => setForm('')} disabled={locked} />}
          {answer.can_grade && <Button look="secondary" className="mt-3" onClick={() => run('grade', grade)} disabled={locked || aiIsOff}>Grade with AI</Button>}
          <ul className="divide-y divide-line">
            {answer.breakdown.map((point, index) => (
              <MarkLine key={index} title={point.criteria} marks={`${point.marks_awarded} / ${point.max_marks || question.total_marks}`} reason={point.reasoning}>
                {point.unclear && <p className="col-start-1 font-semibold text-amber-ink">Depends on something AI could not read</p>}
              </MarkLine>
            ))}
            {answer.changes.map((change, index) => (
              <MarkLine key={`note ${index}`} title={`Your note ${change.note_number}: ${change.note}`} marks={signed(change.marks)} reason={change.reason} />
            ))}
            {answer.changes.length > 0 && (sum < 0 || sum > question.total_marks) && <li className="py-3 text-muted">The mark stays between 0 and {question.total_marks}.</li>}
            {answer.spelling && <SpellingLine {...answer.spelling} />}
          </ul>
        </div>
      </div>
    </article>
  );
}

const signed = (marks) => (marks < 0 ? `−${-marks}` : `+${marks}`);

/* One line of the marking: what it is about, the marks and the reason. */
function MarkLine({ title, marks, reason, children }) {
  return (
    <li className="grid grid-cols-[1fr_auto] gap-x-5 py-3">
      <p className="min-w-0 break-words font-semibold">{title}</p>
      <p className="font-semibold tabular-nums">{marks}</p>
      <p className="min-w-0 break-words text-muted">{reason}</p>
      {children}
    </li>
  );
}

/* What spelling cost, and which words were wrong. mistakes is null if the teacher has their own rule for this question. */
function SpellingLine({ mistakes, marks_cut: cut, reason }) {
  const count = mistakes?.length;
  const found = count === 0 ? ': no mistakes found' : count === 1 ? ': 1 mistake' : `: ${count} different mistakes`;
  return (
    <MarkLine title={`Spelling${mistakes ? found : ''}`} marks={cut ? signed(-cut) : 'nothing cut'} reason={reason}>
      {count > 0 && (
        <ul className="col-start-1 flex min-w-0 flex-wrap gap-x-4">
          {mistakes.map(({ wrong, right }) => <li key={right} className="min-w-0 break-words">{wrong} → {right}</li>)}
        </ul>
      )}
    </MarkLine>
  );
}

/* Says where the mark comes from. The AI's original mark stays visible after a change. */
function MarkOrigin({ answer }) {
  const before = answer.first_ai_marks !== null && ` AI gave ${answer.first_ai_marks} before you corrected the text.`;
  if (answer.teacher_marks !== null) return <>Your mark. {answer.ai_marks !== null ? `AI gave ${answer.ai_marks}.` : 'Not graded by AI.'}{before}</>;
  if (answer.marks !== null) return <>AI’s mark.{before}</>;
  return <>{answer.review_reason ? 'Waiting for your review.' : 'Not graded yet.'}{before}</>;
}

/* Photos never change, so each one is downloaded only once, when the teacher opens the answer. */
const photos = new Map(); // answer id -> promise of the photo

function getPhoto(answerId, teacherKey) {
  if (!photos.has(answerId)) {
    const loading = callApi(`/submission/${answerId}/photo`, { teacherKey }).then(({ photo_b64 }) => photoFromServer(photo_b64));
    loading.catch(() => photos.delete(answerId)); // so "Try again" really tries again
    photos.set(answerId, loading);
  }
  return photos.get(answerId);
}

function AnswerPhoto({ answerId, teacherKey, alt }) {
  const [photo, setPhoto] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(1);

  useEffect(() => {
    getPhoto(answerId, teacherKey).then(setPhoto).catch((err) => setError(err.message));
  }, [answerId, teacherKey, attempt]);
  const tryAgain = () => {
    setError('');
    setAttempt(attempt + 1);
  };

  if (photo) return <ZoomPhoto src={photo} alt={alt} className="max-h-96" />;
  if (error) return <Notice tone="error">{error} <Button look="link" onClick={tryAgain}>Try again</Button></Notice>;
  return <div className="flex h-60 items-center justify-center rounded-md border border-line bg-paper"><Loading>Loading the photo…</Loading></div>;
}

/* The text that was read from the photo. Words the AI could not read stand out. */
function PhotoText({ answer, onCorrect, disabled }) {
  const corrected = answer.corrected_text !== null;
  const text = corrected ? answer.corrected_text : answer.ai_read_text;
  return (
    <div>
      <h4 className="mb-1 text-sm text-muted">{corrected ? 'Text corrected by you. This is what gets graded' : 'What AI read. This is what gets graded'}</h4>
      {text === null && <p className="text-muted">AI reads the photo when you grade this answer.</p>}
      {text === '' && <p className="text-muted">No writing.</p>}
      {text && (
        <p className="whitespace-pre-wrap wrap-anywhere border-l-4 border-line pl-4">
          {text.split('[unclear]').map((part, index) => (
            <span key={index}>{index > 0 && <mark className="rounded bg-amber-soft px-1 font-semibold text-amber-ink">[unclear]</mark>}{part}</span>
          ))}
        </p>
      )}
      {text !== null && <Button look="link" onClick={onCorrect} disabled={disabled}>Correct the text</Button>}
    </div>
  );
}

function TextForm({ text, onSave, onCancel, disabled }) {
  const [value, setValue] = useState(text);
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(value); }}>
      <Field label="Correct the text" hint="Write exactly what the student wrote, mistakes included." as="textarea" value={value} onChange={(e) => setValue(e.target.value)} disabled={disabled} autoFocus />
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
        <Button type="submit" disabled={disabled}>Save and grade again</Button>
        <Button look="link" onClick={onCancel} disabled={disabled}>Cancel</Button>
      </div>
    </form>
  );
}

function MarkForm({ answer, most, onSave, onCancel, disabled }) {
  const [value, setValue] = useState(String(answer.marks ?? answer.ai_marks ?? ''));
  const valid = value !== '' && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= most;
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(Number(value)); }} className="my-4 rounded-md border border-line bg-paper p-4">
      <Field label={`Your mark, from 0 to ${most}`} type="number" min="0" max={most} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} disabled={disabled} className="max-w-52" autoFocus />
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
        <Button type="submit" disabled={disabled || !valid}>Save mark</Button>
        {answer.teacher_marks !== null && answer.ai_marks !== null && <Button look="link" onClick={() => onSave(null)} disabled={disabled}>Use AI’s mark again</Button>}
        <Button look="link" onClick={onCancel} disabled={disabled}>Cancel</Button>
      </div>
    </form>
  );
}
