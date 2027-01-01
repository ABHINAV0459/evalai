import { isBlankScheme, newPoint } from './scheme';
import { loadSaved, removeSaved, saveInBrowser } from './storage';

/* The half-written exam is kept in this browser, so a refresh or the Back button does not lose it.
   Photos are big, so they are saved apart from the text and only when they change. That keeps typing fast. */
const TEXT = 'evalai_draft_exam';
const PHOTO = 'evalai_draft_photo_'; // and then the key of the question
const savedPhotos = new Map(); // key of the question -> the photo that is saved for it
let onlyHere = null; // an exam that did not fit into the browser's storage, so this page has the only copy

// Before such an exam is lost by a refresh or by closing the page, the browser asks first.
window.addEventListener('beforeunload', (event) => { if (onlyHere) event.preventDefault(); });

export const isDraftKey = (key) => key === TEXT || Boolean(key?.startsWith(PHOTO));

export const newQuestion = (others = []) => ({
  key: Math.max(0, ...others.map((question) => question.key)) + 1, text: '', photo: null, marks: '', scheme: [newPoint()],
});
const NO_RULES = { spellingCounts: false, notes: '' };
export const blankExam = () => ({ title: '', minutes: '30', questions: [newQuestion()], ...NO_RULES });

const isBlank = ({ title, minutes, spellingCounts, notes, questions: [question, ...more] }) =>
  !title && minutes === '30' && !spellingCounts && !notes && more.length === 0 && !question.text && !question.photo && question.marks === '' && isBlankScheme(question.scheme);

export const isDraftSaved = () => onlyHere === null;

/* The half-written exam from last time, or null if there is none. */
export function loadDraft() {
  if (onlyHere) return onlyHere;
  try {
    const draft = loadSaved(TEXT, null);
    return draft && {
      ...NO_RULES, // an exam from an older version of this page does not have them
      ...draft,
      questions: draft.questions.map((question) => {
        const photo = loadSaved(PHOTO + question.key, null);
        if (photo) savedPhotos.set(question.key, photo);
        return { ...question, photo, scheme: question.scheme.map(({ text, marks }) => newPoint(text, marks)) };
      }),
    };
  } catch {
    removeDraft(); // something else is saved there. Without this, the page could never be opened again
    return null;
  }
}

export function saveDraft(exam) {
  if (isBlank(exam)) {
    removeDraft();
    return;
  }
  for (const key of [...savedPhotos.keys()]) {
    if (!exam.questions.some((question) => question.key === key && question.photo)) removePhoto(key);
  }
  const photosFit = exam.questions.map(({ key, photo }) => {
    if (!photo || savedPhotos.get(key) === photo) return true;
    const fits = saveInBrowser(PHOTO + key, photo);
    if (fits) savedPhotos.set(key, photo);
    return fits;
  });
  const text = { ...exam, questions: exam.questions.map((question) => ({ ...question, photo: undefined })) };
  onlyHere = saveInBrowser(TEXT, text) && photosFit.every(Boolean) ? null : exam;
}

export function removeDraft() {
  onlyHere = null;
  [...savedPhotos.keys()].forEach(removePhoto);
  removeSaved(TEXT);
}

function removePhoto(key) {
  removeSaved(PHOTO + key);
  savedPhotos.delete(key);
}
