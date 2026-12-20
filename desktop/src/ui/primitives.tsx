import { Button } from "@spacedrive/primitives";
import { AlertTriangle, HelpCircle, Info } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { translator, type Language } from "../locale";

export type ConfirmOptions = {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ language, children }: { language: Language; children: ReactNode }) {
  const t = translator(language);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);
  const [request, setRequest] = useState<ConfirmOptions | null>(null);

  const settle = useCallback((accepted: boolean) => {
    const resolver = resolverRef.current;
    resolverRef.current = null;
    if (dialogRef.current?.open) dialogRef.current.close();
    setRequest(null);
    resolver?.(accepted);
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setRequest(options);
    });
  }, []);

  useEffect(() => {
    if (!request || !dialogRef.current) return;
    if (!dialogRef.current.open) {
      dialogRef.current.showModal();
      requestAnimationFrame(() => cancelBtnRef.current?.focus({ preventScroll: true }));
    }
  }, [request]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <dialog
        ref={dialogRef}
        className="velour-confirm-dialog"
        aria-labelledby="velour-confirm-title"
        aria-describedby="velour-confirm-desc"
        onCancel={(event) => {
          event.preventDefault();
          settle(false);
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) settle(false);
        }}
      >
        {request && (
          <>
            <div className="velour-confirm-body">
              <div className="velour-confirm-icon" data-danger={Boolean(request.danger)}>
                {request.danger ? <AlertTriangle size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}
              </div>
              <div className="velour-confirm-copy">
                <h2 id="velour-confirm-title">{request.title}</h2>
                <p id="velour-confirm-desc">{request.description}</p>
              </div>
            </div>
            <footer className="velour-confirm-actions">
              <Button ref={cancelBtnRef} type="button" onClick={() => settle(false)}>
                {request.cancelLabel ?? t("取消")}
              </Button>
              <Button
                type="button"
                className={request.danger ? "velour-btn-danger" : "primary"}
                onClick={() => settle(true)}
              >
                {request.confirmLabel ?? t("确认")}
              </Button>
            </footer>
          </>
        )}
      </dialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used inside ConfirmProvider");
  return ctx;
}

type ToastTone = "default" | "info" | "error";
type ToastItem = { id: number; text: string; tone?: ToastTone };
type ToastFn = (text: string, tone?: ToastTone) => void;

const ToastContext = createContext<ToastFn>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const toast = useCallback<ToastFn>((text, tone = "default") => {
    const id = nextId.current++;
    setItems((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((item) => item.id !== id));
    }, tone === "default" ? 2800 : 4200);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      {items.length > 0 && (
        <div className="v-toast-viewport" aria-live="polite" role="status">
          {items.map((item) => (
            <div key={item.id} className="v-toast" data-tone={item.tone}>
              <span className="v-toast-dot" aria-hidden="true" />
              <span>{item.text}</span>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastFn {
  return useContext(ToastContext);
}

export function SettingSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="v-setting-section">
      {title && <h3 className="v-setting-section-title">{title}</h3>}
      <div className="v-setting-card">{children}</div>
    </section>
  );
}

export function SettingRow({ label, description, help, disabled, indent, stacked, children }: {
  label: ReactNode;
  description?: ReactNode;
  help?: ReactNode;
  disabled?: boolean;
  indent?: boolean;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="v-setting-row"
      data-disabled={disabled ? "true" : undefined}
      data-indent={indent ? "true" : undefined}
      data-stacked={stacked ? "true" : undefined}
    >
      <div className="min-w-0 v-setting-row-copy">
        <div className="v-setting-row-label">
          <span>{label}</span>
          {help}
        </div>
        {description && <div className="v-setting-row-desc">{description}</div>}
      </div>
      <div className="v-setting-row-control">{children}</div>
    </div>
  );
}

export function HelpTip({ text, label = "查看说明" }: { text: string; label?: string }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || focused || pinned;
  return (
    <span
      className="v-helptip-wrap"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        className="v-helptip-btn"
        aria-label={label}
        aria-expanded={open}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setPinned(false);
        }}
        onClick={() => setPinned((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            setHovered(false);
            setFocused(false);
            setPinned(false);
          }
        }}
      >
        <HelpCircle size={14} aria-hidden="true" />
      </button>
      {open && (
        <span role="tooltip" className="v-helptip-bubble">
          {text}
        </span>
      )}
    </span>
  );
}

export function ToggleSwitch({ checked, onChange, disabled, label }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="v-switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

export function SegmentedControl<T extends string>({ value, options, onChange, disabled, label }: {
  value: T;
  options: Array<{ value: T; label: string; icon?: ReactNode }>;
  onChange: (value: T) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div className="v-seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          disabled={disabled}
          aria-pressed={value === option.value}
          onClick={() => {
            if (value !== option.value) onChange(option.value);
          }}
        >
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}
