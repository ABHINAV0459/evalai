import { Page } from '../components/Page';
import { ButtonLink, Sheet } from '../components/ui';

/* The list of exams this teacher made in this browser. */
export function TeacherPage({ exams }) {
  return (
    <Page title="Your exams" intro="Exams are linked to this browser. Open them on the same device you made them on.">
      {exams.length === 0 ? (
        <Sheet className="py-12 text-center">
          <h2 className="text-xl">No exams yet</h2>
          <p className="mt-1 text-muted">Write your questions, check the marking scheme and share one link with your students.</p>
          <ButtonLink href="#/teacher/new" className="mt-5">Create your first exam</ButtonLink>
        </Sheet>
      ) : (
        <>
          <ButtonLink href="#/teacher/new">Create an exam</ButtonLink>
          <ul className="divide-y divide-line rounded-lg border border-line bg-white">
            {exams.map((exam) => (
              <li key={exam.link_uuid} className="flex flex-wrap items-center justify-between gap-x-6 px-5 py-2 sm:px-7">
                <ButtonLink look="link" href={`#/teacher/${exam.link_uuid}`} className="min-w-0 wrap-anywhere text-left text-lg">{exam.title}</ButtonLink>
                <ButtonLink look="link" href={`#/teacher/${exam.link_uuid}/results`}>Results</ButtonLink>
              </li>
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}
