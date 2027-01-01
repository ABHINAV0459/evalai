import { useEffect, useState } from 'react';
import { Page } from './components/Page';
import { ButtonLink, Notice } from './components/ui';
import { loadSaved, saveInBrowser } from './lib/storage';
import { CreateExamPage } from './pages/CreateExamPage';
import { ExamPage } from './pages/ExamPage';
import { ResultsPage } from './pages/ResultsPage';
import { StudentPage } from './pages/StudentPage';
import { TeacherPage } from './pages/TeacherPage';

/* The page address decides what to show, so a refresh stays on the same page. */
function readAddress() {
  const address = window.location.hash.slice(1);
  const student = address.match(/^\/exam\/([^/]+)\/join$/);
  if (student) return { page: 'student', examUuid: student[1] };
  if (address === '/teacher/new') return { page: 'create' };
  const teacher = address.match(/^\/teacher\/([^/]+)(\/results)?$/);
  if (teacher) return { page: teacher[2] ? 'results' : 'exam', examUuid: teacher[1] };
  return { page: 'teacher' };
}

export default function App() {
  const [{ page, examUuid }, setAddress] = useState(readAddress);
  // The teacher's exams are saved only in this browser. Each one has the secret key that opens its results.
  const [myExams, setMyExams] = useState(() => loadSaved('evalai_my_exams', []));
  const [draftErrors, setDraftErrors] = useState({}); // exam link id -> why AI could not draft its marking scheme
  const [notSaved, setNotSaved] = useState(false);

  useEffect(() => {
    const handleAddressChange = () => {
      setAddress(readAddress());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', handleAddressChange);
    return () => window.removeEventListener('hashchange', handleAddressChange);
  }, []);

  const addExam = ({ title, link_uuid, teacher_key }, draftError) => {
    const exams = [{ title, link_uuid, teacher_key }, ...loadSaved('evalai_my_exams', [])];
    setNotSaved(!saveInBrowser('evalai_my_exams', exams));
    setMyExams(exams);
    setDraftErrors((all) => ({ ...all, [link_uuid]: draftError }));
    window.location.hash = `/teacher/${link_uuid}`;
  };

  if (page === 'student') return <StudentPage key={examUuid} examUuid={examUuid} />;
  if (page === 'create') return <CreateExamPage onCreated={addExam} />;
  if (page === 'teacher') return <TeacherPage exams={myExams} />;

  const exam = myExams.find((each) => each.link_uuid === examUuid);
  if (!exam) {
    return (
      <Page title="This exam is not in this browser">
        <Notice>An exam can only be opened in the browser that created it. This keeps its results private.</Notice>
        <ButtonLink href="#/teacher">See your exams</ButtonLink>
      </Page>
    );
  }
  if (page === 'results') return <ResultsPage key={examUuid} exam={exam} />;
  return <ExamPage key={examUuid} exam={exam} draftError={draftErrors[examUuid]} notSaved={notSaved} />;
}
