import { photoFromServer } from '../lib/photo';
import { ZoomPhoto } from './PhotoPicker';

/* A question as it looks on a printed exam paper: number on the left, marks on the right. */
export function QuestionText({ number, question }) {
  return (
    <div className="flex gap-3 text-lg">
      <span className="font-bold tabular-nums">{number}.</span>
      <div className="min-w-0 flex-1 space-y-3">
        {question.question_text && <p className="whitespace-pre-wrap break-words">{question.question_text}</p>}
        {question.question_image_b64 && (
          <ZoomPhoto src={photoFromServer(question.question_image_b64)} alt={`Photo for question ${number}`} className="max-h-72" />
        )}
      </div>
      <span className="shrink-0 whitespace-nowrap text-muted">[{question.total_marks} {question.total_marks === 1 ? 'mark' : 'marks'}]</span>
    </div>
  );
}
