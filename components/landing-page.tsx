"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { AuthModal, type AuthView } from "@/components/auth-modal";

/* ---------- Scroll-triggered reveal ---------- */
function Reveal({
  children,
  className = "",
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { threshold: 0.18 }
    );
    obs.observe(el);
    // Safety net: never leave content permanently invisible if the observer
    // is delayed or unsupported (e.g. a backgrounded/hidden tab).
    const fallback = setTimeout(() => setVisible(true), 2200);
    return () => {
      obs.disconnect();
      clearTimeout(fallback);
    };
  }, []);
  return (
    <div
      ref={ref}
      className={`hml-reveal${visible ? " is-visible" : ""} ${className}`}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}

/* ---------- Typewriter (vanilla JS, no library) ---------- */
function Typewriter({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [len, setLen] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.4 });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let n = 0;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      if (cancelled) return;
      n += 1;
      setLen(n);
      if (n < text.length) {
        timer = setTimeout(tick, 38);
      } else {
        timer = setTimeout(() => {
          if (cancelled) return;
          n = 0;
          setLen(0);
          timer = setTimeout(tick, 450);
        }, 1700);
      }
    }
    tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [visible, text]);

  return (
    <span ref={ref} className="hml-typewriter">
      {text.slice(0, len)}
      <i className="hml-caret" />
    </span>
  );
}

/* ---------- Score ring (SVG stroke-dashoffset) ---------- */
function ScoreRing({ score }: { score: number }) {
  const ref = useRef<SVGSVGElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { threshold: 0.4 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  const r = 26;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - score / 100);
  return (
    <svg ref={ref} className="hml-ring" viewBox="0 0 64 64" width="56" height="56">
      <circle className="hml-ring-track" cx="32" cy="32" r={r} />
      <circle
        className="hml-ring-fill"
        cx="32"
        cy="32"
        r={r}
        strokeDasharray={c}
        strokeDashoffset={visible ? offset : c}
      />
    </svg>
  );
}

/* ---------- Looping chat demo ---------- */
function ChatLoop({ messages }: { messages: { from: "ai" | "user"; text: string }[] }) {
  return (
    <div className="hml-chat-loop">
      {messages.map((m, i) => (
        <p key={i} className={`hml-bubble hml-bubble-${m.from}`} style={{ ["--i" as string]: i }}>
          {m.text}
        </p>
      ))}
    </div>
  );
}

/* ---------- Looping ranked score list ---------- */
function RankedList({ rows }: { rows: { name: string; role: string; score: number }[] }) {
  return (
    <div className="hml-ranked-list">
      {rows.map((row, i) => (
        <div className="hml-ranked-row" key={row.name} style={{ ["--i" as string]: i }}>
          <span className="hml-ranked-name">{row.name}<small>{row.role}</small></span>
          <span className="hml-ranked-bar"><span className="hml-ranked-fill" style={{ ["--w" as string]: `${row.score}%` }} /></span>
          <b className="hml-ranked-score">{row.score}</b>
        </div>
      ))}
    </div>
  );
}

/* ---------- FAQ accordion item ---------- */
function FaqItem({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`hml-faq-item${open ? " is-open" : ""}`}>
      <button type="button" className="hml-faq-q" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>{q}</span>
        <span className="hml-faq-icon" aria-hidden="true" />
      </button>
      <div className="hml-faq-a-wrap">
        <div className="hml-faq-a-inner">
          <p className="hml-faq-a">{a}</p>
        </div>
      </div>
    </div>
  );
}

/* ---------- Auto-flipping review card ---------- */
function FlipCard() {
  return (
    <div className="hml-flip-card">
      <div className="hml-flip-inner">
        <div className="hml-flip-front">
          <p className="hml-flip-label">AI summary</p>
          <p>Strong systems-design depth, clear communicator. One gap: distributed tracing.</p>
          <span className="hml-flip-hint">Shortlist →</span>
        </div>
        <div className="hml-flip-back">
          <span className="hml-flip-check">✓</span>
          <p>Shortlisted — moved to interview</p>
        </div>
      </div>
    </div>
  );
}

