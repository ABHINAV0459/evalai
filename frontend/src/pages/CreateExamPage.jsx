import { useState } from 'react';
import { Page } from '../components/Page';
import { PhotoPicker } from '../components/PhotoPicker';
import { SchemeEditor } from '../components/SchemeEditor';
import { Button, Field, Loading, Notice, Sheet } from '../components/ui';
import { callApi } from '../lib/api';
import { photoForServer } from '../lib/photo';
import { isBlankScheme, newPoint, schemeForServer, schemeProblem } from '../lib/scheme';
import { useAction } from '../lib/useAction';

let lastKey = 0;
const newQuestion = () => ({ key: ++lastKey, text: '', photo: null, marks: '', scheme: [newPoint()] });
const isWhole = (value, min, max) => Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;

/* Returns the first thing that is missing or wrong, or '' when the exam can be created. */
function findProblem(title, minutes, questions) {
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

/* The form where a teacher writes an exam. */
export function CreateExamPage({ onCreated }) {
  const [title, setTitle] = useState('');
  const [minutes, setMinutes] = useState('30');
  const [questions, setQuestions] = useState(() => [newQuestion()]);
  const [problem, setProblem] = useState('');
  const { busy, error, run } = useAction();

  const change = (key, part) => setQuestions((all) => all.map((question) => (question.key === key ? { ...question, ...part } : question)));
  const needsDraft = questions.some((question) => isBlankScheme(question.scheme));

  const create = () => {
    const found = findProblem(title, minutes, questions);
    setProblem(found);
    if (found) return;

    run('create', async () => {
      const exam = await callApi('/exam/create', {
        method: 'POST',
        body: {
          title: title.trim(),
          duration_minutes: Number(minutes),
          questions: questions.map((question) => ({
            question_text: question.text.trim(),
            question_image_b64: photoForServer(question.photo),
            total_marks: Number(question.marks),
            rubric_items: schemeForServer(question.scheme),
          })),
        },
      });
      let draftError = '';
      if (needsDraft) {
        // The exam is safely saved by now. If drafting fails, the teacher can try again on the exam page.
        await callApi(`/exam/${exam.link_uuid}/draft-schemes`, { method: 'POST', teacherKey: exam.teacher_key }).catch((err) => { draftError = err.message; });
      }
      onCreated(exam, draftError);
    });
  };

  return (
    <Page title="Create an exam">
      <fieldset disabled={busy !== ''} className="space-y-6">
        <Sheet className="grid gap-5 sm:grid-cols-[1fr_12rem]">
          <Field label="Exam title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} placeholder="For example: Data structures, unit test 1" />
          <Field label="Time limit in minutes" type="number" min="1" max="480" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Sheet>

        {questions.map((question, index) => (
          <Sheet key={question.key} aria-label={`Question ${index + 1}`} className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xl">Question {index + 1}</h2>
              {questions.length > 1 && (
                <Button look="link" onClick={() => setQuestions((all) => all.filter((other) => other.key !== question.key))} aria-label={`Remove question ${index + 1}`}>Remove</Button>
              )}
            </div>
            <div className="grid gap-5 sm:grid-cols-[1fr_7rem]">
              <Field label="Question" as="textarea" rows={3} value={question.text} onChange={(e) => change(question.key, { text: e.target.value })} />
              <Field label="Marks" type="number" min="1" max="500" inputMode="numeric" value={question.marks} onChange={(e) => change(question.key, { marks: e.target.value })} />
            </div>
            <PhotoPicker
              photo={question.photo}
              onChange={(photo) => change(question.key, { photo })}
              label="Add a photo (optional)"
              hint="A diagram, or a photo of a whole question paper"
              alt={`Photo for question ${index + 1}`}
            />
            <div>
              <h3>Marking scheme</h3>
              <p className="mb-2 text-sm text-muted">What must an answer say to earn marks? Leave this blank and AI will draft it. You check it before students join.</p>
              <SchemeEditor points={question.scheme} totalMarks={question.marks} onChange={(scheme) => change(question.key, { scheme })} />
            </div>
          </Sheet>
        ))}

        <Button look="secondary" onClick={() => setQuestions((all) => [...all, newQuestion()])}>Add a question</Button>
      </fieldset>

      <div className="space-y-4 border-t border-line-strong pt-6">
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
