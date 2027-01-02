import { useRef, useState } from 'react';
import { NotesBox, SpellingSwitch } from '../components/GradingRules';
import { Page } from '../components/Page';
import { PhotoPicker } from '../components/PhotoPicker';
import { SchemeEditor } from '../components/SchemeEditor';
import { Button, Field, Loading, Notice, Sheet } from '../components/ui';
import { callApi } from '../lib/api';
import { blankExam, isDraftKey, isDraftSaved, loadDraft, newQuestion, removeDraft, saveDraft } from '../lib/draft';
import { photoLimit, photosForServer } from '../lib/photo';
import { isBlankScheme, schemeForServer, schemeProblem } from '../lib/scheme';
import { useAction } from '../lib/useAction';
import { useOtherTabs } from '../lib/useOtherTabs';

const isWhole = (value, min, max) => Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;

/* Returns the first thing that is missing or wrong, or '' when the exam can be created. */
function findProblem({ title, minutes, questions }) {
  if (!title.trim()) return 'Give the exam a title.';
  if (!isWhole(minutes, 1, 480)) return 'The time limit must be between 1 and 480 whole minutes.';
  for (const [index, question] of questions.entries()) {
    const name = `Question ${index + 1}`;
    if (!question.text.trim() && !question.photo) return `${name} needs some text or a photo.`;
    if (!isWhole(question.marks, 1, 500)) return `${name} needs its marks, as a whole number.`;
    const problem = schemeProblem(question.scheme, question.marks);
    if (problem) return `${name}, marking scheme: ${problem}`;
  }
  return '';
}

/* The form where a teacher writes an exam. onSaved: the exam is on the server now. onReady: it can be opened. */
export function CreateExamPage({ onSaved, onReady }) {
  const [draft, setDraft] = useState(loadDraft); // the half-written exam from last time
  const [exam, setExam] = useState(() => draft ?? blankExam());
  const newest = useRef(exam); // a new photo takes a moment to get ready, and the teacher may type more in that time
  const [isSaved, setIsSaved] = useState(isDraftSaved);
  const [problem, setProblem] = useState('');
  const { busy, error, run } = useAction();

  const { title, minutes, questions, spellingCounts, notes } = exam;
  const needsDraft = questions.some((question) => isBlankScheme(question.scheme));

  const show = (next) => {
    newest.current = next;
    setExam(next);
    setIsSaved(isDraftSaved());
  };
  const changeExam = (part) => {
    const next = { ...newest.current, ...part };
    saveDraft(next);
    show(next);
  };
  const changeQuestion = (key, part) => changeExam({
    questions: newest.current.questions.map((question) => (question.key === key ? { ...question, ...part } : question)),
  });
  const startAgain = () => {
    if (!window.confirm('Delete this half-written exam and start with an empty form?')) return;
    removeDraft();
    setDraft(null);
    show(blankExam());
  };
  // If this page is open in two tabs, both show the same half-written exam.
  useOtherTabs((changedKey) => {
    if (!isDraftKey(changedKey) || busy) return;
    const changed = loadDraft();
    setDraft(changed);
    show(changed ?? blankExam());
  });

  const create = () => {
    const found = findProblem(exam);
    setProblem(found);
    if (found) return;

    run('create', async () => {
      const texts = {
        title: title.trim(),
        duration_minutes: Number(minutes),
        spelling_counts: spellingCounts,
        notes,
        questions: questions.map((question) => ({
          question_text: question.text.trim(),
          total_marks: Number(question.marks),
          rubric_items: schemeForServer(question.scheme),
        })),
      };
      const photos = await photosForServer(questions.map((question) => question.photo), texts);
      const created = await callApi('/exam/create', {
        method: 'POST',
        body: { ...texts, questions: texts.questions.map((question, index) => ({ ...question, question_image_b64: photos[index] })) },
      });
      removeDraft();
      onSaved(created);
      let draftError = '';
      if (needsDraft) {
        // The exam is safely saved by now. If drafting fails, the teacher can try again on the exam page.
        await callApi(`/exam/${created.link_uuid}/draft-schemes`, { method: 'POST', teacherKey: created.teacher_key }).catch((err) => { draftError = err.message; });
      }
      onReady(created, draftError);
    });
  };

  return (
    <Page title="Create an exam">
      {draft && !busy && (
        <Notice>
          <p>This is the exam you started earlier. It stays in this browser until you create it.</p>
          <Button look="link" onClick={startAgain}>Delete it and start with an empty form</Button>
        </Notice>
      )}
      <fieldset disabled={busy !== ''} className="space-y-6">
        <Sheet className="grid gap-5 sm:grid-cols-[1fr_12rem]">
          <Field label="Exam title" value={title} onChange={(e) => changeExam({ title: e.target.value })} maxLength={255} placeholder="For example: Data structures, unit test 1" />
          <Field label="Time limit in minutes" type="number" min="1" max="480" inputMode="numeric" value={minutes} onChange={(e) => changeExam({ minutes: e.target.value })} />
        </Sheet>

        {questions.map((question, index) => (
          <Sheet key={question.key} aria-label={`Question ${index + 1}`} className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xl">Question {index + 1}</h2>
              {questions.length > 1 && (
                <Button look="link" onClick={() => changeExam({ questions: questions.filter((other) => other.key !== question.key) })} aria-label={`Remove question ${index + 1}`}>Remove</Button>
              )}
            </div>
            <div className="grid gap-5 sm:grid-cols-[1fr_7rem]">
              <Field label="Question" as="textarea" rows={3} value={question.text} onChange={(e) => changeQuestion(question.key, { text: e.target.value })} />
              <Field label="Marks" type="number" min="1" max="500" inputMode="numeric" value={question.marks} onChange={(e) => changeQuestion(question.key, { marks: e.target.value })} />
            </div>
            <PhotoPicker
              photo={question.photo}
              onChange={(photo) => changeQuestion(question.key, { photo })}
              limit={photoLimit(questions.length)}
              label="Add a photo (optional)"
              hint="A diagram, or a photo of a whole question paper"
              alt={`Photo for question ${index + 1}`}
            />
            <div>
              <h3>Marking scheme</h3>
              <p className="mb-2 text-sm text-muted">What must an answer say to earn marks? Leave this blank and AI will draft it. You check it before students join.</p>
              <SchemeEditor points={question.scheme} totalMarks={question.marks} spellingCounts={spellingCounts} onChange={(scheme) => changeQuestion(question.key, { scheme })} />
            </div>
          </Sheet>
        ))}

        <Button look="secondary" onClick={() => changeExam({ questions: [...questions, newQuestion(questions)] })}>Add a question</Button>

        <Sheet aria-label="Grading rules" className="space-y-5">
          <h2 className="text-xl">Grading rules</h2>
          <SpellingSwitch checked={spellingCounts} onChange={(on) => changeExam({ spellingCounts: on })} />
          <NotesBox notes={notes} onChange={(text) => changeExam({ notes: text })} spellingCounts={spellingCounts} />
        </Sheet>
      </fieldset>

      <div className="space-y-4 border-t border-line-strong pt-6">
        {!isSaved && !busy && <Notice tone="error">This browser has no space left to keep a copy of this exam. Do not refresh or close this page before you create it.</Notice>}
        {(problem || error) && <Notice tone="error">{problem || error}</Notice>}
        {busy ? (
          <Loading>{needsDraft ? 'Creating the exam. AI is drafting the marking scheme, which can take a minute.' : 'Creating the exam…'}</Loading>
        ) : (
          <Button onClick={create}>Create exam</Button>
        )}
      </div>
    </Page>
  );
}