/* ---------- Platform section demos ---------- */
function PlatformRoleBoard() {
  const rows = [
    { name: "Backend Engineer", count: 12 },
    { name: "Product Designer", count: 8 },
    { name: "Sales Lead", count: 5 },
  ];
  return (
    <div className="hml-roleboard">
      {rows.map((r, i) => (
        <div className="hml-roleboard-row" style={{ ["--i" as string]: i }} key={r.name}>
          <span className="hml-live-dot" />
          <span className="hml-roleboard-name">{r.name}</span>
          <span className="hml-roleboard-count">{r.count} active</span>
        </div>
      ))}
    </div>
  );
}

function ActivityTicker() {
  const events = [
    "Priya shortlisted — Backend Engineer",
    "New application — Product Designer",
    "Interview completed — Sales Lead",
    "Maya moved to final round",
  ];
  const loop = [...events, ...events];
  return (
    <div className="hml-ticker">
      <div className="hml-ticker-track">
        {loop.map((e, i) => (
          <div className="hml-ticker-row" key={i}><span className="hml-ticker-dot" />{e}</div>
        ))}
      </div>
    </div>
  );
}

function EvidenceStack() {
  const items: { label: string; tone: "hi" | "gap" }[] = [
    { label: "System design", tone: "hi" },
    { label: "Ownership", tone: "hi" },
    { label: "Distributed tracing", tone: "gap" },
  ];
  return (
    <div className="hml-evidence-stack">
      {items.map((it, i) => (
        <div className={`hml-evidence-chip hml-evidence-${it.tone}`} style={{ ["--i" as string]: i }} key={it.label}>
          <span className="hml-evidence-mark">{it.tone === "hi" ? "✓" : "~"}</span>{it.label}
        </div>
      ))}
    </div>
  );
}

function FunnelBars() {
  const stages = [
    { label: "Applied", count: 248, pct: 100 },
    { label: "Screened", count: 62, pct: 58 },
    { label: "Interviewing", count: 18, pct: 32 },
    { label: "Shortlisted", count: 5, pct: 14 },
  ];
  return (
    <div className="hml-funnel">
      {stages.map((s, i) => (
        <div className="hml-funnel-row" style={{ ["--i" as string]: i }} key={s.label}>
          <span className="hml-funnel-label">{s.label}</span>
          <div className="hml-funnel-track"><div className="hml-funnel-fill" style={{ ["--w" as string]: `${s.pct}%` }} /></div>
          <span className="hml-funnel-count">{s.count}</span>
        </div>
      ))}
    </div>
  );
}

function IntegrationRow() {
  const tools = ["Calendar", "Slack", "Gmail", "Notion", "Zoom"];
  return (
    <div className="hml-integrations">
      {tools.map((t, i) => (
        <span className="hml-integration-chip" style={{ ["--i" as string]: i }} key={t}>{t}</span>
      ))}
    </div>
  );
}

const STRIP_FEATURES = [
  { n: "01", t: "Post a job", c: "Describe the role in one sentence — HireMind drafts the full post, requirements, and a shareable link." },
  { n: "02", t: "AI screens applicants", c: "Every applicant gets a live adaptive interview, so you see real depth, not just a résumé." },
  { n: "03", t: "HireScore", c: "Every applicant is scored 0–100 against the role, with reasoning you can audit." },
  { n: "04", t: "Review in 5 seconds", c: "Skim the AI summary, then shortlist, chat, or archive with a single key." },
];

const COMPARE_ROWS = [
  { without: "Read 500 résumés by hand", with: "AI reads every application for you" },
  { without: "Miss strong candidates buried in the pile", with: "Every candidate is scored and ranked" },
  { without: "Run inconsistent, unscripted interviews", with: "Every interview follows the same evidence-based structure" },
  { without: "Let the pipeline stall for weeks", with: "Review a shortlist in minutes, not weeks" },
  { without: "Copy-paste the same rejection email 200 times", with: "Automated, personalised candidate updates" },
  { without: "Gut-feel decisions with no audit trail", with: "Transparent scoring with reasoning you can review" },
];

