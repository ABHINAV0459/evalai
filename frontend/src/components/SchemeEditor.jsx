import { isAboutSpelling, newPoint, schemeMarks } from '../lib/scheme';
import { Button, inputClass } from './ui';

const NO_ARROWS = '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none'; // in a small box, the arrows cover the text
// Room for two lines on a very small screen, and in browsers that cannot make a text box grow with its text
const TWO_LINES = 'max-[360px]:min-h-18 not-supports-[field-sizing:content]:min-h-18';

/* The marking scheme box: a list of points, each with its marks. spellingCounts: the built-in spelling rule is on for this exam. */
export function SchemeEditor({ points, totalMarks, onChange, spellingCounts, locked = false }) {
  const change = (key, part) => onChange(points.map((point) => (point.key === key ? { ...point, ...part } : point)));
  const marks = schemeMarks(points);

  return (
    <div>
      <ol className="space-y-2">
        {points.map((point, index) => (
          <li key={point.key} className="grid grid-cols-[1fr_4.5rem_auto] items-start gap-2">
            <textarea
              rows={1}
              value={point.text}
              disabled={locked}
              onChange={(e) => change(point.key, { text: e.target.value })}
              aria-label={`Point ${index + 1}: what earns marks`}
              placeholder="What earns marks"
              className={`${inputClass} min-h-0 resize-none ${TWO_LINES}`}
            />
            <input
              type="number"
              min="1"
              inputMode="numeric"
              value={point.marks}
              disabled={locked}
              onChange={(e) => change(point.key, { marks: e.target.value })}
              aria-label={`Point ${index + 1}: marks`}
              placeholder="Marks"
              className={`${inputClass} ${NO_ARROWS}`}
            />
            {!locked && (
              <button
                type="button"
                onClick={() => onChange(points.length > 1 ? points.filter((other) => other.key !== point.key) : [newPoint()])}
                aria-label={`Remove point ${index + 1}`}
                className="size-11 rounded-md text-xl text-muted hover:bg-paper hover:text-ink"
              >
                ×
              </button>
            )}
          </li>
        ))}
      </ol>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4">
        {locked ? <span /> : <Button look="link" onClick={() => onChange([...points, newPoint()])}>Add a point</Button>}
        <span className="text-sm text-muted tabular-nums">{marks} of {totalMarks || 0} marks used</span>
      </div>
      {spellingCounts && points.some((point) => isAboutSpelling(point.text)) && (
        <p role="status" className="mt-1 text-sm text-amber-ink">This marking scheme talks about spelling. So your own words count here, and the built-in spelling rule is off for this question.</p>
      )}
    </div>
  );
}
