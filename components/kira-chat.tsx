"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { ChatMessage } from "@/lib/types";

const WORD_MIN_MS = 25;
const WORD_MAX_MS = 40;
const OPENER_DELAY_MS = 400;
const TYPING_MS = 700;
const CLOSING_HOLD_MS = 1200;

/** Reusable Kira mark. Gradient lives in CSS variables so it can be themed later. */
export function KiraAvatar({ size = 32 }: { size?: number }) {
  return <span className="kira-avatar" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">K</span>;
}

/** Word-by-word reveal. Swap the timer for SSE tokens when the backend lands;
 *  the component contract stays the same. */
function StreamingText({ text, onDone }: { text: string; onDone: () => void }) {
  const words = text.split(" ");
  const [shown, setShown] = useState(0);
  const done = useRef(false);

  useEffect(() => {
    if (shown >= words.length) {
      if (!done.current) { done.current = true; onDone(); }
      return;
    }
    const delay = WORD_MIN_MS + Math.random() * (WORD_MAX_MS - WORD_MIN_MS);
    const timer = window.setTimeout(() => setShown((value) => value + 1), delay);
    return () => window.clearTimeout(timer);
  }, [shown, words.length, onDone]);

  return <p className="kira-text">
    {words.slice(0, shown).join(" ")}
    {shown < words.length && <i className="stream-cursor" aria-hidden="true" />}
  </p>;
}

type ChatItem = ChatMessage & { streamed?: boolean };