const FAQ_ITEMS = [
  { q: "How do candidates apply?", a: "Share your job's link anywhere — candidates apply in minutes and start an adaptive AI interview right away, no account needed." },
  { q: "What is HireScore based on?", a: "HireScore rates every applicant 0–100 against your role's requirements, using their interview answers and resume, with reasoning you can audit for every score." },
  { q: "Can I talk to candidates myself?", a: "Yes. You can jump into any candidate's chat at any point, ask your own questions, and make the final call yourself." },
  { q: "Is there really a free plan?", a: "Yes — post jobs, screen applicants, and run adaptive interviews free forever. No credit card required to start." },
  { q: "Does it work for non-tech roles?", a: "HireMind adapts its interview questions and scoring to any role you post, from engineering to sales to operations." },
  { q: "What happens to my data, if I decide to discontinue?", a: "You can export or permanently delete all your job and candidate data at any time from your workspace settings." },
];



export function LandingPage() {
  const [authOpen, setAuthOpen] = useState(false);
  const [authView, setAuthView] = useState<AuthView>("signup");
  const [scrolled, setScrolled] = useState(false);
  const { data: session } = useSession();

  function openSignup() {
    setAuthView("signup");
    setAuthOpen(true);
  }
  function openLogin() {
    setAuthView("login");
    setAuthOpen(true);
  }

  useEffect(() => {
    function onScroll() {
      setScrolled(window.scrollY > 12);
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <>
      <main className="hml">
        <header className={`hml-nav${scrolled ? " is-scrolled" : ""}`}>
          <div className="hml-nav-inner">
            <Link href="/" className="hml-nav-brand">HireMind<i>AI</i></Link>
            <nav className="hml-nav-links" aria-label="Primary">
              <a href="#platform">Platform</a>
              <a href="#how">How it works</a>
            </nav>
            <div className="hml-nav-actions">
              {session ? (
                <Link href="/workspace" className="hml-btn-primary hml-btn-sm">Go to workspace</Link>
              ) : (
                <>
                  <button type="button" className="hml-link-btn" onClick={openLogin}>Sign in</button>
                  <button type="button" className="hml-btn-primary hml-btn-sm" onClick={openSignup}>Start free</button>
                </>
              )}
            </div>
          </div>
        </header>

        <section className="hml-hero">
          <div className="hml-hero-copy hml-onload-anim">
            <p className="hml-kicker">AI-assisted hiring</p>
            <h1 className="hml-hero-title">The smartest hire starts here.</h1>
            <p className="hml-hero-sub">HireMind screens every applicant, runs adaptive interviews, and surfaces your best candidates automatically.</p>
            <div className="hml-hero-ctas">
              {session ? (
                <Link href="/workspace" className="hml-btn-primary">Go to workspace <span>→</span></Link>
              ) : (
                <button type="button" className="hml-btn-primary" onClick={openSignup}>Start hiring free <span>→</span></button>
              )}
            </div>
          </div>

          <div className="hml-hero-card-wrap hml-onload-anim" style={{ animationDelay: "150ms" }}>
            <div className="hml-hero-card">
              <header className="hml-hero-card-head">
                <span className="hml-avatar">HM</span>
                <div><b>HireMind AI</b><small>Recruiter · Senior Backend Engineer</small></div>
                <span className="hml-live-pill">● Live</span>
              </header>
              <div className="hml-hero-card-body">
                <ChatLoop
                  messages={[
                    { from: "ai", text: "Hi Priya — thanks for applying to Senior Backend Engineer 👋" },
                    { from: "user", text: "Excited about this one — I led the payments migration at my last job." },
                    { from: "ai", text: "Nice. What changed after you shipped it?" },
                    { from: "user", text: "Checkout errors dropped 40%, and on-call pages fell by half." },
                  ]}
                />
              </div>
              <footer className="hml-score-badge">
                <ScoreRing score={92} />
                <div>
                  <b>92 · Strong match</b>
                  <small>Auto-shortlisted</small>
                </div>
              </footer>
            </div>
          </div>
        </section>

        <section className="hml-strip" id="features">
          <Reveal className="hml-strip-head">
            <p className="hml-kicker">From job to shortlist</p>
            <h2 className="hml-h2">Every step, easier &amp; faster than before.</h2>
          </Reveal>
          <div className="hml-strip-track">
            {STRIP_FEATURES.map((f, i) => (
              <Reveal className="hml-strip-card" delay={i * 90} key={f.n}>
                <p className="hml-strip-num">{f.n} / 04</p>
                <h3>{f.t}</h3>
                <p>{f.c}</p>
              </Reveal>
            ))}
          </div>
        </section>

        <section className="hml-section" id="how">
          <Reveal>
            <p className="hml-kicker">How it works</p>
            <h2 className="hml-h2">See it, don&rsquo;t just take our word for it.</h2>
          </Reveal>
          <div className="hml-grid2">
            <Reveal className="hml-grid-card">
              <p className="hml-grid-num">01</p>
              <h3>Post a job in 30 seconds</h3>
              <p>Describe the role in a sentence. HireMind turns it into a polished post — no forms, ever.</p>
              <div className="hml-grid-demo hml-demo-input">
                <span className="hml-demo-label">Describe the role</span>
                <div className="hml-demo-inputbox"><Typewriter text="Senior backend engineer, remote, Go + Postgres" /></div>
                <div className="hml-demo-chips">
                  <span>Backend</span><span>Remote</span><span>5+ yrs</span>
                </div>
              </div>
            </Reveal>
            <Reveal className="hml-grid-card" delay={90}>
              <p className="hml-grid-num">02</p>
              <h3>AI screens every applicant</h3>
              <p>Your AI recruiter chats with each candidate, asks sharp follow-ups, and tells you who is genuinely a fit.</p>
              <div className="hml-grid-demo">
                <ChatLoop
                  messages={[
                    { from: "ai", text: "What changed after you shipped it?" },
                    { from: "user", text: "Error rates dropped and on-call load fell." },
                    { from: "ai", text: "How did you measure that?" },
                  ]}
                />
              </div>
            </Reveal>
            <Reveal className="hml-grid-card" delay={180}>
              <p className="hml-grid-num">03</p>
              <h3>Every candidate, scored</h3>
              <p>HireScore rates each applicant against your role — with reasoning you can see — so the strongest rise to the top.</p>
              <div className="hml-grid-demo">
                <RankedList
                  rows={[
                    { name: "Maya Chen", role: "Backend Engineer", score: 94 },
                    { name: "Daniel Osei", role: "Backend Engineer", score: 88 },
                    { name: "Priya Nair", role: "Backend Engineer", score: 81 },
                  ]}
                />
              </div>
            </Reveal>
            <Reveal className="hml-grid-card" delay={270}>
              <p className="hml-grid-num">04</p>
              <h3>Review an applicant in 5 seconds</h3>
              <p>Skim an AI summary, then shortlist, chat, or archive with a single key. Blast through your whole pipeline.</p>
              <div className="hml-grid-demo">
                <FlipCard />
              </div>
            </Reveal>
          </div>
        </section>

        <section className="hml-bento" id="platform">
          <Reveal className="hml-bento-head">
            <p className="hml-kicker">Platform</p>
            <h2 className="hml-h2">Built to run your whole hiring program.</h2>
          </Reveal>
          <div className="hml-bento-grid">
            <Reveal className="hml-bento-card" delay={0}>
              <h3>Every role, one view</h3>
              <p>Track every open role and its live pipeline from a single dashboard.</p>
              <div className="hml-bento-demo">
                <PlatformRoleBoard />
              </div>
            </Reveal>
            <Reveal className="hml-bento-card" delay={80}>
              <h3>Nothing slips through</h3>
              <p>A live feed of every shortlist, interview, and application across your team.</p>
              <div className="hml-bento-demo">
                <ActivityTicker />
              </div>
            </Reveal>
            <Reveal className="hml-bento-card" delay={160}>
              <h3>Every score, explained</h3>
              <p>Each decision is backed by evidence you can trace back to the conversation.</p>
              <div className="hml-bento-demo">
                <EvidenceStack />
              </div>
            </Reveal>
            <Reveal className="hml-bento-card hml-bento-wide" delay={240}>
              <h3>Your whole funnel, always visible</h3>
              <p>See exactly where every candidate stands, from first application to final decision.</p>
              <div className="hml-bento-demo">
                <FunnelBars />
              </div>
            </Reveal>
            <Reveal className="hml-bento-card hml-bento-wide" delay={320}>
              <h3>Works with the tools you use</h3>
              <p>Scheduling, email, and notes sync with the stack your team already runs on.</p>
              <div className="hml-bento-demo">
                <IntegrationRow />
              </div>
            </Reveal>
          </div>
        </section>

        <section className="hml-compare">
          <Reveal className="hml-compare-head">
            <p className="hml-kicker">The difference</p>
            <h2 className="hml-h2">Hiring, before and after HireMind.</h2>
            <p className="hml-compare-sub">The same pipeline. A fraction of the manual work.</p>
          </Reveal>
          <div className="hml-compare-cols">
            <Reveal className="hml-compare-col hml-compare-without" delay={80}>
              <p className="hml-compare-col-label">Without HireMind</p>
              <div className="hml-compare-items">
                {COMPARE_ROWS.map((row) => (
                  <div className="hml-compare-row" key={row.without}>
                    <span className="hml-x">✕</span>
                    <span className="hml-strike">{row.without}</span>
                  </div>
                ))}
              </div>
            </Reveal>
            <Reveal className="hml-compare-col hml-compare-with" delay={200}>
              <p className="hml-compare-col-label">With HireMind</p>
              <div className="hml-compare-items">
                {COMPARE_ROWS.map((row) => (
                  <div className="hml-compare-row" key={row.with}>
                    <span className="hml-check">✓</span>
                    <span>{row.with}</span>
                  </div>
                ))}
              </div>
            </Reveal>
          </div>
        </section>

        <section className="hml-faq">
          <Reveal className="hml-faq-head">
            <h2 className="hml-faq-title">Questions, answered.</h2>
          </Reveal>
          <div className="hml-faq-list">
            {FAQ_ITEMS.map((item, i) => (
              <Reveal delay={i * 60} key={item.q}>
                <FaqItem q={item.q} a={item.a} />
              </Reveal>
            ))}
          </div>
        </section>

        <section className="hml-closing">
          <Reveal>
            <h2 className="hml-closing-title">Your next great hire is one conversation away.</h2>
            <p>Free forever. No credit card. Set up in 2 minutes.</p>
            <div className="hml-closing-ctas">
              {session ? (
                <Link href="/workspace" className="hml-pill-btn">Go to workspace <span>→</span></Link>
              ) : (
                <button type="button" className="hml-pill-btn" onClick={openSignup}>Start hiring free <span>→</span></button>
              )}
            </div>
            <div className="hml-trust-row">
              <span>✓ No CV reading</span>
              <span>✓ AI screens everyone</span>
              <span>✓ Shortlist in hours</span>
            </div>
          </Reveal>
        </section>

        <footer className="hml-footer">
          <Link href="/" className="hml-nav-brand">HireMind<i>AI</i></Link>
          <p className="hml-footer-copy">© 2026 HireMind AI</p>
          <nav className="hml-footer-links">
            <span>Privacy</span>
            <span>Terms</span>
            <span>Contact</span>
          </nav>
        </footer>
      </main>
      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} defaultView={authView} />
    </>
  );
}
