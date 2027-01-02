import { useCallback, useEffect, useRef, useState } from 'react';
import { AnswerReview } from '../components/AnswerReview';
import { ClassGrading } from '../components/ClassGrading';
import { Page } from '../components/Page';
import { Badge, Button, ButtonLink, Loading, Notice, Sheet } from '../components/ui';
import { callApi } from '../lib/api';
import { useAction } from '../lib/useAction';
import { gradeAlone, useClassGrading } from '../lib/useClassGrading';

const REFRESH_EVERY = 10_000; // milliseconds

const needsReview = (answer) => answer.review_reason !== null && answer.teacher_marks === null;
const isUngraded = (answer) => answer.marks === null && !needsReview(answer);
const canBeGraded = (student) => student.is_completed && student.submissions.some((answer) => answer.can_grade);
const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;

/* All students of one exam: who submitted, their marks, and which answers the teacher should look at. */
export function ResultsPage({ exam: { link_uuid, teacher_key } }) {
  const [exam, setExam] = useState(null); // the questions, loaded once
  const [students, setStudents] = useState(null); // answers and marks, loaded again and again
  const [problems, setProblems] = useState({}); // answer id -> why AI did not grade it
  const [openStudent, setOpenStudent] = useState(null);
  const [loadError, setLoadError] = useState('');
  const newest = useRef([]); // the students as they are now. Grading a whole class takes minutes, and they change meanwhile

  const refresh = useCallback(async () => {
    try {
      newest.current = await callApi(`/exam/${link_uuid}/results`, { teacherKey: teacher_key });
      setStudents(newest.current);
      setLoadError('');
    } catch (err) {
      setLoadError(err.message);
    }
  }, [link_uuid, teacher_key]);

  useEffect(() => {
    callApi(`/exam/${link_uuid}`, { teacherKey: teacher_key }).then(setExam).catch((err) => setLoadError(err.message));
  }, [link_uuid, teacher_key]);

  // New answers appear by themselves, but only while the teacher is looking at this page.
  useEffect(() => {
    const refreshIfVisible = () => document.visibilityState === 'visible' && refresh();
    refresh();
    const timer = setInterval(refreshIfVisible, REFRESH_EVERY);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, [refresh]);

  /* Let AI grade all ungraded answers of one student. Returns the ones that it could not grade. */
  const gradeStudent = async ({ session_id, submissions }) => {
    const keep = (failed) => setProblems((all) => ({
      ...all, ...Object.fromEntries(submissions.map(({ id }) => [id, failed.find((problem) => problem.submission_id === id)?.error])),
    }));
    keep([]);
    const failed = await callApi(`/evaluate/batch/${session_id}`, { method: 'POST', teacherKey: teacher_key });
    keep(failed);
    await refresh();
    return failed;
  };
  const classGrading = useClassGrading((student) => {
    const now = newest.current.find((each) => each.session_id === student.session_id);
    return canBeGraded(now) ? gradeStudent(now) : []; // the teacher may have set the marks in the meantime
  });
  const aiIsOff = classGrading.progress !== null || classGrading.elsewhere;

  if (!exam || !students) {
    return loadError
      ? <Page title="The results could not be opened"><Notice tone="error">{loadError}</Notice><Button onClick={() => window.location.reload()}>Try again</Button></Page>
      : <Page><Loading>Loading the results…</Loading></Page>;
  }

  const changeAnswer = (changed) => {
    newest.current = newest.current.map((student) => ({
      ...student, submissions: student.submissions.map((answer) => (answer.id === changed.id ? changed : answer)),
    }));
    setStudents(newest.current);
  };
  const submitted = students.filter((student) => student.is_completed).length;
  const toReview = students.flatMap((student) => student.submissions).filter(needsReview).length;

  return (
    <Page title={exam.title} intro={students.length > 0 && `${submitted} of ${count(students.length, 'student', 'students')} submitted. ${toReview > 0 ? `${count(toReview, 'answer needs', 'answers need')} your review.` : ''}`}>
      {exam.is_demo && <DemoGuide studentLink={`#/exam/${link_uuid}/join`} />}
      {loadError && <Notice tone="error">The latest results could not be loaded. {loadError}</Notice>}
      {students.length === 0 ? (
        <Sheet className="py-12 text-center">
          <h2 className="text-xl">No students yet</h2>
          <p className="mt-1 text-muted">Students appear here when they start the exam.</p>
          <ButtonLink href={`#/teacher/${link_uuid}`} className="mt-5">Get the student link</ButtonLink>
        </Sheet>
      ) : (
        <>
          <ClassGrading students={students.filter(canBeGraded)} {...classGrading} />
          <ul className="divide-y divide-line rounded-lg border border-line bg-white">
            {students.map((student) => (
              <StudentRow
                key={student.session_id}
                student={student}
                questions={exam.questions}
                teacherKey={teacher_key}
                isOpen={openStudent === student.session_id}
                onToggle={() => setOpenStudent(openStudent === student.session_id ? null : student.session_id)}
                onChangeAnswer={changeAnswer}
                onGrade={() => gradeAlone(() => gradeStudent(student))}
                problems={problems}
                aiIsOff={aiIsOff}
              />
            ))}
          </ul>
          <ButtonLink look="link" href={`#/teacher/${link_uuid}`}>Questions, marking schemes and student link</ButtonLink>
        </>
      )}
    </Page>
  );
}

/* Shown only in the demo: what to try in two minutes. */
function DemoGuide({ studentLink }) {
  return (
    <Sheet className="border-brand/40" aria-label="About this demo">
      <h2 className="text-xl">Try it in 2 minutes</h2>
      <ol className="mt-3 list-decimal space-y-1 pl-5 marker:font-bold">
        <li><strong>Open Meera.</strong> AI could not read a number in the photo, so it asks you. Correct the text or set the mark.</li>
        <li><strong>Take the exam yourself.</strong> It has 2 short questions. Answer one of them wrong on purpose.</li>
        <li><strong>Come back here</strong> and let AI grade your answers.</li>
      </ol>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        <ButtonLink href={studentLink}>Take the exam as a student</ButtonLink>
        <p className="text-sm text-muted">These students are made up, and only you can see this copy. Don’t enter personal details.</p>
      </div>
    </Sheet>
  );
}

/* One student in the list. problems: answer id -> why AI did not grade it. aiIsOff: a whole class is being graded. */
function StudentRow({ student, questions, teacherKey, isOpen, onToggle, onChangeAnswer, onGrade, problems, aiIsOff }) {
  const { busy, error, run } = useAction();
  const answers = student.submissions;
  const ungraded = answers.filter(isUngraded);
  const toReview = answers.filter(needsReview).length;
  const isFinal = student.is_completed && answers.every((answer) => answer.marks !== null);
  const marks = answers.reduce((sum, answer) => sum + answer.marks, 0);
  const totalMarks = questions.reduce((sum, question) => sum + question.total_marks, 0);

  const failedCount = ungraded.filter((answer) => problems[answer.id]).length;

  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        disabled={!student.is_completed}
        aria-expanded={student.is_completed ? isOpen : undefined}
        className={`grid w-full grid-cols-[1fr_auto] items-center gap-x-5 px-5 py-4 text-left enabled:hover:bg-brand-soft/50 disabled:cursor-default sm:px-7 ${isOpen ? 'bg-brand-soft/50' : ''}`}
      >
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 break-words text-lg font-semibold">{student.student_name}</span>
          {!student.is_completed && <Badge>{student.time_is_up ? 'Time is up, not submitted' : 'Writing now'}</Badge>}
          {student.minutes_late > 0 && <Badge tone="warning">Late, {student.minutes_late} min</Badge>}
          {toReview > 0 && <Badge tone="warning">Needs teacher review{toReview > 1 && ` (${toReview})`}</Badge>}
          {ungraded.length > 0 && <Badge>{ungraded.length === answers.length ? 'Not graded' : `${ungraded.length} not graded`}</Badge>}
        </span>
        <span className="text-right">
          <span className="block text-lg font-bold tabular-nums">{isFinal ? marks : '–'} / {totalMarks}</span>
          {student.is_completed && <span className="block text-sm text-brand underline underline-offset-4">{isOpen ? 'Close' : 'Open'}</span>}
        </span>
      </button>

      {isOpen && (
        <div className="border-t border-line px-5 sm:px-7">
          {ungraded.length > 0 && (
            <div className="space-y-4 pt-6">
              {busy ? <Loading>AI is grading. This can take up to a minute…</Loading> : <Button onClick={() => run('grade', onGrade)} disabled={aiIsOff}>Grade {count(ungraded.length, 'answer', 'answers')} with AI</Button>}
              {!busy && (error || failedCount > 0) && (
                <Notice tone="error">{error || `${count(failedCount, 'answer was', 'answers were')} not graded. The reason is next to each one.`}</Notice>
              )}
            </div>
          )}
          <div className="divide-y divide-line">
            {answers.map((answer) => {
              const index = questions.findIndex((question) => question.id === answer.question_id);
              return (
                <AnswerReview
                  key={answer.id}
                  number={index + 1}
                  question={questions[index]}
                  answer={answer}
                  teacherKey={teacherKey}
                  problem={answer.can_grade ? problems[answer.id] : ''}
                  disabled={busy !== ''}
                  aiIsOff={aiIsOff}
                  onChange={onChangeAnswer}
                />
              );
            })}
          </div>
        </div>
      )}
    </li>
  );
}
