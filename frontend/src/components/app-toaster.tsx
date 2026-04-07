"use client";

import { ToastBar, Toaster, resolveValue, toast } from "react-hot-toast";

export default function AppToaster() {
  return (
    <Toaster
      position="top-center"
      containerStyle={{
        top: "40%",
        left: 0,
        right: 0,
        bottom: "auto",
        transform: "translateY(-50%)",
      }}
      toastOptions={{
        duration: 1000,
        removeDelay: 220,
        style: {
          borderRadius: "22px",
          fontFamily: "'Plus Jakarta Sans', sans-serif",
          fontSize: "18px",
          fontWeight: 600,
          padding: "18px 26px",
          boxShadow: "0 18px 50px rgba(15, 23, 42, 0.18)",
          whiteSpace: "normal",
          overflowWrap: "break-word",
          width: "max-content",
          minWidth: "18rem",
          maxWidth: "min(90vw, 60rem)",
          textAlign: "center",
          cursor: "pointer",
          userSelect: "none",
        },
        success: {
          style: {
            background: "#f0fdf4",
            color: "#166534",
            border: "1px solid #bbf7d0",
          },
          iconTheme: { primary: "#22c55e", secondary: "#f0fdf4" },
        },
        error: {
          style: {
            background: "#fef2f2",
            color: "#991b1b",
            border: "1px solid #fecaca",
          },
          iconTheme: { primary: "#ef4444", secondary: "#fef2f2" },
        },
      }}
    >
      {(t) => (
        <ToastBar
          toast={t}
          style={{
            ...t.style,
            whiteSpace: "normal",
            overflowWrap: "break-word",
            width: "max-content",
            minWidth: "18rem",
            maxWidth: "min(90vw, 60rem)",
            transform: t.visible
              ? "translate3d(0, 0, 0) scale(1)"
              : "translate3d(0, -10px, 0) scale(0.96)",
            transition:
              "transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease, box-shadow 180ms ease",
          }}
        >
          {({ icon }) => (
            <button
              type="button"
              onClick={() => toast.dismiss(t.id)}
              className="group flex items-center justify-center gap-3 bg-transparent"
              style={{
                width: "100%",
                whiteSpace: "normal",
                transform: "translateY(0)",
                transition:
                  "transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease",
              }}
            >
              <span className="shrink-0 transition-transform duration-200 ease-out group-hover:-translate-y-0.5 group-active:translate-y-0.5">
                {icon}
              </span>
              <span
                {...t.ariaProps}
                className="transition-transform duration-200 ease-out group-hover:-translate-y-0.5 group-active:translate-y-0.5"
                style={{
                  whiteSpace: "normal",
                  overflowWrap: "break-word",
                  textAlign: "center",
                  lineHeight: 1.4,
                }}
              >
                {resolveValue(t.message, t)}
              </span>
            </button>
          )}
        </ToastBar>
      )}
    </Toaster>
  );
}
