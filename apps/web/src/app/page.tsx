import { Brand } from '@/components/Logo';
import { Icon } from '@/components/Icon';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Badge, ButtonLink, SpotCard } from '@/components/ui';

const PILLS = [
  'Private to your account',
  'Every answer cited',
  'New version replaces old',
  'Delete means gone'
];

const FEATURES = [
  {
    icon: 'quote',
    title: 'Every answer shows its source',
    body: 'Click a citation and the exact passage lights up, with document, version and page. Quotes are checked against the file before you see them.'
  },
  {
    icon: 'lock',
    title: 'Private by design',
    body: 'Your files, answers and summaries belong to your account only. Delete a document and everything taken from it goes too.'
  },
  {
    icon: 'layers',
    title: 'Built for long, messy files',
    body: 'Tables stay tables. Upload a newer version and the old one stops answering. Odd instructions hidden in a file get flagged.'
  }
] as const;

export default function LandingPage() {
  return (
    <div className="landing">
      <header className="nav">
        <Brand />
        <nav className="flex items-center gap-2.5" aria-label="Account">
          <ThemeToggle />
          <ButtonLink href="/login" variant="ghost">
            Log in
          </ButtonLink>
          <ButtonLink href="/signup" variant="primary">
            Start free
          </ButtonLink>
        </nav>
      </header>

      <main>
        <section className="hero">
          <Badge tone="v" icon="spark">
            Answers you can check
          </Badge>
          <h1>
            Ask your documents.
            <br />
            <em>See the proof.</em>
          </h1>
          <p className="lead">
            Upload contracts, reports and manuals. Lumen answers from them only, shows the exact passage
            behind every answer, and says &quot;I couldn&apos;t find it&quot; instead of guessing.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <ButtonLink href="/signup" variant="primary" size="lg">
              Create your private workspace <Icon name="send" />
            </ButtonLink>
            <ButtonLink href="#how-it-works" size="lg">
              See how it works
            </ButtonLink>
          </div>
          <ul className="pillrow" aria-label="What you get">
            {PILLS.map((p) => (
              <li key={p} className="inline-flex items-center gap-1.5">
                <Icon name="check" />
                {p}
              </li>
            ))}
          </ul>

          {/* Static illustration of a grounded answer: this is sample copy, not real data. */}
          <div className="mock" aria-label="Example of a grounded answer">
            <div className="inner">
              <div className="msg-user" style={{ justifySelf: 'end' }}>
                What&apos;s the notice period for termination?
              </div>
              <div className="answer">
                <div className="head">
                  <span className="dot" />
                  GROUNDED ANSWER
                </div>
                <p>
                  Either party can end the agreement with <b>60 days&apos; written notice</b>.
                  <span className="cite on">1</span> During the 3-month probation, it&apos;s <b>14 days</b>.
                  <span className="cite">2</span>
                </p>
                <div className="foot">
                  <Badge tone="good" icon="shield">
                    Quotes verified
                  </Badge>
                  <span>Employment_Agreement.pdf · p. 7, p. 4</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="features" id="how-it-works" aria-label="How Lumen works">
          {FEATURES.map((f) => (
            <SpotCard key={f.title} className="feature">
              <div className="fi">
                <Icon name={f.icon} />
              </div>
              <h3>{f.title}</h3>
              <p>{f.body}</p>
            </SpotCard>
          ))}
        </section>
      </main>
    </div>
  );
}
