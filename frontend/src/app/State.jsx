import "react";
import {
  isReadFailure,
  READ_FAILURE_TEXT,
  READ_FAILURE_STALE_TEXT,
} from "./http";
function StateView({
  kind,
  title,
  titleAs: CTitleAs = "p",
  reason,
  onRetry,
  action,
  size,
  className,
}) {
  const o =
    action ??
    (onRetry
      ? {
          label: "重试",
          onClick: () => onRetry(),
        }
      : null);
  return (
    <div
      className={`ds-state${className ? ` ${className}` : ""}`}
      role={kind === "error" ? "alert" : "status"}
      data-state={kind}
      data-size={size}
    >
      <CTitleAs className="ds-state-title">{title}</CTitleAs>
      {reason ? <p className="ds-state-reason">{reason}</p> : null}
      {o ? (
        <button
          type="button"
          className={
            size === "mini"
              ? "ds-state-note-retry"
              : "ds-dialog-button ds-state-action"
          }
          data-size={size === "mini" ? undefined : "sm"}
          onClick={o.onClick}
        >
          {o.label}
        </button>
      ) : null}
    </div>
  );
}
export { StateView };
function StateNote({ note, subject, onRetry, failedText }) {
  if (note) {
    return (
      <span
        className="ds-state-note"
        role={note === "failed" ? "alert" : "status"}
        data-note={note}
      >
        {note === "failed"
          ? (failedText ?? `${subject}更新失败，显示上次结果`)
          : note === "loading"
            ? "正在加载"
            : "正在更新"}
        {note === "failed" && onRetry ? (
          <button
            type="button"
            className="ds-state-note-retry"
            onClick={onRetry}
          >
            重试
          </button>
        ) : null}
      </span>
    );
  }
  return null;
}
export { StateNote };
function StateLines({ count = 3, className }) {
  return (
    <div
      className={`ds-state-lines${className ? ` ${className}` : ""}`}
      aria-hidden="true"
    >
      {Array.from(
        {
          length: count,
        },
        (s, l) => (
          <i key={l} />
        ),
      )}
    </div>
  );
}
export { StateLines };
function ErrorState({
  error,
  fallbackTitle,
  reason,
  onRetry,
  action,
  size,
  className,
}) {
  const i = isReadFailure(error);
  return (
    <StateView
      kind="error"
      title={i ? READ_FAILURE_TEXT : fallbackTitle}
      reason={i ? undefined : reason}
      onRetry={onRetry}
      action={action}
      size={size}
      className={className}
    />
  );
}
export { ErrorState };
function staleText(t, a) {
  if (isReadFailure(t)) {
    return READ_FAILURE_STALE_TEXT;
  }
  return a;
}
export { staleText };
