"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import "../photos/admin.css";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const url = new URL(window.location.href);
      setToken(url.searchParams.get("token") || "");
      if (url.searchParams.has("token")) window.history.replaceState(window.history.state, "", url.pathname);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    if (password !== confirm) return setMessage("Passwords do not match.");
    setBusy(true);
    try {
      const response = await fetch("/api/admin/recovery", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset", token, newPassword: password }),
      });
      const result = await response.json();
      if (!response.ok) return setMessage(result.error || "Password could not be reset.");
      router.replace("/admin/photos");
    } catch {
      setMessage("Could not confirm the reset. Try signing in, or request a new link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="adminLogin">
      <form onSubmit={submit}>
        <p>JEWELRY DEPT.</p>
        <h1>Set new<br /><em>password.</em></h1>
        <label htmlFor="new-password">New password</label>
        <input id="new-password" type="password" minLength={12} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" required autoFocus />
        <label htmlFor="confirm-password">Confirm password</label>
        <input id="confirm-password" type="password" minLength={12} maxLength={128} value={confirm} onChange={event => setConfirm(event.target.value)} autoComplete="new-password" required />
        {message && <small>{message}</small>}
        <button disabled={busy || !token}>{busy ? "RESETTING…" : "RESET PASSWORD"}</button>
        <a className="textButton" href="/admin/photos">BACK TO SIGN IN</a>
      </form>
    </main>
  );
}
