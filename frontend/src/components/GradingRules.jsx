import { isAboutSpelling } from '../lib/scheme';
import { Field, Switch } from './ui';

const MAX_NOTES = 1000; // characters. The server has the same limit.

/* Turns the built-in spelling rule on or off for a whole exam. The rule itself is in backend/spelling.py. */
export function SpellingSwitch(props) {
  return (
    <Switch
      label="Spelling counts"
      hint="5 to 9 different spelling mistakes in one answer cost 10% of the question’s marks and 10 or more cost 20%, rounded down to whole marks, so questions under 5 marks lose nothing."
      {...props}
    />
  );
}

/* Extra rules from the teacher for a whole exam, in their own words. */
export function NotesBox({ notes, onChange, spellingCounts, disabled = false }) {
  return (
    <div>
      <Field
        label="Notes for the AI (optional)"
        hint="Your own extra rules for grading, one per line. Students never see them."
        placeholder="For example: Question 2: accept 9.8 or 10 for g"
        as="textarea"
        rows={3}
        maxLength={MAX_NOTES}
        value={notes}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      />
      {spellingCounts && isAboutSpelling(notes) && (
        <p role="status" className="mt-1 text-sm text-amber-ink">Your notes talk about spelling. So your own words count, and the built-in spelling rule is off for the whole exam.</p>
      )}
    </div>
  );
}
