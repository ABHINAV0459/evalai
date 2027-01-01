import React, { useState, useEffect, useCallback } from 'react';
import { CreateExamPage } from './pages/CreateExamPage';
import { ExamPage } from './pages/ExamPage';
import { StudentPage } from './pages/StudentPage';
import { TeacherPage } from './pages/TeacherPage';

const API_URL = 'http://localhost:8000';

/* Call the backend. If anything goes wrong, throw an error whose message can be shown to the user. */
async function callApi(path, options) {
  let res;
  try {
    res = await fetch(API_URL + path, options);
  } catch {
    throw new Error('Could not reach the EvalAI server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = Array.isArray(data.detail) ? data.detail[0].msg : data.detail;
    const error = new Error(reason || 'Something went wrong. Please try again.');
    error.status = res.status;
    throw error;
  }
  return data;
}

/* Keep things in this browser, so refreshing the page does not lose them. */
function loadSaved(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function saveInBrowser(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // the browser's storage is full or turned off
  }
}

/* A card in the middle of the page for short messages. */
function MessageCard({ title, children }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-6">
      <div className="text-center p-8 bg-white rounded-xl border border-slate-200 shadow-sm max-w-md">
        <h2 className="text-2xl font-bold text-slate-800 mb-2">{title}</h2>
        <div className="text-slate-500">{children}</div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   TEACHER RESULTS — Submissions & Grading Dashboard (Multi-Question)
   ═══════════════════════════════════════════════════════════ */
function TeacherResults({ exam }) {
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(true);
  const [gradingId, setGradingId] = useState(null);
  const [expandedStudentId, setExpandedStudentId] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [gradingErrors, setGradingErrors] = useState({}); // submission id -> why it was not graded

  const fetchResults = useCallback(async () => {
    try {
      const data = await callApi(`/exam/${exam.link_uuid}/results`, { headers: { 'X-Teacher-Key': exam.teacher_key } });
      setResults(data.results);
      setLoadError('');
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, [exam.link_uuid, exam.teacher_key]);

  useEffect(() => {
    fetchResults();
    // Auto-poll every 3 seconds for live updates
    const intervalId = setInterval(fetchResults, 3000);
    return () => clearInterval(intervalId);
  }, [fetchResults]);

  const handleEvaluate = async (submissionId) => {
    setGradingId(submissionId);
    let problem = null;
    try {
      await callApi(`/evaluate/${submissionId}`, { method: 'POST', headers: { 'X-Teacher-Key': exam.teacher_key } });
      await fetchResults();
    } catch (err) {
      problem = err.message;
    }
    setGradingErrors(prev => ({ ...prev, [submissionId]: problem }));
    setGradingId(null);
  };

  const handleEvaluateAll = async (student) => {
    const ungraded = student.submissions.filter(sub => !sub.evaluation);
    setGradingId('batch-' + student.session_id);
    let problems;
    try {
      const data = await callApi(`/evaluate/batch/${student.session_id}`, { method: 'POST', headers: { 'X-Teacher-Key': exam.teacher_key } });
      problems = Object.fromEntries(data.failed.map(item => [item.submission_id, item.error]));
      await fetchResults();
    } catch (err) {
      // The whole request failed, so none of these answers were graded.
      problems = Object.fromEntries(ungraded.map(sub => [sub.id, err.message]));
    }
    setGradingErrors(problems);
    setGradingId(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-left">
      <header className="bg-slate-900 border-b border-slate-700">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold text-white">Live Results Dashboard</h1>
            <p className="text-sm text-slate-400">{exam.title}</p>
          </div>
          <nav className="flex shrink-0 gap-4 text-sm font-semibold text-slate-300">
            <a href={`#/teacher/${exam.link_uuid}`} className="hover:text-white">Student link</a>
            <a href="#/teacher" className="hover:text-white">All exams</a>
          </nav>
        </div>
      </header>
      
      <main className="max-w-6xl mx-auto px-6 py-8">
        {loadError && (
          <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">Could not load the latest results: {loadError}</p>
        )}
        {loading ? (
          <p className="text-center text-slate-500">Loading student data...</p>
        ) : results.length === 0 ? !loadError && (
          <div className="bg-white rounded-xl border border-slate-200 p-12 text-center shadow-sm">
            <h3 className="text-lg font-semibold text-slate-800 mb-1">No Student Submissions</h3>
            <p className="text-slate-500 text-sm">Students will appear here magically when they join and submit.</p>
          </div>
        ) : (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                  <th className="px-6 py-4">Student Name</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4">Overall Score</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {results.map((student) => {
                  const isExpanded = expandedStudentId === student.session_id;
                  
                  // Calculate total score across all questions
                  const totalAwarded = student.submissions.reduce((sum, sub) => sum + (sub.evaluation?.total_marks_awarded || 0), 0);
                  const totalPossible = student.submissions.reduce((sum, sub) => sum + (sub.total_marks || 0), 0);
                  const allGraded = student.submissions.length > 0 && student.submissions.every(sub => sub.evaluation);
                  const score = allGraded ? `${totalAwarded} / ${totalPossible}` : '--';
                  const failedCount = student.submissions.filter(sub => !sub.evaluation && gradingErrors[sub.id]).length;
                  
                  return (
                    <React.Fragment key={student.session_id}>
                      <tr className="hover:bg-slate-50 transition-colors">
                        <td className="px-6 py-4 font-semibold text-slate-800">{student.student_name}</td>
                        <td className="px-6 py-4">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${
                            student.is_completed ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700 animate-pulse'
                          }`}>
                            {student.is_completed ? 'Completed' : 'Writing...'}
                          </span>
                          {student.minutes_late > 0 && <strong className="ml-2">Late ({student.minutes_late} min)</strong>}
                        </td>
                        <td className="px-6 py-4 font-mono font-bold">{score}</td>
                        <td className="px-6 py-4 text-right">
                          <button onClick={() => setExpandedStudentId(isExpanded ? null : student.session_id)}
                            className="text-xs font-semibold text-blue-600 hover:text-blue-800 bg-blue-50 px-3 py-1.5 rounded-lg border border-blue-200">
                            {isExpanded ? 'Hide Details' : 'Review Assessment'}
                          </button>
                        </td>
                      </tr>
                      
                      {isExpanded && (
                        <tr>
                          <td colSpan="4" className="bg-slate-50/50 px-8 py-6">
                            {/* Evaluate All Button */}
                            {student.is_completed && student.submissions.some(sub => !sub.evaluation) && (
                              <div className="mb-4 text-center">
                                <button
                                  onClick={() => handleEvaluateAll(student)}
                                  disabled={gradingId !== null}
                                  className="px-5 py-2.5 bg-blue-700 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
                                >
                                  {gradingId !== null ? 'AI is Grading...' : `Evaluate All ${student.submissions.filter(s => !s.evaluation).length} Answers via Zero-Shot AI`}
                                </button>
                                {failedCount > 0 && gradingId === null && (
                                  <p className="mt-3 text-sm font-semibold text-red-700">
                                    {failedCount} of {student.submissions.length} answers could not be graded. The reason is shown next to each one.
                                  </p>
                                )}
                              </div>
                            )}

                            {/* Per-question breakdown */}
                            <div className="space-y-6">
                              {student.submissions.map((sub, subIdx) => (
                                <div key={sub.id} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                                  <div className="bg-white rounded-xl border border-slate-200 p-5">
                                    <h4 className="text-xs font-bold uppercase text-slate-400 mb-1">Question {subIdx + 1}</h4>
                                    <div className="text-sm text-blue-800 bg-blue-50 p-3 rounded-lg mb-3 font-semibold">
                                      {sub.question_text || "See image below"}
                                    </div>
                                    {sub.question_image_b64 && (
                                      <img src={`data:image/jpeg;base64,${sub.question_image_b64}`} alt="Question" className="max-h-40 rounded-lg border border-slate-200 mb-3" />
                                    )}
                                    <h4 className="text-xs font-bold uppercase text-slate-400 mb-2 mt-3">Student's Answer</h4>
                                    {sub.answer_image_b64 ? (
                                      <div>
                                        <img src={`data:image/jpeg;base64,${sub.answer_image_b64}`} alt="Handwritten answer" className="max-h-48 rounded-lg border border-slate-200 mb-2" />
                                        {sub.student_answer && (
                                          <div className="text-slate-600 text-xs italic bg-slate-50 p-2 rounded mt-1">
                                            Also typed: "{sub.student_answer}"
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <div className="text-slate-700 text-sm whitespace-pre-wrap bg-slate-50 p-4 rounded-lg border border-slate-100">
                                        {sub.student_answer || "No answer given."}
                                      </div>
                                    )}
                                  </div>

                                  <div className="bg-white rounded-xl border border-slate-200 p-5">
                                    <h4 className="text-xs font-bold uppercase text-slate-400 mb-3">Zero-Shot AI Grading — Q{subIdx + 1}</h4>
                                    {sub.evaluation ? (
                                      <div className="space-y-4">
                                        <div className="text-lg font-bold text-blue-700 bg-blue-50 px-3 py-2 rounded-lg text-center">
                                          {sub.evaluation.total_marks_awarded} / {sub.total_marks} Marks
                                        </div>
                                        <div className="space-y-3">
                                          {sub.evaluation.breakdown.map((item, idx) => (
                                            <div key={idx} className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs">
                                              <div className="flex justify-between font-semibold text-slate-700 mb-1">
                                                <span>{item.criteria}</span>
                                                <span className="text-blue-700">{item.marks_awarded}/{item.max_marks || sub.total_marks}</span>
                                              </div>
                                              <p className="text-slate-500 italic">"{item.reasoning}"</p>
                                            </div>
                                          ))}
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="text-center py-8">
                                        {gradingErrors[sub.id] && gradingId === null && (
                                          <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-left text-sm text-red-700">
                                            <strong>Not graded.</strong> {gradingErrors[sub.id]}
                                          </p>
                                        )}
                                        <button onClick={() => handleEvaluate(sub.id)} disabled={gradingId !== null || !student.is_completed}
                                          className="px-5 py-2.5 bg-blue-700 text-white rounded-lg text-sm font-semibold disabled:opacity-50">
                                          {gradingId === sub.id ? 'AI is inventing Rubric & Grading...' : !student.is_completed ? 'Wait for Student to Submit' : 'Evaluate via Zero-Shot AI'}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   APP — Main Router
   The page address decides what to show, so a refresh stays on the same page.
   ═══════════════════════════════════════════════════════════ */
function readRoute() {
  const address = window.location.hash.slice(1);
  const student = address.match(/^\/exam\/([^/]+)\/join$/);
  if (student) return { page: 'student', examUuid: student[1] };
  if (address === '/teacher/new') return { page: 'create' };
  const teacher = address.match(/^\/teacher\/([^/]+)(\/results)?$/);
  if (teacher) return { page: teacher[2] ? 'results' : 'exam', examUuid: teacher[1] };
  return { page: 'teacher' };
}

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [myExams, setMyExams] = useState(() => loadSaved('evalai_my_exams', []));
  const [draftErrors, setDraftErrors] = useState({}); // exam link id -> why AI could not draft its marking scheme

  useEffect(() => {
    const handleAddressChange = () => setRoute(readRoute());
    window.addEventListener('hashchange', handleAddressChange);
    return () => window.removeEventListener('hashchange', handleAddressChange);
  }, []);

  const handleExamCreated = ({ title, link_uuid, teacher_key }, draftError) => {
    const exams = [{ title, link_uuid, teacher_key }, ...loadSaved('evalai_my_exams', [])];
    if (!saveInBrowser('evalai_my_exams', exams)) {
      alert('This browser could not save your exam. Keep this page open, or you will lose access to the results.');
    }
    setMyExams(exams);
    setDraftErrors(all => ({ ...all, [link_uuid]: draftError }));
    window.location.hash = `/teacher/${link_uuid}`;
  };

  if (route.page === 'student') return <StudentPage key={route.examUuid} examUuid={route.examUuid} />;
  if (route.page === 'teacher') return <TeacherPage exams={myExams} />;
  if (route.page === 'create') return <CreateExamPage onCreated={handleExamCreated} />;

  const exam = myExams.find(e => e.link_uuid === route.examUuid);
  if (!exam) {
    return (
      <MessageCard title="This exam is not in this browser">
        <p>Only the browser that created an exam can open its results.</p>
        <a href="#/teacher" className="mt-4 inline-block font-semibold text-blue-600 hover:text-blue-800">Create an exam</a>
      </MessageCard>
    );
  }
  if (route.page === 'results') return <TeacherResults key={exam.link_uuid} exam={exam} />;
  return <ExamPage key={exam.link_uuid} exam={exam} draftError={draftErrors[exam.link_uuid]} />;
}