export function KiraChat({ applicationId, jobTitle, onFinished, onTranscript, onRestart }: {
  applicationId: string;
  jobTitle: string;
  onFinished: () => void;
  onTranscript: (messages: ChatMessage[]) => void;
  /** Called when the backend reports the upload was not a résumé — the flow
   *  should send the candidate back to Stage 1 so they can re-upload. */
  onRestart?: () => void;
}) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState("");
  const [isKiraTyping, setIsKiraTyping] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [closing, setClosing] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  // True when the first Kira message says the upload wasn't a résumé.
  const [cannotInterview, setCannotInterview] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const started = useRef(false);
  // Typing telemetry for the answer currently being composed. Reset after
  // every send; used only to flag likely-pasted/AI-assisted answers for the
  // recruiter, never to block or alter the candidate's experience.
  const telemetryRef = useRef<{ firstKeyAt: number | null; pastedChars: number }>({ firstKeyAt: null, pastedChars: 0 });
  const markFirstKeystroke = useCallback(() => {
    if (telemetryRef.current.firstKeyAt == null) telemetryRef.current.firstKeyAt = Date.now();
  }, []);

  const busy = isKiraTyping || isStreaming;

  // One-shot opener. The `started` ref is the only guard: a cleanup here would be
  // tripped by React's dev remount and the opener would never arrive.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    setIsKiraTyping(true);
    window.setTimeout(async () => {
      const { sessionId: id, firstMessage } = await api.startInterview(applicationId);
      setSessionId(id);
      setIsKiraTyping(false);
      setIsStreaming(true);
      // Backend omits the discriminator; set it here so the renderer picks the Kira branch.
      setMessages([{ ...firstMessage, role: "hiro", streamed: false }]);
      // Honest signal from the backend: the upload wasn't a résumé.
      if (firstMessage.basedOn === "Resume could not be parsed") {
        setCannotInterview(true);
      }
    }, OPENER_DELAY_MS);
  }, [applicationId]);

  // Scroll to bottom on mount (instant) and whenever content changes (smooth).
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "instant" });
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, isKiraTyping, isStreaming]);

  useEffect(() => {
    const node = composerRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 150)}px`;
  }, [draft]);

  useEffect(() => { onTranscript(messages.map(({ streamed, ...rest }) => rest as ChatMessage)); }, [messages, onTranscript]);

  const handleStreamDone = useCallback((id: string) => {
    setMessages((list) => list.map((item) => (item.id === id ? { ...item, streamed: true } : item)));
    setIsStreaming(false);
    if (closing) window.setTimeout(onFinished, CLOSING_HOLD_MS);
  }, [closing, onFinished]);

  async function send() {
    const text = draft.trim();
    if (!text || busy || !sessionId) return;
    const telemetry = {
      typedChars: text.length,
      pastedChars: telemetryRef.current.pastedChars,
      elapsedMs: telemetryRef.current.firstKeyAt != null ? Date.now() - telemetryRef.current.firstKeyAt : null,
    };
    telemetryRef.current = { firstKeyAt: null, pastedChars: 0 };
    setDraft("");
    setMessages((list) => [...list, { id: `c_${Date.now()}`, role: "candidate", text }]);
    setIsKiraTyping(true);

    const { replies, done } = await api.sendCandidateMessage(sessionId, text, telemetry);
    window.setTimeout(() => {
      setIsKiraTyping(false);
      if (done) setClosing(true);
      setIsStreaming(true);
      setMessages((list) => [...list, ...replies.map((reply) => ({ ...reply, role: "hiro" as const, streamed: false }))]);
    }, TYPING_MS);
  }

  async function endNow() {
    if (sessionId) await api.endInterview(sessionId);
    setConfirmEnd(false);
    onFinished();
  }

  return <section className="kira-chat">
    <header className="kira-bar">
      <div className="kira-id">
        <KiraAvatar />
        <span>
          <b>Kira</b>
          <small>AI interviewer for {jobTitle}</small>
        </span>
      </div>
      <button type="button" className="kira-end" onClick={() => setConfirmEnd(true)} aria-label="End interview">
        <span className="kira-end-text">End interview</span>
        <span className="kira-end-icon" aria-hidden="true">✕</span>
      </button>
    </header>

    <div className="kira-scroll" ref={scrollRef}>
      <div className="kira-thread">
        {messages.map((message) => message.role === "hiro"
          ? <article className="turn turn-kira" key={message.id}>
              <KiraAvatar size={28} />
              <div>
                <p className="turn-name">Kira</p>
                {message.questionIndex != null && message.questionIndex >= 1 && message.questionIndex <= 6 && (
                  <p className="kira-q-counter">Question {message.questionIndex} of 6</p>
                )}
                {message.streamed
                  ? <p className="kira-text">{message.text}</p>
                  : <StreamingText text={message.text} onDone={() => handleStreamDone(message.id)} />}
                {message.basedOn && message.streamed && <p className={`kira-based-on${message.basedOn === "Resume could not be parsed" ? " kira-based-on-alert" : ""}`}>Based on: {message.basedOn}</p>}
              </div>
            </article>
          : <article className="turn turn-candidate" key={message.id}>
              <p className="candidate-bubble">{message.text}</p>
            </article>)}

        {isKiraTyping && <article className="turn turn-kira" aria-live="polite">
          <KiraAvatar size={28} />
          <div>
            <p className="turn-name">Kira</p>
            <span className="kira-typing" aria-label="Kira is typing"><i /><i /><i /></span>
          </div>
        </article>}
        <div ref={messagesEndRef} />
      </div>
    </div>

    <div className="kira-composer-wrap">
      {cannotInterview
        ? <div className="kira-restart" role="status">
            <p>Kira could not read this as a résumé. Please upload a different file to start.</p>
            <button type="button" className="button" onClick={() => onRestart?.()}>Upload a different file <span>→</span></button>
          </div>
        : <>
            <div className="kira-composer">
              <textarea
                ref={composerRef}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  markFirstKeystroke();
                  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); }
                  else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void send(); }
                }}
                onPaste={(event) => {
                  markFirstKeystroke();
                  telemetryRef.current.pastedChars += event.clipboardData?.getData("text")?.length ?? 0;
                }}
                placeholder="Message Kira"
                rows={1}
                aria-label="Message Kira"
              />
              <button type="button" className="kira-send" onClick={() => void send()} disabled={!draft.trim() || busy} aria-label="Send message">→</button>
            </div>
            <p className="kira-helper">{busy ? "Waiting for Kira" : "Kira is an AI interviewer. A recruiter will review your conversation."}</p>
          </>}
    </div>

    {confirmEnd && <div className="hm-dialog-backdrop" role="presentation" onClick={() => setConfirmEnd(false)}>
      <div className="hm-dialog" role="dialog" aria-modal="true" aria-labelledby="end-title" onClick={(event) => event.stopPropagation()}>
        <h2 id="end-title">End this interview early?</h2>
        <p>Your answers so far will still be sent to the recruiter.</p>
        <div className="dialog-actions">
          <button type="button" className="ghost-button" onClick={() => setConfirmEnd(false)} autoFocus>Keep going</button>
          <button type="button" className="button" onClick={() => void endNow()}>End interview</button>
        </div>
      </div>
    </div>}
  </section>;
}
