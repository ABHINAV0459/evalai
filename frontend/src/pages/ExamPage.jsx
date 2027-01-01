import { useEffect, useState } from 'react';
import { NotesBox, SpellingSwitch } from '../components/GradingRules';
import { Page } from '../components/Page';
import { QuestionText } from '../components/QuestionText';
import { SchemeEditor } from '../components/SchemeEditor';
import { Badge, Button, ButtonLink, Loading, Notice, Sheet } from '../components/ui';
import { callApi } from '../lib/api';
import { isBlankScheme, newPoint, schemeForServer, schemeFromServer, schemeProblem } from '../lib/scheme';
import { useAction } from '../lib/useAction';

/* One exam for its teacher: check the marking schemes, open the exam and share the student link. */
export function ExamPage({ exam: { link_uuid, teacher_key }, draftError, notSaved }) {
  const [exam, setExam] = useState(null);
  const [edited, setEdited] = useState({}); // question id -> marking scheme that is changed but not saved yet
  const [notes, setNotes] = useState(null); // notes for the AI that are changed but not saved yet
  const [loadError, setLoadError] = useState('');
  const { busy, error, run } = useAction();
  const rules = useAction(); // apart, so its error shows next to the grading rules

  useEffect(() => {
    callApi(`/exam/${link_uuid}`, { teacherKey: teacher_key }).then(setExam).catch((err) => setLoadError(err.message));
  }, [link_uuid, teacher_key]);

  if (loadError) return <Page title="This exam could not be opened"><Notice tone="error">{loadError}</Notice></Page>;
  if (!exam) return <Page><Loading>Opening the exam…</Loading></Page>;

  const askServer = (action) => callApi(`/exam/${link_uuid}/${action}`, { method: 'POST', teacherKey: teacher_key });
  const schemeOf = (question) => edited[question.id] ?? (question.rubric_items.length ? schemeFromServer(question.rubric_items) : [newPoint()]);
  const problemOf = (question) => (isBlankScheme(schemeOf(question)) ? 'This question has no marking scheme yet.' : schemeProblem(schemeOf(question), question.total_marks));
  const edit = (question, points) => setEdited((all) => ({ ...all, [question.id]: points }));

  const saveScheme = async (question) => {
    const saved = await callApi(`/question/${question.id}/scheme`, { method: 'PUT', teacherKey: teacher_key, body: schemeForServer(schemeOf(question)) });
    setExam((current) => ({ ...current, questions: current.questions.map((other) => (other.id === saved.id ? saved : other)) }));
    setEdited(({ [question.id]: _done, ...rest }) => rest);
  };
  const saveRule = async (name, body) => setExam(await callApi(`/exam/${link_uuid}/${name}`, { method: 'PUT', teacherKey: teacher_key, body }));
  const saveNotes = async () => {
    await saveRule('notes', { notes });
    setNotes(null);
  };
  const draftMissing = () => run('draft', async () => setExam(await askServer('draft-schemes')));
  const openExam = () => run('open', async () => {
    for (const question of exam.questions) if (edited[question.id]) await saveScheme(question);
    if (notes !== null) await saveNotes();
    const { is_open } = await askServer('publish');
    setExam((current) => ({ ...current, is_open }));
    window.scrollTo(0, 0);
  });
  const closeExam = () => run('close', async () => {
    const { is_open } = await askServer('close');
    setExam((current) => ({ ...current, is_open }));
  });

  const totalMarks = exam.questions.reduce((sum, question) => sum + question.total_marks, 0);
  const missing = exam.questions.some((question) => question.rubric_items.length === 0 && !edited[question.id]);
  const unfinished = exam.questions.findIndex((question) => problemOf(question));

  return (
    <Page title={exam.title} intro={`${exam.questions.length} ${exam.questions.length === 1 ? 'question' : 'questions'}, ${totalMarks} marks, ${exam.duration_minutes} minutes`}>
      {notSaved && <Notice tone="error">This browser could not save your exam. Keep this page open, or you will lose access to its results.</Notice>}
      {exam.is_open && <ShareLink link={`${window.location.href.split('#')[0]}#/exam/${link_uuid}/join`} resultsLink={`#/teacher/${link_uuid}/results`} onClose={closeExam} closing={busy === 'close'} />}
      {exam.is_open && error && <Notice tone="error">{error}</Notice>}

      <div>
        <h2 className="text-2xl">Questions and marking schemes</h2>
        <p className="mt-1 text-muted">Every student is graded with the same points.</p>
      </div>
      {missing && (
        <Notice tone="warning">
          <p>{draftError ? `AI could not draft the marking scheme. ${draftError}` : 'Some questions have no marking scheme yet. Write it yourself, or let AI draft it.'}</p>
          <Button look="secondary" className="mt-3" onClick={draftMissing} disabled={busy !== ''}>{busy === 'draft' ? 'AI is drafting…' : 'Draft with AI'}</Button>
        </Notice>
      )}

      {exam.questions.map((question, index) => (
        <Sheet key={question.id} aria-label={`Question ${index + 1}`}>
          <QuestionText number={index + 1} question={question} />
          <div className="mt-5 border-t border-line pt-4">
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3>Marking scheme</h3>
              {question.scheme_by_ai && !edited[question.id] && !question.is_graded && <Badge tone="warning">Drafted by AI. Please check it</Badge>}
              {question.is_graded && <Badge>Locked, because answers are graded with it</Badge>}
            </div>
            <SchemeEditor points={schemeOf(question)} totalMarks={question.total_marks} spellingCounts={exam.spelling_counts} onChange={(points) => edit(question, points)} locked={question.is_graded || busy !== ''} />
            {edited[question.id] && (
              <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
                <Button look="secondary" onClick={() => run(`save ${question.id}`, () => saveScheme(question))} disabled={busy !== '' || problemOf(question) !== ''}>
                  {busy === `save ${question.id}` ? 'Saving…' : 'Save marking scheme'}
                </Button>
                <p className="text-amber-ink">{problemOf(question) || 'Not saved yet.'}</p>
              </div>
            )}
          </div>
        </Sheet>
      ))}

      <GradingRules
        exam={exam}
        notes={notes}
        onNotes={setNotes}
        onSaveNotes={() => rules.run('notes', saveNotes)}
        onSpelling={(on) => rules.run('spelling', () => saveRule('spelling', { spelling_counts: on }))}
        busy={rules.busy || busy}
        error={rules.error}
      />

      {!exam.is_open && (
        <div className="space-y-4 border-t border-line-strong pt-6">
          <p className="text-muted">Students can join only while the exam is open.</p>
          {error && <Notice tone="error">{error}</Notice>}
          {unfinished >= 0 && <Notice tone="warning">Question {unfinished + 1}: {problemOf(exam.questions[unfinished])}</Notice>}
          <div className="flex flex-wrap gap-3">
            <Button onClick={openExam} disabled={busy !== '' || unfinished >= 0}>{busy === 'open' ? 'Opening…' : 'Open the exam to students'}</Button>
            <ButtonLink look="secondary" href={`#/teacher/${link_uuid}/results`}>See results</ButtonLink>
          </div>
        </div>
      )}
    </Page>
  );
}

