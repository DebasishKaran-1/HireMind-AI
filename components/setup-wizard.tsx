"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { saveProfile } from "@/lib/profile";
import { BrandBack } from "@/components/brand-back";

const setupSteps = [
  { label: "Company", eyebrow: "Basic details", title: "Let’s set up your hiring space", intro: "Start with your company. We’ll shape a clear hiring page as you go." },
  { label: "Hiring page", eyebrow: "Your hiring page", title: "Shape your public page", intro: "Add just enough context for a clear, candidate-facing introduction." },
  { label: "Visual system", eyebrow: "Visual preferences", title: "Choose a calm starting look", intro: "This only changes your local preview in this prototype." },
  { label: "Team context", eyebrow: "About you", title: "Who will candidates meet?", intro: "Help candidates understand who is guiding the hiring process." },
];

const palettes = ["#202936", "#4d78b6", "#2f9b68", "#8057c4", "#ce6841"];

export function SetupWizard() {
  const [step, setStep] = useState(0);
  const [company, setCompany] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [accent, setAccent] = useState(palettes[0]);
  const [template, setTemplate] = useState("Quiet");
  const [error, setError] = useState("");

  const slug = useMemo(() => company.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "your-team", [company]);
  const initials = company.split(" ").map((value) => value[0]).join("").slice(0, 2).toUpperCase() || "HM";
  const current = setupSteps[step];

  function goToStep(nextStep: number) { setError(""); setStep(nextStep); }
  function next() {
    if (step === 0 && !company.trim()) { setError("Add your company name to continue."); return; }
    if (step === 3 && (!name.trim() || !role)) { setError("Add your name and role to finish setup."); return; }
    if (step === 3) saveProfile({ name: name.trim(), role, company: company.trim(), slug, accent });
    setError(""); setStep(step === 3 ? 4 : step + 1);
  }

  if (step === 4) return <SetupSuccess name={name} slug={slug} />;

  return <main className="setup-page">
    <header className="setup-top">
      <BrandBack fallbackHref="/" />
      <p>Recruiter setup <span>· Local prototype</span></p>
    </header>
    <section className="setup-shell" aria-label="Recruiter setup">
      <div className="setup-form-panel">
        <nav className="setup-steps" aria-label="Setup steps">
          <p className="setup-steps-title">Your setup</p>
          <ol>{setupSteps.map((item, index) => <li key={item.label}><button type="button" onClick={() => goToStep(index)} aria-current={step === index ? "step" : undefined} className={step === index ? "is-active" : undefined}><small>{String(index + 1).padStart(2, "0")}</small><span>{item.label}</span></button></li>)}</ol>
        </nav>
        <section className="setup-form" aria-labelledby="setup-title">
        <div className="setup-form-head">
          <p className="setup-kicker">{current.eyebrow}</p>
          <h1 id="setup-title">{current.title}</h1>
          <p className="setup-intro">{current.intro}</p>
        </div>
        <div className="setup-fields">
          {step === 0 && <>
            <label className="field"><span>Company name</span><input autoFocus value={company} onChange={(event) => setCompany(event.target.value)} placeholder="e.g. Northstar Studio" /></label>
            <div className="field"><span className="field-label">Public page address</span><div className="setup-field prefix">hiremind.ai/<span>{slug}</span></div><small className="field-help">Generated from your company name. No page is published yet.</small></div>
          </>}
          {step === 1 && <>
            <label className="field"><span>Category</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">Select a category</option><option>Software &amp; technology</option><option>Design &amp; creative</option><option>Professional services</option><option>Other</option></select></label>
            <label className="field"><span>Tagline</span><input value={tagline} onChange={(event) => setTagline(event.target.value)} placeholder="What kind of team are you building?" /></label>
            <label className="field"><span>Company description <em>optional</em></span><textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="A short note about your company and the work candidates can expect." rows={4} /></label>
          </>}
          {step === 2 && <>
            <div className="field"><span className="field-label">Accent color</span><div className="color-row" role="radiogroup" aria-label="Accent color">{palettes.map((color) => <button aria-label={`Use ${color}`} aria-checked={accent === color} role="radio" type="button" key={color} onClick={() => setAccent(color)} className={accent === color ? "selected" : ""} style={{ backgroundColor: color }}>{accent === color ? "✓" : ""}</button>)}</div></div>
            <div className="field"><span className="field-label">Page layout</span><div className="template-row" role="radiogroup" aria-label="Page layout">{["Quiet", "Split", "Banner"].map((item) => <button type="button" aria-checked={template === item} role="radio" onClick={() => setTemplate(item)} className={template === item ? "template selected" : "template"} key={item}><i /><b>{item}</b></button>)}</div></div>
          </>}
          {step === 3 && <>
            <label className="field"><span>Your name</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" /></label>
            <label className="field"><span>Your role</span><select value={role} onChange={(event) => setRole(event.target.value)}><option value="">Select your role</option><option>Founder</option><option>Hiring manager</option><option>Recruiter</option><option>Team lead</option></select></label>
          </>}
        </div>
        {error && <p className="setup-error" role="alert">{error}</p>}
        </section>
      </div>
      <aside className="setup-preview" aria-label="Live hiring page preview">
        <p><i /> Live preview</p><div className={`preview-browser preview-${template.toLowerCase()}`}><header><span aria-hidden="true">● ● ●</span><code>hiremind.ai/{slug}</code></header><main><b style={{ backgroundColor: accent }}>{initials}</b><h2>{company || "Your company"}</h2><span className="category-chip" data-empty={category ? undefined : ""} aria-hidden={category ? undefined : true}>{category || "Category"}</span><p>{tagline || description || "A concise introduction to your team will live here."}</p><button type="button" style={{ backgroundColor: accent }}>View open roles</button></main><footer><i>●</i> Set up by {name || "your team"}</footer></div>
      </aside>
      <footer className="setup-actions">{step > 0 && <button className="setup-back" onClick={() => goToStep(step - 1)}>← Back</button>}<button className="setup-primary" onClick={next}>{step === 3 ? "Finish setup" : "Continue"} <span>→</span></button></footer>
    </section>
  </main>;
}

function SetupSuccess({ name, slug }: { name: string; slug: string }) {
  return <main className="setup-page setup-complete-page"><header className="setup-top"><BrandBack fallbackHref="/" /><p>Recruiter setup <span>· Complete</span></p></header><section className="setup-success"><div className="success-tick">✓</div><p className="setup-kicker">Your space is ready</p><h1>Welcome to HireMind{name ? `, ${name.split(" ")[0]}` : ""}.</h1><p>Your hiring page is prepared for its first role. Everything here is a local prototype until backend setup is connected.</p><span className="setup-url">● hiremind.ai/{slug}</span><div className="success-steps"><article><small>01</small><b>Define a role</b><p>Start with the work and evidence that matter.</p></article><article><small>02</small><b>Review context</b><p>Keep résumé detail and interview evidence together.</p></article><article><small>03</small><b>Make a decision</b><p>Use the visible evidence trail in review.</p></article></div><Link href="/workspace/jobs/new" className="setup-primary">Create your first job <span>→</span></Link><Link href="/workspace" className="setup-secondary">Explore workspace</Link></section></main>;
}
