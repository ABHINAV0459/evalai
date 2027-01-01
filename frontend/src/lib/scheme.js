/* A marking scheme is a list of points. Each point says what earns marks, and how many. */
let lastKey = 0;
/* If a teacher writes their own rule about spelling, the built-in one is off. The server looks for the same letters. */
export const isAboutSpelling = (text) => text.toLowerCase().includes('spell');

export const newPoint = (text = '', marks = '') => ({ key: ++lastKey, text, marks: String(marks) });

const isBlankPoint = (point) => !point.text.trim() && point.marks === '';
export const isBlankScheme = (points) => points.every(isBlankPoint);
export const schemeMarks = (points) => points.reduce((sum, point) => sum + (Number(point.marks) || 0), 0);

/* Returns what is wrong with a scheme, or '' when it is fine. A completely empty scheme is fine: AI can draft it. */
export function schemeProblem(points, totalMarks) {
  const filled = points.filter((point) => !isBlankPoint(point));
  if (filled.length === 0) return '';
  if (filled.some((point) => !point.text.trim() || !(Number(point.marks) >= 1) || !Number.isInteger(Number(point.marks)))) {
    return 'Every point needs a description and whole marks.';
  }
  const marks = schemeMarks(filled);
  if (marks !== Number(totalMarks)) return `The points add up to ${marks}, but the question is worth ${totalMarks || 0}.`;
  return '';
}

export const schemeForServer = (points) =>
  points.filter((point) => !isBlankPoint(point)).map((point) => ({ criteria_description: point.text.trim(), marks_allocated: Number(point.marks) }));
export const schemeFromServer = (items) => items.map((item) => newPoint(item.criteria_description, item.marks_allocated));
