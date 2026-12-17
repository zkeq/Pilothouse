import { ReactNode, useEffect, useState } from "react";
import { X, AlertTriangle, CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { cx, statusLabel } from "../lib/format";

export function Lamp({ status, lg }: { status?: string; lg?: boolean }) {
  return <span className={cx("lamp", status, lg && "lg")} aria-hidden />;
}

export function StatusIcon({ status, size = 14 }: { status?: string; size?: number }) {
  if (status === "ok" || status === "success") return <CheckCircle2 size={size} color="var(--ok)" aria-label="正常" />;
  if (status === "warn") return <AlertTriangle size={size} color="var(--warn)" aria-label="注意" />;
  if (status === "down" || status === "failed") return <XCircle size={size} color="var(--down)" aria-label="异常" />;
  return <CircleDashed size={size} color="var(--unknown)" aria-label="未知" />;
}

export function StatusPill({ status, children }: { status?: string; children?: ReactNode }) {
  const s = status === "success" ? "ok" : status === "failed" || status === "firing" ? "down" : status;
  return (
    <span className={cx("pill", s)}>
      <Lamp status={s} />
      {children ?? statusLabel[status ?? "unknown"] ?? status}
    </span>
  );
}

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={wide ? { width: "min(760px, 100%)" } : undefined} role="dialog" aria-modal>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="btn ghost icon sm" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div style={{ display: "flex", justifyContent: "center", color: "var(--accent)" }}>{icon}</div>}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Skel({ h = 16, w = "100%", r }: { h?: number; w?: number | string; r?: number }) {
  return <div className="skel" style={{ height: h, width: w, borderRadius: r }} />;
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label?: string }) {
  return <button type="button" className={cx("toggle", on && "on")} onClick={() => onChange(!on)} aria-pressed={on} aria-label={label} />;
}

// --- toasts -----------------------------------------------------------------------

type ToastMsg = { id: number; text: string; kind: "info" | "error" };
let push: ((t: ToastMsg) => void) | null = null;
let seq = 0;

export function toast(text: string, kind: "info" | "error" = "info") {
  push?.({ id: ++seq, text, kind });
}

export function Toaster() {
  const [list, setList] = useState<ToastMsg[]>([]);
  useEffect(() => {
    push = (t) => {
      setList((l) => [...l, t]);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.kind === "error" ? 5200 : 2800);
    };
    return () => {
      push = null;
    };
  }, []);
  return (
    <div className="toasts" role="status">
      {list.map((t) => (
        <div key={t.id} className={cx("toast", t.kind)}>
          {t.kind === "error" ? <XCircle size={15} color="var(--down)" /> : <CheckCircle2 size={15} color="var(--ok)" />}
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode; count?: number }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((it) => (
        <button key={it.id} role="tab" aria-selected={value === it.id} className={cx("tab", value === it.id && "active")} onClick={() => onChange(it.id)}>
          {it.label}
          {it.count !== undefined && it.count > 0 && <span className="count">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children, error }: { label: string; hint?: ReactNode; children: ReactNode; error?: string }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="Pilothouse">
      <rect width="64" height="64" rx="14" fill="#1f1d16" stroke="#3b372b" />
      <circle cx="32" cy="32" r="16" fill="none" stroke="#d98b3a" strokeWidth="3.5" />
      <g stroke="#d98b3a" strokeWidth="3.5" strokeLinecap="round">
        <path d="M32 8v8M32 48v8M8 32h8M48 32h8M15 15l5.7 5.7M43.3 43.3L49 49M15 49l5.7-5.7M43.3 20.7L49 15" />
      </g>
      <circle cx="32" cy="32" r="4.5" fill="#ece5d3" />
    </svg>
  );
}
