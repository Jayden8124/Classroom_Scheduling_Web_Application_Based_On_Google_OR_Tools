import type { Metadata } from "next";
import { Toaster } from "react-hot-toast";
import AppToaster from "@/components/app-toaster";
import "./globals.css";

export const metadata: Metadata = {
  title: "Course Scheduler",
  description: "Automated course timetabling powered by Google OR-Tools CP-SAT",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
        {/* <Toaster
          position="top-center"
          toastOptions={{
            duration: 4000,
            style: {
              borderRadius: "12px",
              fontFamily: "'Plus Jakarta Sans', sans-serif",
              fontSize: "14px",
              fontWeight: 500,
              padding: "12px 16px",
              boxShadow: "0 4px 24px rgba(0,0,0,0.10)",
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
        /> */}
        <AppToaster />
      </body>
    </html>
  );
}
