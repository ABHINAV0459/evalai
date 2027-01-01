import React, { useState, useEffect, useCallback } from 'react';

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

/* Phone photos can be 4 MB or more. Make them smaller, so they upload fast and fit in the browser's storage. */
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.naturalWidth * scale);
      canvas.height = Math.round(image.naturalHeight * scale);
      const context = canvas.getContext('2d');
      context.fillStyle = 'white'; // otherwise see-through areas turn black
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file could not be opened as a photo. Please use a JPG or PNG.'));
    };
    image.src = url;
  });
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
   Reusable Image Drop Zone — Drag & Drop, Paste, Click
   ═══════════════════════════════════════════════════════════ */
function ImageDropZone({ onImageSelected, icon = '📷', label, sublabel, height = 'h-40', accept = 'image/*' }) {
  const [dragging, setDragging] = useState(false);

  const processFile = (file) => {
    if (file) onImageSelected(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processFile(file);
    } else {
      // Handle pasted image from clipboard via drag
      const items = e.dataTransfer.items;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          processFile(items[i].getAsFile());
          break;
        }
      }
    }
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        e.preventDefault();
        processFile(items[i].getAsFile());
        break;
      }
    }
  };

  return (
    <label
      className={`flex flex-col items-center justify-center w-full ${height} border-2 border-dashed rounded-lg cursor-pointer transition-all duration-200 outline-none ${
        dragging
          ? 'border-blue-500 bg-blue-50 scale-[1.01] shadow-lg shadow-blue-100'
          : 'border-slate-300 hover:border-blue-400 hover:bg-blue-50/50'
      }`}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { e.preventDefault(); setDragging(false); }}
      onDrop={handleDrop}
      onPaste={handlePaste}
      tabIndex={0}
    >
      {dragging ? (
        <>
          <span className="text-3xl mb-2 animate-bounce">📥</span>
          <span className="text-sm font-bold text-blue-600">Drop image here!</span>
        </>
      ) : (
        <>
          <span className="text-3xl mb-2">{icon}</span>
          <span className="text-sm font-semibold text-slate-500">{label}</span>
          <span className="text-xs text-slate-400 mt-1">{sublabel}</span>
          <span className="text-xs text-blue-500 mt-2 font-medium">Drop, paste (Ctrl+V), or click to browse</span>
        </>
      )}
      <input type="file" accept={accept} className="hidden" onChange={e => processFile(e.target.files[0])} />
    </label>
  );
}

/* ═══════════════════════════════════════════════════════════
   TEACHER DASHBOARD — Create Exam (Multi-Question + Image Upload)
   ═══════════════════════════════════════════════════════════ */
