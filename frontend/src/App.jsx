import { useEffect, useState } from 'react';
import { Page } from './components/Page';
import { ButtonLink, Notice } from './components/ui';
import { loadSaved, saveInBrowser } from './lib/storage';
import { mayLeavePage } from './lib/useClassGrading';
import { CreateExamPage } from './pages/CreateExamPage';
import { ExamPage } from './pages/ExamPage';
import { HomePage } from './pages/HomePage';
import { ResultsPage } from './pages/ResultsPage';
import { StudentPage } from './pages/StudentPage';
import { TeacherPage } from './pages/TeacherPage';

/* The page address decides what to show, so a refresh stays on the same page.
   A link copied from a message can have a "." or "/" stuck to its end, or "%E2%80%A6", which is "…". It is left out. */
function readAddress() {
  const address = window.location.hash.slice(1).replace(/(\W|%[\dA-F]{2})+$/i, '');
  const student = address.match(/^\/exam\/([^/]+)\/join$/);
  if (student) return { page: 'student', examUuid: student[1] };
  if (address === '/teacher/new') return { page: 'create' };
  const teacher = address.match(/^\/teacher\/([^/]+)(\/results)?$/);
  if (teacher) return { page: teacher[2] ? 'results' : 'exam', examUuid: teacher[1] };
  if (address === '/teacher') return { page: 'teacher' };
  return { page: 'home' };
}

export default function App() {
  const [{ page, examUuid }, setAddress] = useState(readAddress);
  // The teacher's exams are saved only in this browser. Each one has the secret key that opens its results.
  const [myExams, setMyExams] = useState(() => loadSaved('evalai_my_exams', []));
  const [draftErrors, setDraftErrors] = useState({}); // exam link id -> why AI could not draft its marking scheme
  const [notSaved, setNotSaved] = useState(false);

  useEffect(() => {
    const handleAddressChange = (event) => {
      if (!mayLeavePage()) {
        window.history.replaceState(null, '', event.oldURL); // stay here, and put the old address back
        return;
      }
      setAddress(readAddress());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', handleAddressChange);
    return () => window.removeEventListener('hashchange', handleAddressChange);
  }, []);

  /* All exams of this browser. What could not be saved is only in this tab, and other tabs may have saved new ones.
     An old demo that another tab has replaced stays away. */
  const allExams = () => {
    const saved = loadSaved('evalai_my_exams', []);
    const onlyHere = myExams.filter((exam) => (notSaved || !exam.is_demo) && !saved.some((other) => other.link_uuid === exam.link_uuid));
    return [...onlyHere, ...saved];
  };
  const saveExams = (exams) => {
    setNotSaved(!saveInBrowser('evalai_my_exams', exams));
    setMyExams(exams);
  };
  const addExam = ({ title, link_uuid, teacher_key }) => {
    saveExams([{ title, link_uuid, teacher_key }, ...allExams()]);
  };
  const openExam = ({ link_uuid }, draftError) => {
    setDraftErrors((all) => ({ ...all, [link_uuid]: draftError }));
    window.location.hash = `/teacher/${link_uuid}`;
  };

  /* Each click on "Try the demo" starts with a fresh demo exam. The old one leaves the list. */
  const addDemo = ({ title, link_uuid, teacher_key }) => {
    const others = allExams().filter((exam) => !exam.is_demo);
    saveExams([{ title, link_uuid, teacher_key, is_demo: true }, ...others]);
    window.location.hash = `/teacher/${link_uuid}/results`;
  };

  if (page === 'home') return <HomePage onDemo={addDemo} />;
  if (page === 'student') return <StudentPage key={examUuid} examUuid={examUuid} isOwnExam={myExams.some((exam) => exam.link_uuid === examUuid)} />;
  if (page === 'create') return <CreateExamPage onSaved={addExam} onReady={openExam} />;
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
