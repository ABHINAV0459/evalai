import { useEffect, useState } from 'react';
import { Page, SiteHeader } from '../components/Page';
import { Button, ButtonLink, Field, Loading, Notice, Sheet } from '../components/ui';
import { callApi } from '../lib/api';
import { loadSaved, removeSaved, saveInBrowser } from '../lib/storage';
import { useAction } from '../lib/useAction';
import { ExamRoom } from './ExamRoom';

const header = <SiteHeader forStudent />;
const reload = () => window.location.reload();

/* What a student sees at the exam link: the start page, then the exam, then "submitted".
   isOwnExam: the teacher of this exam is trying it out in the same browser, for example in the demo. */
export function StudentPage({ examUuid, isOwnExam }) {
  const tokenKey = `evalai_student_${examUuid}`; // the token is this student's ticket to their own exam
  const [token, setToken] = useState(() => loadSaved(tokenKey, null));
  const [session, setSession] = useState(null);
  const [loadError, setLoadError] = useState('');

  // After a refresh, the saved token gets the same exam back from the server.
  useEffect(() => {
    if (!token || session) return;
    callApi(`/student/session/${token}`)
      .then(setSession)
      .catch((err) => {
        if (err.status === 404) {
          removeSaved(tokenKey);
          setToken(null);
        } else {
          setLoadError(err.message);
        }
      });
  }, [token, session, tokenKey]);

  const start = (newSession) => {
    saveInBrowser(tokenKey, newSession.session_token);
    setToken(newSession.session_token);
    setSession(newSession);
  };
  const startOver = () => {
    removeSaved(tokenKey);
    setToken(null);
    setSession(null);
  };

  if (loadError) {
    return (
      <Page header={header} title="Your exam could not be opened">
        <Notice tone="error">{loadError} Your answers are still saved in this browser.</Notice>
        <Button onClick={reload}>Try again</Button>
      </Page>
    );
  }
  if (!token) return <StartPage examUuid={examUuid} onStart={start} />;
  if (!session) return <Page header={header}><Loading>Opening your exam…</Loading></Page>;
  if (session.is_completed) return <SubmittedPage session={session} onAnotherStudent={startOver} resultsLink={isOwnExam && `#/teacher/${examUuid}/results`} />;
  return <ExamRoom session={session} onSubmitted={(result) => setSession({ ...session, ...result, is_completed: true })} />;
}

function StartPage({ examUuid, onStart }) {
  const [exam, setExam] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    callApi(`/student/exam/${examUuid}`).then(setExam).catch((err) => setLoadError(err.message));
  }, [examUuid]);

  if (loadError) return <Page header={header} title="This exam could not be opened"><Notice tone="error">{loadError}</Notice></Page>;
  if (!exam) return <Page header={header}><Loading>Opening the exam…</Loading></Page>;

  const start = (e) => {
    e.preventDefault();
    run('start', async () => onStart(await callApi(`/student/join/${examUuid}`, { method: 'POST', body: { student_name: name.trim() } })));
  };

  return (
    <Page header={header} title={exam.title}>
      <Sheet className="max-w-xl">
        <dl className="grid grid-cols-3 gap-4 border-b border-line pb-5">
          {[['Questions', exam.question_count], ['Marks', exam.total_marks], ['Minutes', exam.duration_minutes]].map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse">
              <dt className="text-sm text-muted">{label}</dt>
              <dd className="text-2xl font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {exam.is_open ? (
          <form onSubmit={start} className="mt-5 space-y-5">
            <p>You can type your answers or add photos of handwritten ones. The timer starts when you press the button.</p>
            {exam.is_demo && <Notice tone="warning">This is a demo. Don’t enter personal details. A made-up name is fine.</Notice>}
            <Field label="Your name" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoComplete="name" required />
            {error && <Notice tone="error">{error}</Notice>}
            <Button type="submit" disabled={busy !== '' || !name.trim()} className="w-full sm:w-auto">{busy ? 'Starting…' : 'Start the exam'}</Button>
          </form>
        ) : (
          <div className="mt-5 space-y-5">
            <Notice tone="warning">This exam is not open right now. Ask your teacher to open it.</Notice>
            <Button look="secondary" onClick={reload}>Check again</Button>
          </div>
        )}
      </Sheet>
    </Page>
  );
}

function SubmittedPage({ session, onAnotherStudent, resultsLink }) {
  return (
    <Page header={header} title="Your answers are submitted">
      <Sheet className="max-w-xl space-y-4">
        <p>{session.student_name}, your teacher now has your answers for “{session.exam_title}”. You can close this page.</p>
        {session.minutes_late > 0 && (
          <Notice tone="warning">You submitted {session.minutes_late} {session.minutes_late === 1 ? 'minute' : 'minutes'} after the time limit. Your answers are saved and marked “Late” for your teacher.</Notice>
        )}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {resultsLink && <ButtonLink href={resultsLink}>Grade it as the teacher</ButtonLink>}
          <Button look="link" onClick={onAnotherStudent}>Another student on this device? Start here</Button>
        </div>
      </Sheet>
    </Page>
  );
}
