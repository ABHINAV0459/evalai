import sampleAnswer from '../assets/sample-answer.jpg';
import { Page } from '../components/Page';
import { Badge, Button, ButtonLink, Loading, Notice } from '../components/ui';
import { callApi } from '../lib/api';
import { useAction } from '../lib/useAction';

/* The first page a visitor sees: what EvalAI does, and a way to try it. */
export function HomePage({ onDemo }) {
  const { busy, error, run } = useAction();
  const startDemo = () => run('demo', async () => onDemo(await callApi('/demo', { method: 'POST' })));

  return (
    <Page>
      <div className="grid items-center gap-x-12 gap-y-10 lg:grid-cols-[1fr_1.05fr]">
        <div>
          <h1 className="text-4xl sm:text-5xl">AI grades written exams with your own marking scheme</h1>
          <p className="mt-4 text-lg text-muted">Students type their answers or photograph their handwriting. AI explains every mark, and you have the last word.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button onClick={startDemo} disabled={busy !== ''} className="text-lg">Try the demo</Button>
            <ButtonLink look="secondary" href="#/teacher/new">Create an exam</ButtonLink>
          </div>
          <div className="mt-4 min-h-12">
            {busy && <Loading>Setting up your demo exam…</Loading>}
            {error && <Notice tone="error">{error}</Notice>}
            {!busy && !error && <p className="text-muted">Takes 2 minutes, no sign-up. Don’t enter personal details.</p>}
          </div>
        </div>
        <SampleAnswer />
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-x-8 gap-y-1 border-t border-line pt-4 text-sm text-muted">
        <p>EvalAI is a student project. AI can make mistakes, so a teacher should check the marks.</p>
        <ButtonLink look="link" href="https://github.com/ABHINAV0459/evalai">View the code on GitHub</ButtonLink>
      </footer>
    </Page>
  );
}

/* A graded answer, to show at a glance what the teacher gets. */
function SampleAnswer() {
  return (
    <figure className="rounded-lg border border-line bg-white p-5 sm:p-6">
      <div className="flex gap-3">
        <p className="flex-1">A car travels 150 km in 2.5 hours. Find its average speed.</p>
        <p className="shrink-0 text-muted">[4 marks]</p>
      </div>
      <img src={sampleAnswer} alt="Handwritten answer: speed = distance / time, speed = 150 / 2.5. The last number is smudged." className="mt-4 w-full rounded-md border border-line" />
      <p className="mt-4 text-sm text-muted">What AI read</p>
      <p>speed = distance / time = 150 / 2.5 = <mark className="rounded bg-amber-soft px-1 font-semibold text-amber-ink">[unclear]</mark> km/h</p>
      <ul className="mt-4 divide-y divide-line border-t border-line">
        <li className="flex justify-between gap-4 py-3"><span>Uses speed = distance / time</span><strong className="shrink-0 tabular-nums">2 / 2</strong></li>
        <li className="flex justify-between gap-4 pt-3"><span>Gets 60 km/h</span><Badge tone="warning">Needs teacher review</Badge></li>
      </ul>
      <figcaption className="sr-only">Example of a graded answer</figcaption>
    </figure>
  );
}