function TeacherDashboard({ myExams, onExamCreated }) {
  const [title, setTitle] = useState('');
  const [duration, setDuration] = useState('');
  const [questions, setQuestions] = useState([{ text: '', marks: '', imageB64: null, imagePreview: null }]);
  const [inputMode, setInputMode] = useState('type'); // 'type' or 'upload'
  const [paperImageB64, setPaperImageB64] = useState(null);
  const [paperPreview, setPaperPreview] = useState(null);
  const [paperMarks, setPaperMarks] = useState('');
  const [loading, setLoading] = useState(false);

  const addQuestion = () => {
    setQuestions(prev => [...prev, { text: '', marks: '', imageB64: null, imagePreview: null }]);
  };

  const removeQuestion = (idx) => {
    if (questions.length <= 1) return;
    setQuestions(prev => prev.filter((_, i) => i !== idx));
  };

  const updateQuestion = (idx, field, value) => {
    setQuestions(prev => prev.map((q, i) => i === idx ? { ...q, [field]: value } : q));
  };

  const handleQuestionImage = async (idx, file) => {
    try {
      const b64 = await shrinkImage(file);
      updateQuestion(idx, 'imageB64', b64);
      updateQuestion(idx, 'imagePreview', b64);
    } catch (err) {
      alert(err.message);
    }
  };

  const removeQuestionImage = (idx) => {
    updateQuestion(idx, 'imageB64', null);
    updateQuestion(idx, 'imagePreview', null);
  };

  const handlePaperUpload = async (file) => {
    try {
      const b64 = await shrinkImage(file);
      setPaperImageB64(b64);
      setPaperPreview(b64);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleCreate = async () => {
    if (!title.trim() || !duration) {
      alert('Please fill in the exam title and duration.');
      return;
    }

    let payload;

    if (inputMode === 'upload') {
      // Single question from uploaded paper image
      if (!paperImageB64 || !paperMarks) {
        alert('Please upload a question paper and set the total marks.');
        return;
      }
      const rawB64 = paperImageB64.includes(',') ? paperImageB64.split(',')[1] : paperImageB64;
      payload = {
        title,
        duration_minutes: Number(duration),
        questions: [{
          question_text: "See the attached question paper image",
          question_image_b64: rawB64,
          total_marks: Number(paperMarks),
          rubric_items: [{ criteria_description: "AI Auto-Generated Rubric", marks_allocated: Number(paperMarks) }]
        }]
      };
    } else {
      // Multi-question typed mode
      const validQs = questions.filter(q => (q.text.trim() || q.imageB64) && q.marks);
      if (validQs.length === 0) {
        alert('Please add at least one question with marks.');
        return;
      }
      payload = {
        title,
        duration_minutes: Number(duration),
        questions: validQs.map(q => {
          const rawB64 = q.imageB64 ? (q.imageB64.includes(',') ? q.imageB64.split(',')[1] : q.imageB64) : null;
          return {
            question_text: q.text || "See attached image",
            question_image_b64: rawB64,
            total_marks: Number(q.marks),
            rubric_items: [{ criteria_description: "AI Auto-Generated Rubric", marks_allocated: Number(q.marks) }]
          };
        })
      };
    }

    setLoading(true);
    try {
      const data = await callApi('/exam/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      onExamCreated(data);
    } catch (err) {
      alert('Error creating exam: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-12 px-6 text-left">
      {myExams.length > 0 && (
        <div className="max-w-3xl mx-auto mb-6 bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <h2 className="font-bold text-slate-800">Your exams</h2>
          <p className="mb-2 text-sm text-slate-500">Saved in this browser only.</p>
          <ul className="divide-y divide-slate-100">
            {myExams.map(exam => (
              <li key={exam.link_uuid} className="flex items-center justify-between gap-4 py-2 text-sm font-semibold">
                <span className="truncate text-slate-700">{exam.title}</span>
                <span className="flex shrink-0 gap-4 text-blue-600">
                  <a href={`#/teacher/${exam.link_uuid}`} className="hover:text-blue-800">Student link</a>
                  <a href={`#/teacher/${exam.link_uuid}/results`} className="hover:text-blue-800">Results</a>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="max-w-3xl mx-auto bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="bg-slate-900 px-6 py-4">
          <h1 className="text-xl font-bold text-white">Create New Examination</h1>
          <p className="text-slate-400 text-sm">Zero-Shot Mode: AI will invent the grading rubric based on your question.</p>
        </div>
        <div className="p-6 space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Exam Title</label>
              <input type="text" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Biology Final Exam" className="w-full border border-slate-300 rounded-lg p-2.5" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1">Duration (mins)</label>
              <input type="number" value={duration} onChange={e => setDuration(e.target.value === '' ? '' : Number(e.target.value))} placeholder="e.g. 15" className="w-full border border-slate-300 rounded-lg p-2.5" />
            </div>
          </div>

          {/* Input Mode Toggle */}
          <div className="flex items-center gap-2 bg-slate-100 rounded-lg p-1">
            <button
              onClick={() => setInputMode('type')}
              className={`flex-1 py-2 px-4 rounded-md text-sm font-semibold transition-all ${
                inputMode === 'type' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              ✍️ Type Questions
            </button>
            <button
              onClick={() => setInputMode('upload')}
              className={`flex-1 py-2 px-4 rounded-md text-sm font-semibold transition-all ${
                inputMode === 'upload' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              📷 Upload Question Paper
            </button>
          </div>

          {inputMode === 'type' ? (
            /* ── TYPE MODE: Multi-Question ── */
            <div className="space-y-4">
              {questions.map((q, idx) => (
                <div key={idx} className="border border-slate-200 rounded-lg p-5 bg-slate-50 relative">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="font-bold text-slate-800">Question {idx + 1}</h3>
                    {questions.length > 1 && (
                      <button onClick={() => removeQuestion(idx)} className="text-red-400 hover:text-red-600 text-sm font-bold px-2 py-1 rounded hover:bg-red-50 transition-colors" title="Remove question">
                        ✕ Remove
                      </button>
                    )}
                  </div>
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1">Question Text</label>
                      <textarea value={q.text} onChange={e => updateQuestion(idx, 'text', e.target.value)} placeholder="Enter your question here..." className="w-full border border-slate-300 rounded-lg p-3 h-24" />
                    </div>

                    {/* Optional image for this question */}
                    <div>
                      <label className="block text-sm font-semibold text-slate-600 mb-1">Attach Image (optional)</label>
                      {q.imagePreview ? (
                        <div className="relative inline-block">
                          <img src={q.imagePreview} alt="Question" className="max-h-32 rounded-lg border border-slate-200" />
                          <button onClick={() => removeQuestionImage(idx)} className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full w-6 h-6 text-xs font-bold hover:bg-red-600 transition-colors">✕</button>
                        </div>
                      ) : (
                        <ImageDropZone
                          onImageSelected={(file) => handleQuestionImage(idx, file)}
                          icon="📎"
                          label="Attach question image"
                          sublabel="JPG, PNG supported"
                          height="h-20"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-slate-700 mb-1">Marks</label>
                      <input type="number" value={q.marks} onChange={e => updateQuestion(idx, 'marks', e.target.value === '' ? '' : Number(e.target.value))} placeholder="e.g. 10" className="w-32 border border-slate-300 rounded-lg p-2.5" />
                    </div>
                  </div>
                </div>
              ))}

              {/* Add Question Button */}
              <button
                onClick={addQuestion}
                className="w-full py-3 border-2 border-dashed border-slate-300 rounded-lg text-slate-500 font-semibold hover:border-blue-400 hover:text-blue-600 hover:bg-blue-50/50 transition-all flex items-center justify-center gap-2"
              >
                <span className="text-xl">+</span> Add Question
              </button>
            </div>
          ) : (
            /* ── UPLOAD MODE: Question Paper Image ── */
            <div className="border border-slate-200 rounded-lg p-5 bg-slate-50">
              <h3 className="font-bold text-slate-800 mb-4">Upload Question Paper</h3>
              <div className="space-y-4">
                {paperPreview ? (
                  <div className="relative">
                    <img src={paperPreview} alt="Question paper" className="w-full max-h-80 object-contain rounded-lg border border-slate-200 bg-white" />
                    <button
                      onClick={() => { setPaperImageB64(null); setPaperPreview(null); }}
                      className="absolute top-2 right-2 bg-red-500 text-white rounded-full w-8 h-8 text-sm font-bold hover:bg-red-600 transition-colors shadow-lg"
                    >✕</button>
                  </div>
                ) : (
                  <ImageDropZone
                    onImageSelected={(file) => handlePaperUpload(file)}
                    icon="📷"
                    label="Upload question paper image"
                    sublabel="JPG, PNG supported"
                  />
                )}

                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Total Marks for this Paper</label>
                  <input type="number" value={paperMarks} onChange={e => setPaperMarks(e.target.value === '' ? '' : Number(e.target.value))} placeholder="e.g. 50" className="w-32 border border-slate-300 rounded-lg p-2.5" />
                </div>
              </div>
            </div>
          )}

          <button onClick={handleCreate} disabled={loading} className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition-colors disabled:opacity-50">
            {loading ? 'Creating...' : 'Create Examination & Auto-Generate Rubric'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════
   EXAM PUBLISHED — Share Link
   ═══════════════════════════════════════════════════════════ */
function ExamPublished({ exam }) {
  const [isOpen, setIsOpen] = useState(null); // null until the server has told us
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  
  const studentLink = `${window.location.origin}#/exam/${exam.link_uuid}/join`;

  // After a refresh, ask the server whether this exam is open to students.
  useEffect(() => {
    callApi(`/exam/${exam.link_uuid}`, { headers: { 'X-Teacher-Key': exam.teacher_key } })
      .then(data => setIsOpen(data.is_open))
      .catch(err => setLoadError(err.message));
  }, [exam.link_uuid, exam.teacher_key]);

  const changeStatus = async (action) => { // 'publish' or 'close'
    setSaving(true);
    try {
      const data = await callApi(`/exam/${exam.link_uuid}/${action}`, { method: 'POST', headers: { 'X-Teacher-Key': exam.teacher_key } });
      setIsOpen(data.is_open);
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const copyLink = () => {
    navigator.clipboard.writeText(studentLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="min-h-screen bg-slate-50 py-12 px-6 flex items-center justify-center">
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-8 max-w-lg w-full text-center">
        <h2 className="text-2xl font-bold text-slate-800 mb-2">{exam.title}</h2>
        <p className="text-slate-500 mb-6">
          {isOpen === true && 'This exam is open. Send this link to your students. It works until you close the exam.'}
          {isOpen === false && 'Students cannot join right now. Publish the exam to let them in.'}
        </p>

        <div className="bg-slate-50 p-4 rounded-lg border border-slate-200 mb-6 flex items-center justify-between">
          <span className="text-sm font-mono text-slate-600 truncate mr-4">{studentLink}</span>
          <button onClick={copyLink} className="text-xs font-bold bg-slate-200 hover:bg-slate-300 text-slate-700 px-3 py-1.5 rounded transition-colors">
            {copied ? 'Copied!' : 'Copy'}
          </button>
        </div>

        {loadError ? (
          <p className="text-sm text-red-700">{loadError}</p>
        ) : isOpen === null ? (
          <p className="text-sm text-slate-500">Loading...</p>
        ) : isOpen ? (
          <>
            <a href={`#/teacher/${exam.link_uuid}/results`} className="block w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition-colors">
              Open Live Results Dashboard
            </a>
            <button onClick={() => changeStatus('close')} disabled={saving} className="mt-3 w-full py-3 border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold rounded-lg transition-colors">
              {saving ? 'Closing...' : 'Close Exam to New Students'}
            </button>
            <p className="mt-2 text-xs text-slate-500">Students who already joined can still finish.</p>
          </>
        ) : (
          <button onClick={() => changeStatus('publish')} disabled={saving} className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg transition-colors">
            {saving ? 'Publishing...' : 'Publish Examination'}
          </button>
        )}
        <div className="mt-4 flex justify-center gap-6 text-sm font-semibold text-blue-600">
          {!isOpen && <a href={`#/teacher/${exam.link_uuid}/results`} className="hover:text-blue-800">Results</a>}
          <a href="#/teacher" className="hover:text-blue-800">All exams</a>
        </div>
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
   STUDENT PORTAL — Join & Take Exam
   ═══════════════════════════════════════════════════════════ */
function StudentJoin({ examUuid, onSessionCreated }) {
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const handleJoin = async () => {
    if (!name.trim()) return alert("Please enter your name");
    setLoading(true);
    try {
      const data = await callApi(`/student/join/${examUuid}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ student_name: name })
      });
      onSessionCreated(data);
    } catch(err) {
      alert("Error joining exam: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-20 px-6 flex items-center justify-center">
      <div className="bg-white rounded-xl border border-slate-200 shadow-lg p-8 max-w-md w-full text-center">
        <h2 className="text-2xl font-bold text-slate-800 mb-6">Student Exam Portal</h2>
        <input type="text" placeholder="Enter your full name" value={name} onChange={e => setName(e.target.value)}
          className="w-full border border-slate-300 rounded-lg p-3 mb-4 text-left" />
        <button onClick={handleJoin} disabled={loading} className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition-colors">
          {loading ? 'Entering...' : 'Join Exam Room'}
        </button>
      </div>
    </div>
  );
}

/* Shows the join form, or the exam this student already started in this browser. */
function StudentPage({ examUuid }) {
  const tokenKey = `evalai_student_${examUuid}`;
  const [token, setToken] = useState(() => loadSaved(tokenKey, null));
  const [session, setSession] = useState(null);
  const [loadError, setLoadError] = useState('');

  // After a refresh, the saved token gets the same exam back from the server.
  useEffect(() => {
    if (!token || session) return;
    callApi(`/student/session/${token}`)
      .then(setSession)
      .catch(err => {
        if (err.status === 404) {
          localStorage.removeItem(tokenKey);
          setToken(null);
        } else {
          setLoadError(err.message);
        }
      });
  }, [token, session, tokenKey]);

  const handleJoined = (newSession) => {
    saveInBrowser(tokenKey, newSession.session_token);
    setToken(newSession.session_token);
    setSession(newSession);
  };

  const handleNewStudent = () => {
    localStorage.removeItem(tokenKey);
    setToken(null);
    setSession(null);
  };

  if (session) return <ExamRoom key={session.session_token} session={session} onNewStudent={handleNewStudent} />;
  if (loadError) {
    return (
      <MessageCard title="Could not open your exam">
        <p>{loadError} Your answers are still saved in this browser.</p>
        <button onClick={() => window.location.reload()} className="mt-4 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg">Try again</button>
      </MessageCard>
    );
  }
  if (token) return <MessageCard title="Opening your exam...">Please wait.</MessageCard>;
  return <StudentJoin examUuid={examUuid} onSessionCreated={handleJoined} />;
}

/* ═══════════════════════════════════════════════════════════
   EXAM ROOM — Multi-Question + Handwritten Upload
   ═══════════════════════════════════════════════════════════ */
function ExamRoom({ session, onNewStudent }) {
  // Every part of an answer is saved on its own, so typing does not save the photos again each time.
  const savedKey = (question, field) => `evalai_answer_${session.session_token}_${question.id}_${field}`;
  const [answers, setAnswers] = useState(() =>
    session.questions.map(q => ({
      text: loadSaved(savedKey(q, 'text'), ''),
      imageB64: loadSaved(savedKey(q, 'imageB64'), null),
      mode: loadSaved(savedKey(q, 'mode'), 'type'),
    }))
  );
  const [saveFailed, setSaveFailed] = useState(false);
  const [submitted, setSubmitted] = useState(session.is_completed);
  const [submitting, setSubmitting] = useState(false);
  const [blockedAttempt, setBlockedAttempt] = useState(false);

  const updateAnswer = (idx, field, value) => {
    setAnswers(prev => prev.map((a, i) => i === idx ? { ...a, [field]: value } : a));
    if (!saveInBrowser(savedKey(session.questions[idx], field), value)) setSaveFailed(true);
  };

  const handleImageUpload = async (idx, file) => {
    try {
      updateAnswer(idx, 'imageB64', await shrinkImage(file));
    } catch (err) {
      alert(err.message);
    }
  };

  const handleSubmitted = () => {
    session.questions.forEach(q => ['text', 'imageB64', 'mode'].forEach(field => localStorage.removeItem(savedKey(q, field))));
    setSubmitted(true);
  };

  const handleSubmit = async () => {
    const blank = answers.filter(a => !a.text.trim() && !a.imageB64).length;
    const warning = blank > 0 ? `${blank} of ${answers.length} questions have no answer. ` : '';
    if (!window.confirm(`${warning}Submit now? You cannot change your answers after this.`)) return;

    setSubmitting(true);
    try {
      await callApi('/student/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_token: session.session_token,
          answers: session.questions.map((q, i) => ({
            question_id: q.id,
            student_answer: answers[i].text,
            answer_image_b64: answers[i].imageB64 ? answers[i].imageB64.split(',')[1] : null,
          })),
        }),
      });
      handleSubmitted();
    } catch (err) {
      alert(err.message);
      if (err.status === 409) handleSubmitted(); // already handed in earlier
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center p-8 bg-white rounded-xl border shadow-sm max-w-md">
          <h2 className="text-2xl font-bold text-emerald-600 mb-2">Submitted!</h2>
          <p className="text-slate-500">Your answers have been sent to the AI for grading.</p>
          <button onClick={onNewStudent} className="mt-4 text-sm font-semibold text-blue-600 hover:text-blue-800">Another student? Join here</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-12 px-6">
      <div className="max-w-3xl mx-auto">
        <div className="bg-white rounded-xl shadow-sm border p-6 mb-6">
          <h2 className="text-xl font-bold text-slate-800 border-b pb-4">{session.exam_title}</h2>
          <p className="text-sm text-slate-500 mt-2">{session.student_name} — {session.questions.length} question{session.questions.length !== 1 ? 's' : ''} — Answer all questions below</p>
        </div>

        {saveFailed && (
          <p className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            This browser has no space left to keep a copy of your answers. Do not refresh or close this page before you submit.
          </p>
        )}

        <div className="space-y-6">
          {session.questions.map((q, idx) => (
            <div key={q.id} className="bg-white rounded-xl shadow-sm border p-6">
              <div className="flex items-start justify-between mb-4">
                <div className="flex-1">
                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 mb-2">
                    Question {idx + 1} — {q.total_marks} marks
                  </span>
                  {q.question_text && q.question_text !== "See the attached question paper image" && (
                    <div className="bg-blue-50 text-blue-800 p-4 rounded-lg font-semibold">
                      {q.question_text}
                    </div>
                  )}
                  {q.question_image_b64 && (
                    <img src={`data:image/jpeg;base64,${q.question_image_b64}`} alt="Question" className="mt-3 max-h-64 rounded-lg border border-slate-200" />
                  )}
                </div>
              </div>

              {/* Answer Mode Toggle */}
              <div className="flex items-center gap-2 bg-slate-100 rounded-lg p-1 mb-4">
                <button
                  onClick={() => updateAnswer(idx, 'mode', 'type')}
                  className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all ${
                    answers[idx].mode === 'type' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  ⌨️ Type Answer
                </button>
                <button
                  onClick={() => updateAnswer(idx, 'mode', 'upload')}
                  className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all ${
                    answers[idx].mode === 'upload' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  📸 Upload Handwritten
                </button>
              </div>

              {answers[idx].mode === 'type' ? (
                <textarea
                  value={answers[idx].text}
                  onChange={e => updateAnswer(idx, 'text', e.target.value)}
                  onPaste={e => { e.preventDefault(); setBlockedAttempt(true); setTimeout(() => setBlockedAttempt(false), 2000); }}
                  onCopy={e => e.preventDefault()}
                  onCut={e => e.preventDefault()}
                  onContextMenu={e => e.preventDefault()}
                  placeholder="Type your answer here..."
                  className="w-full border border-slate-300 rounded-lg p-4 h-40 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              ) : (
                <div>
                  {answers[idx].imageB64 ? (
                    <div className="relative">
                      <img src={answers[idx].imageB64} alt="Your handwritten answer" className="w-full max-h-64 object-contain rounded-lg border border-slate-200 bg-white" />
                      <button
                        onClick={() => updateAnswer(idx, 'imageB64', null)}
                        className="absolute top-2 right-2 bg-red-500 text-white rounded-full w-8 h-8 text-sm font-bold hover:bg-red-600 transition-colors shadow-lg"
                      >✕</button>
                      <p className="text-xs text-emerald-600 mt-2 font-semibold">✓ Handwritten answer uploaded — AI will read your handwriting</p>
                    </div>
                  ) : (
                    <ImageDropZone
                      onImageSelected={(file) => handleImageUpload(idx, file)}
                      icon="📸"
                      label="Take a photo or upload your handwritten answer"
                      sublabel="JPG, PNG — drag, paste, or click to browse"
                    />
                  )}
                </div>
              )}

              {blockedAttempt && (
                <p className="text-xs text-red-500 mt-2">Pasting is disabled for this exam.</p>
              )}
            </div>
          ))}
        </div>

        <button
          onClick={handleSubmit}
          disabled={submitting}
          className="w-full mt-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition-colors disabled:opacity-50"
        >
          {submitting ? 'Submitting All Answers...' : `Submit All ${session.questions.length} Answer${session.questions.length !== 1 ? 's' : ''}`}
        </button>
      </div>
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
  const teacher = address.match(/^\/teacher\/([^/]+)(\/results)?$/);
  if (teacher) return { page: teacher[2] ? 'results' : 'share', examUuid: teacher[1] };
  return { page: 'create' };
}

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [myExams, setMyExams] = useState(() => loadSaved('evalai_my_exams', []));

  useEffect(() => {
    const handleAddressChange = () => setRoute(readRoute());
    window.addEventListener('hashchange', handleAddressChange);
    return () => window.removeEventListener('hashchange', handleAddressChange);
  }, []);

  const handleExamCreated = ({ title, link_uuid, teacher_key }) => {
    const exams = [{ title, link_uuid, teacher_key }, ...loadSaved('evalai_my_exams', [])];
    if (!saveInBrowser('evalai_my_exams', exams)) {
      alert('This browser could not save your exam. Keep this page open, or you will lose access to the results.');
    }
    setMyExams(exams);
    window.location.hash = `/teacher/${link_uuid}`;
  };

  if (route.page === 'student') return <StudentPage key={route.examUuid} examUuid={route.examUuid} />;
  if (route.page === 'create') return <TeacherDashboard myExams={myExams} onExamCreated={handleExamCreated} />;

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
  return <ExamPublished key={exam.link_uuid} exam={exam} />;
}