/* Rules for the whole exam. A locked rule that is not used is left out. notes is null if nothing was changed. */
function GradingRules({ exam, notes, onNotes, onSaveNotes, onSpelling, busy, error }) {
  const showSpelling = exam.spelling_counts || !exam.spelling_locked;
  const showNotes = exam.notes !== '' || !exam.notes_locked;
  if (!showSpelling && !showNotes) return null;

  return (
    <Sheet aria-label="Grading rules" className="space-y-5">
      <h2 className="text-xl">Grading rules</h2>
      {showSpelling && (
        <div className="space-y-2">
          <SpellingSwitch checked={exam.spelling_counts} onChange={onSpelling} disabled={exam.spelling_locked || busy !== ''} />
          {exam.spelling_locked && <Badge>Locked, because a student has started</Badge>}
        </div>
      )}
      {showNotes && (
        <div className="space-y-2">
          <NotesBox notes={notes ?? exam.notes} onChange={onNotes} spellingCounts={exam.spelling_counts} disabled={exam.notes_locked || busy !== ''} />
          {exam.notes_locked && <Badge>Locked, because answers are graded with them</Badge>}
          {notes !== null && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <Button look="secondary" onClick={onSaveNotes} disabled={busy !== ''}>{busy === 'notes' ? 'Saving…' : 'Save notes'}</Button>
              <p className="text-amber-ink">Not saved yet.</p>
            </div>
          )}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Sheet>
  );
}

/* Shown while the exam is open: the link for students. */
function ShareLink({ link, resultsLink, onClose, closing }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Sheet className="border-brand/40">
      <h2 className="text-xl">This exam is open</h2>
      <p className="mt-1 text-muted">Send this link to your students. It works until you close the exam.</p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input readOnly aria-label="Link for students" value={link} onFocus={(e) => e.target.select()} className="min-h-11 w-full min-w-0 rounded-md border border-line-strong bg-paper px-3" />
        <Button look="secondary" onClick={copy} className="shrink-0">{copied ? 'Copied' : 'Copy link'}</Button>
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2">
        <ButtonLink href={resultsLink}>See results</ButtonLink>
        <Button look="link" onClick={onClose} disabled={closing}>{closing ? 'Closing…' : 'Close to new students'}</Button>
      </div>
      <p className="mt-2 text-sm text-muted">After you close it, students who already joined can still finish.</p>
    </Sheet>
  );
}
