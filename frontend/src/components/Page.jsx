const EDGES = 'mx-auto max-w-5xl px-4 sm:px-6';

/* The bar at the top of a page. Students do not see the teacher's links. */
export function SiteHeader({ forStudent = false }) {
  return (
    <header className="border-b border-line bg-white">
      <div className={`flex items-center justify-between gap-4 py-3 ${EDGES}`}>
        {forStudent ? <Logo /> : <a href="#/" aria-label="EvalAI, home"><Logo /></a>}
        {!forStudent && <a href="#/teacher" className="font-semibold text-brand underline-offset-4 hover:underline">Your exams</a>}
      </div>
    </header>
  );
}

function Logo() {
  return (
    <span className="flex items-center gap-2 text-xl font-bold">
      <img src="/favicon.svg" alt="" className="size-7" />
      EvalAI
    </span>
  );
}

/* The frame around every page: a bar at the top, a title, then the content. */
export function Page({ title, intro, header = <SiteHeader />, children }) {
  return (
    <div className="min-h-dvh">
      <title>{title ? `${title} | EvalAI` : 'EvalAI'}</title>
      {header}
      <main className={`py-8 sm:py-12 ${EDGES}`}>
        {title && <h1 className="break-words text-3xl sm:text-4xl">{title}</h1>}
        {intro && <p className="mt-2 max-w-2xl text-lg text-muted">{intro}</p>}
        <div className={title ? 'mt-7 space-y-6' : 'space-y-6'}>{children}</div>
      </main>
    </div>
  );
}
