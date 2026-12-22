import { useState, useEffect, lazy, Suspense, useRef } from "react";
import { SpeedInsights } from "@vercel/speed-insights/react"
import { supabase } from "./supabase";
import LoginScreen from "./LoginScreen";
import PendingScreen from "./PendingScreen";
import Reports from "./Reports";
import Schedule from "./Schedule";
import { getWorkers, getShifts, getShift, getWorkerReport, previewShift, createShift, updateShift } from "./api";

const CreateDoc = lazy(() => import("./CreateDoc"));
const ManageWorkers = lazy(() => import("./ManageWorkers"));

const getYesterday = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function App() {
  // ── Auth state ─────────────────────────────────────────────
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setAuthLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, session) => {
      setSession(session);
      if (!session) setProfile(null);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    supabase
      .from("profiles")
      .select("role, worker_id")
      .eq("id", session.user.id)
      .single()
      .then(({ data }) => setProfile(data));
  }, [session]);

  // ── App state ──────────────────────────────────────────────
  const [page, setPage] = useState("home");
  const [theme, setTheme] = useState(() => localStorage.getItem("tip-app-theme") || "light");
  const [reportMonth, setReportMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });

  const [shiftDate, setShiftDate] = useState(getYesterday);
  const [shiftType, setShiftType] = useState("Morning");

  const [showModal, setShowModal] = useState(false);

  const [selectedWorker, setSelectedWorker] = useState("");
  const [hoursInput, setHoursInput] = useState("");

  const [workersList, setWorkersList] = useState([]);
  const [tipAmount, setTipAmount] = useState("");
  // Snapshot of the calculator form as last loaded or saved, to detect unsaved edits.
  const [calcBaseline, setCalcBaseline] = useState(JSON.stringify({ workers: [], tip: "" }));
  // Home-page shifts a worker marked (double tap) as "money collected". Stored on this device, per worker.
  const [collectedByWorker, setCollectedByWorker] = useState(() => {
    try { return JSON.parse(localStorage.getItem("tip-app-collected") || "{}"); } catch { return {}; }
  });
  const lastShiftTap = useRef({ key: null, time: 0 });
  // Set by editable screens (schedule, staff management) while they hold unsaved edits.
  const [unsaved, setUnsaved] = useState(false);
  const calcDirty = (page === "calculator" || page === "reportPreview") && JSON.stringify({ workers: workersList, tip: tipAmount }) !== calcBaseline;
  const hasUnsaved = unsaved || calcDirty;
  const confirmLeave = () => !hasUnsaved || window.confirm("יש שינויים שלא נשמרו. לצאת בלי לשמור?");
  const goTo = (next) => { if (!confirmLeave()) return; setUnsaved(false); setPage(next); };
  const signOut = () => { if (!confirmLeave()) return; setUnsaved(false); supabase.auth.signOut(); };
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);

  const [editIndex, setEditIndex] = useState(null);
  const [shiftReport, setShiftReport] = useState(null);
  const [shiftBody, setShiftBody] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const [workers, setWorkers] = useState([]);
  const [workersLoading, setWorkersLoading] = useState(true);
  const [workersError, setWorkersError] = useState(null);

  const [shifts, setShifts] = useState([]);
  const [workerHistory, setWorkerHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const [editingShiftId, setEditingShiftId] = useState(null);

  const isManager = profile?.role === "manager";

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // Phone status bar (time, battery) follows theme-color / color-scheme.
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#151a15" : "#f7f7f5");
    document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme === "dark" ? "dark" : "light");
    localStorage.setItem("tip-app-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (!profile) return;
    getWorkers()
      .then(async (rows) => {
        const { data: roles, error } = await supabase.from("workers").select("id,job_role,is_intern");
        if (error) throw error;
        const roleById = new Map((roles || []).map((row) => [row.id, row]));
        setWorkers(rows.map((worker) => ({ ...worker, ...roleById.get(worker.id) })));
      })
      .catch((err) => setWorkersError(err.message))
      .finally(() => setWorkersLoading(false));
    getShifts()
      .then(setShifts)
      .catch(() => {});
  }, [profile]);

  useEffect(() => {
    if (!profile?.worker_id) return;
    getWorkerReport(profile.worker_id)
      .then((report) => setWorkerHistory(report.rows || []))
      .catch((err) => setHistoryError(err.message))
      .finally(() => setHistoryLoading(false));
  }, [profile?.worker_id]);

  useEffect(() => {
    if (!shiftDate || shifts.length === 0) return;
    const match = shifts.find(
      (s) => s.shift_date === shiftDate && s.period === shiftType.toLowerCase()
    );
    const timer = setTimeout(() => {
      if (match) {
        getShift(match.id)
        .then((detail) => {
          setEditingShiftId(match.id);
          const loadedWorkers = detail.workers.map((w) => ({
            worker_id: w.worker_id,
            name: w.full_name,
            total_hours: w.hours_worked,
            strict_pay: w.strict_pay ?? null,   // rate in force on this shift's date
          }));
          setTipAmount(String(detail.total_tip_amount));
          setWorkersList(loadedWorkers);
          setCalcBaseline(JSON.stringify({ workers: loadedWorkers, tip: String(detail.total_tip_amount) }));
        })
        .catch(() => {});
      } else {
      setEditingShiftId(null);
      setWorkersList([]);
      setTipAmount("");
      setCalcBaseline(JSON.stringify({ workers: [], tip: "" }));
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [shiftDate, shiftType, shifts]);

  const saveWorker = () => {
    if (!selectedWorker) {
      alert("נא למלא את כל השדות");
      return;
    }

    const total_hours = parseFloat(hoursInput);
    if (!total_hours || total_hours <= 0) {
      alert("שעות עבודה חייבות להיות גדולות מ-0");
      return;
    }
    const workerObj = workers.find((w) => w.id === selectedWorker);
    const worker = {
      worker_id: selectedWorker,
      name: workerObj?.full_name ?? selectedWorker,
      total_hours,
      strict_pay: workerObj?.strict_pay ?? null,
    };

    if (editIndex !== null) {
      const updated = [...workersList];
      updated[editIndex] = worker;
      setWorkersList(updated);
      setEditIndex(null);
    } else {
      setWorkersList((prev) => [...prev, worker]);
    }

    setSelectedWorker("");
    setHoursInput("");
    setShowModal(false);
  };

  const handlePreview = async () => {
    if (!tipAmount || workersList.length === 0) {
      alert("יש להוסיף עובדים וסכום טיפ תחילה");
      return;
    }
    if (!shiftDate) {
      alert("נא לבחור תאריך");
      return;
    }
    const body = {
      shift_date: shiftDate,
      period: shiftType.toLowerCase(),
      total_tip_amount: Number(tipAmount),
      workers: workersList.map((w) => ({
        worker_id: w.worker_id,
        hours_worked: w.total_hours,
        strict_pay: w.strict_pay ?? null,
        full_name: w.name,
      })),
    };
    setPreviewing(true);
    try {
      const report = await previewShift(body);
      setShiftBody(body);
      setShiftReport(report);
      setSaved(false);
      setPage("reportPreview");
    } catch (err) {
      alert(err.message);
    } finally {
      setPreviewing(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      if (editingShiftId) {
        await updateShift(editingShiftId, shiftBody);
        setShifts((prev) => prev.map((s) =>
          s.id === editingShiftId
            ? { ...s, shift_date: shiftBody.shift_date, period: shiftBody.period, total_tip_amount: shiftBody.total_tip_amount }
            : s
        ));
        setEditingShiftId(null);
      } else {
        const result = await createShift(shiftBody);
        setShifts((prev) => [
          { id: result.id, shift_date: shiftBody.shift_date, period: shiftBody.period, total_tip_amount: shiftBody.total_tip_amount },
          ...prev,
        ]);
      }
      setShiftDate(getYesterday());
      setShiftType("Morning");
      setWorkersList([]);
      setTipAmount("");
      setCalcBaseline(JSON.stringify({ workers: [], tip: "" }));
      setShiftBody(null);
      setSaved(true);
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  // ── Auth gates ─────────────────────────────────────────────
  if (authLoading) return null;
  if (!session) return <LoginScreen />;
  if (!profile || profile.role === "pending") return <PendingScreen session={session} />;

  // ── Pages ──────────────────────────────────────────────────
  if (page === "reportPreview") {
    return (
      <>
        <Reports
          shiftReport={shiftReport}
          onSave={handleSave}
          saving={saving}
          saved={saved}
          onBack={() => goTo("home")}
        />
        <SpeedInsights />
      </>
    );
  }

  if (page === "createDoc") {
    return (
      <>
        <Suspense fallback={null}>
          <CreateDoc
            onBack={() => goTo("home")}
            workers={workers}
            workersLoading={workersLoading}
            profile={profile}
          />
        </Suspense>
        <SpeedInsights />
      </>
    );
  }

  if (page === "manageWorkers") {
    return (
      <>
        <Suspense fallback={null}>
          <ManageWorkers
            onBack={() => goTo("home")}
            workers={workers}
            setWorkers={setWorkers}
            profile={profile}
            onDirtyChange={setUnsaved}
          />
        </Suspense>
        <SpeedInsights />
      </>
    );
  }

  if (page === "schedule") {
    return <><div className="app-shell"><header className="app-topbar"><strong>המחתרת התאילנדית</strong><button className="signout" onClick={signOut}>התנתק</button></header><Schedule workers={workers} isManager={isManager} workerId={profile.worker_id} onDirtyChange={setUnsaved} /><nav className="bottom-nav" aria-label="ניווט ראשי"><button onClick={() => goTo("calculator")}><span>₪</span>חישוב טיפים</button><button onClick={() => goTo("home")}><span>⌂</span>בית</button><button onClick={() => goTo("reports")}><span>▤</span>דוחות</button><button className="active" aria-current="page"><span>▦</span>סידור</button></nav></div><SpeedInsights /></>;
  }

  const displayName = session.user.user_metadata?.full_name
    || session.user.user_metadata?.name
    || session.user.email?.split("@")[0]
    || "עובד/ת";
  const today = new Date();
  const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const monthShifts = workerHistory.filter((shift) => shift.shift_date?.slice(0, 7) === monthKey);
  const monthTips = monthShifts.reduce((sum, shift) => sum + (Number(shift.total_paid) || 0), 0);
  const nav = (
    <nav className="bottom-nav" aria-label="ניווט ראשי">
      <button className={page === "calculator" ? "active" : ""} onClick={() => goTo("calculator")} aria-current={page === "calculator" ? "page" : undefined}><span>₪</span>חישוב טיפים</button>
      <button className={page === "home" ? "active" : ""} onClick={() => goTo("home")} aria-current={page === "home" ? "page" : undefined}><span>⌂</span>בית</button>
      <button className={page === "reports" ? "active" : ""} onClick={() => goTo("reports")} aria-current={page === "reports" ? "page" : undefined}><span>▤</span>דוחות</button>
      <button className={page === "schedule" ? "active" : ""} onClick={() => goTo("schedule")} aria-current={page === "schedule" ? "page" : undefined}><span>▦</span>סידור</button>
    </nav>
  );
  const themeToggle = <button className="theme-toggle" onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")} aria-label={theme === "dark" ? "מעבר למצב בהיר" : "מעבר למצב כהה"} title={theme === "dark" ? "מצב בהיר" : "מצב כהה"}>{theme === "dark" ? "☀️" : "🌙"}</button>;

  if (page === "home" || page === "reports") {
    const reportMonthKey = `${reportMonth.getFullYear()}-${String(reportMonth.getMonth() + 1).padStart(2, "0")}`;
    const collectedList = collectedByWorker[profile.worker_id] || [];
    const handleShiftTap = (collectKey, now) => {
      const last = lastShiftTap.current;
      if (last.key === collectKey && now - last.time < 400) {
        lastShiftTap.current = { key: null, time: 0 };
        setCollectedByWorker((prev) => {
          const list = prev[profile.worker_id] || [];
          const next = { ...prev, [profile.worker_id]: list.includes(collectKey) ? list.filter((k) => k !== collectKey) : [...list, collectKey] };
          try { localStorage.setItem("tip-app-collected", JSON.stringify(next)); } catch { /* storage unavailable */ }
          return next;
        });
      } else lastShiftTap.current = { key: collectKey, time: now };
    };
    const shownShifts = page === "home"
      ? monthShifts.slice().sort((a, b) => b.shift_date.localeCompare(a.shift_date))
      : workerHistory.filter((shift) => shift.shift_date?.slice(0, 7) === reportMonthKey)
        .slice().sort((a, b) => a.shift_date.localeCompare(b.shift_date));
    const reportHours = shownShifts.reduce((sum, shift) => sum + (Number(shift.hours) || 0), 0);
    const reportPaid = shownShifts.reduce((sum, shift) => sum + (Number(shift.total_paid) || 0), 0);
    const paidHours = shownShifts.filter((shift) => shift.kind !== "internship").reduce((sum, shift) => sum + (Number(shift.hours) || 0), 0);
    const reportAverageRate = paidHours ? reportPaid / paidHours : 0;
    return <div className="app-shell">
      <header className="app-topbar"><strong>המחתרת התאילנדית</strong><div className="topbar-actions">{themeToggle}<button className="signout" onClick={signOut}>התנתק</button></div></header>
      <main className="app-content">
        {page === "home" ? <>
          <section className="welcome-block"><p className="eyebrow">שלום,</p><h1>{displayName}</h1><p>המשמרות והטיפים שלך החודש</p></section>
          <div className="home-stats"><article><span>משמרות החודש</span><strong>{monthShifts.length}</strong></article><article><span>סך הטיפים</span><strong>₪{Math.round(monthTips).toLocaleString("he-IL")}</strong></article></div>
          <section className="shift-section"><div className="section-heading"><h2>משמרות החודש</h2><button onClick={() => goTo("reports")}>כל הדוחות</button></div><p className="collect-hint">הקישו פעמיים על משמרת כדי לסמן שלקחתם את הכסף</p>
            {historyLoading ? <p className="empty-note">טוען נתונים…</p> : historyError ? <p className="empty-note">{historyError}</p> : !profile.worker_id ? <p className="empty-note">לא נמצא עובד מקושר לחשבון הזה.</p> : shownShifts.length ? <div className="shift-list">{shownShifts.map((shift, index) => { const shiftMeta = shifts.find((item) => item.shift_date === shift.shift_date); const date = new Date(`${shift.shift_date}T12:00:00`); const period = shift.period || shiftMeta?.period; const collectKey = shift.shift_id ?? shift.id ?? `${shift.shift_date}:${shift.kind || "shift"}:${shownShifts.slice(0, index).filter((other) => other.shift_date === shift.shift_date && other.kind === shift.kind).length}`; const collected = collectedList.includes(collectKey); return <article className={`shift-card collectable ${collected ? "collected" : ""}`} key={`${shift.shift_date}-${index}`} onClick={(e) => handleShiftTap(collectKey, e.timeStamp)} aria-pressed={collected} title="הקישו פעמיים כדי לסמן שהכסף נלקח"><div><strong>{date.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" })}</strong><span>{period === "evening" ? "משמרת ערב" : period === "morning" ? "משמרת בוקר" : "משמרת"} · {Number(shift.hours || 0).toFixed(2)} שעות · ₪{Math.round(Number(shift.rate || 0)).toLocaleString("he-IL")} לשעה</span></div><b>{collected && <i className="collected-mark" aria-label="נלקח">✓</i>}{shift.kind === "internship" ? "התלמדות" : `₪${Math.round(Number(shift.total_paid || 0)).toLocaleString("he-IL")}`}</b></article>; })}</div> : <p className="empty-note">אין עדיין משמרות החודש.</p>}
          </section>
        </> : <>
          <section className="welcome-block"><p className="eyebrow">היסטוריה</p><div className="reports-heading"><div><h1>דוחות משמרות</h1><p>המשמרות שנשמרו במערכת</p></div><button className="report-action" onClick={() => goTo("createDoc")}>דוח להדר</button></div></section>
          <section className="reports-panel">
            <div className="report-month-picker"><button aria-label="חודש קודם" onClick={() => setReportMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button><strong>{reportMonth.toLocaleDateString("he-IL", { month: "long", year: "numeric" })}</strong><button aria-label="חודש הבא" onClick={() => setReportMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button></div>
            <div className="reports-dashboard">
              <article><span>ממוצע שעתי</span><strong><span className="report-number-currency">₪</span>{Math.round(reportAverageRate).toLocaleString("he-IL")}</strong></article>
              <article><span>שעות עבודה</span><strong>{Math.ceil(reportHours).toLocaleString("he-IL")}</strong></article>
              <article><span>סה״כ שולם</span><strong><span className="report-number-currency">₪</span>{Math.round(reportPaid).toLocaleString("he-IL")}</strong></article>
            </div>
            {historyLoading ? <p className="empty-note">טוען נתונים…</p> : historyError ? <p className="empty-note">{historyError}</p> : !profile.worker_id ? <p className="empty-note">לא נמצא עובד מקושר לחשבון הזה.</p> : shownShifts.length ? <div className="shift-list">{shownShifts.map((shift, index) => <article className="shift-card" key={`${shift.shift_date}-${index}`}><div><strong>{new Date(`${shift.shift_date}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "long", year: "numeric" })}</strong><span>{Number(shift.hours || 0).toFixed(2)} שעות · ₪{Math.round(Number(shift.rate || 0)).toLocaleString("he-IL")} לשעה</span></div><b>{shift.kind === "internship" ? "התלמדות" : `₪${Math.round(Number(shift.total_paid || 0)).toLocaleString("he-IL")}`}</b></article>)}</div> : <p className="empty-note">אין דוחות בטווח התאריכים הזה.</p>}
          </section>
        </>}
      </main>{nav}<SpeedInsights />
    </div>;
  }

  return (
    <div className="app-shell calculator-shell">
      <header className="app-topbar"><strong>המחתרת התאילנדית</strong><div className="topbar-actions">{themeToggle}<button className="signout" onClick={signOut}>התנתק</button></div></header>
      <div className="calculation-card" style={styles.card}>

        {/* HEADER */}
        <div className="calculation-header" style={styles.header}>
          <div><p className="eyebrow">משמרת חדשה</p><h1 style={styles.title}>חישוב טיפים</h1></div>

          {isManager && <button className="manage-chip" style={styles.pencilChip} onClick={() => goTo("manageWorkers")} aria-label="ניהול עובדים">ניהול צוות</button>}
        </div>

        {/* SHIFT */}
        <div className="calc-section" style={styles.section}>
          <h2 className="calc-section-title">פרטי המשמרת</h2><p className="calc-instruction">בחרו יום ושעת משמרת.</p>
          <label style={styles.label}>תאריך:</label>

          <div className="shift-type-options">
            {[{ value: "Morning", label: "בוקר" }, { value: "Evening", label: "ערב" }].map(({ value, label }) => (
              <div
                key={value}
                onClick={() => setShiftType(value)}
                className={`shift-type-option ${shiftType === value ? "selected" : ""}`}
              >
                {label}
              </div>
            ))}
          </div>

          <div className="calc-date-control">
            <input className="calc-input"
              type="date"
              value={shiftDate}
              onChange={(e) => setShiftDate(e.target.value)}
            />
          </div>
        </div>

        {/* WORKERS */}
        <div className="calc-section team-section" style={styles.section}>
          <h2 className="calc-section-title">צוות המשמרת</h2><p className="calc-instruction">הוסיפו כל עובד והזינו את שעות העבודה שלו.</p>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
            <label style={{ ...styles.label, marginBottom: 0 }}>צוות:</label>
            {isManager && (
              <button className="manage-chip" style={styles.pencilChip} onClick={() => goTo("manageWorkers")} aria-label="ניהול צוות">✎</button>
            )}
          </div>

          <select className="calc-input"
            value=""
            onChange={(e) => {
              setSelectedWorker(e.target.value);
              setEditIndex(null);
              setHoursInput("");
              setShowModal(true);
            }}
            disabled={workersLoading}
          >
            <option value="">
              {workersLoading ? "טוען…" : workersError ? "שגיאה בטעינת עובדים" : "בחר עובד"}
            </option>

            {workers
              .filter((worker) =>
                !workersList.some((w) => w.worker_id === worker.id)
              )
              .map((w) => (
                <option key={w.id} value={w.id}>
                  {w.full_name}
                </option>
              ))}
          </select>

          <div className="worker-chips" style={styles.tagsContainer}>
            {workersList.map((w, i) => (
              <div
                key={i}
                className="worker-chip"
                onClick={() => {
                  setSelectedWorker(w.worker_id);
                  setHoursInput(String(w.total_hours || ""));
                  setEditIndex(i);
                  setShowModal(true);
                }}
              >
                {w.name}{w.strict_pay != null ? ` (₪${w.strict_pay}/ש)` : ""}
              </div>
            ))}
          </div>
        </div>

        {/* TIPS */}
        <div className="calc-section" style={styles.section}>
          <h2 className="calc-section-title">סכום הטיפים</h2><p className="calc-instruction">הזינו את סך הטיפים לחלוקה במשמרת.</p>
          <label style={styles.label}>סה"כ טיפים:</label>

          <input className="calc-input tip-input"
            type="number"
            value={tipAmount}
            onChange={(e) => setTipAmount(e.target.value)}
          />
        </div>

        <button className="calculate-button" style={styles.button} onClick={handlePreview} disabled={previewing}>
          {previewing ? "מחשב…" : "חשב טיפים"}
        </button>
      </div>

      {/* MODAL */}
      {showModal && (
        <div className="calc-modal-overlay" style={styles.modalOverlay}>
          <div className="calc-modal" style={styles.modal}>

            <h2>
              {workers.find((w) => w.id === selectedWorker)?.full_name ?? selectedWorker}
            </h2>

            <label style={styles.label}>שעות עבודה</label>
            <input className="calc-input modal-hours-input"
              type="text"
              inputMode="decimal"
              value={hoursInput}
              onChange={(e) => setHoursInput(e.target.value)}
              placeholder="0"
            />

            <button className="calculate-button" style={styles.button} onClick={saveWorker}>
              שמור
            </button>

            {editIndex !== null && (
              <button
                style={styles.deleteButton}
                onClick={() => {
                  setWorkersList(workersList.filter((_, i) => i !== editIndex));
                  setShowModal(false);
                  setEditIndex(null);
                  setSelectedWorker("");
                  setHoursInput("");
                }}
              >
                מחק עובד
              </button>
            )}

            <button
              style={styles.cancelButton}
              onClick={() => {
                setShowModal(false);
                setEditIndex(null);
                setSelectedWorker("");
                setHoursInput("");
              }}
            >
              ביטול
            </button>
          </div>
        </div>
      )}
      {nav}
      <SpeedInsights />
    </div>
  );
}

/* STYLES */
const styles = {
  page: {
    minHeight: "100vh",
    backgroundColor: "#6b6d70",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    padding: "20px",
    fontFamily: "Arial",
  },

  card: {
    width: "calc(100% - 48px)",
    maxWidth: "620px",
    backgroundColor: "#fff",
    padding: "clamp(20px, 5vw, 32px)",
    borderRadius: "22px",
    border: "1px solid #e8eae4",
    boxShadow: "0 12px 36px rgba(30,40,32,0.07)",
  },

  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "20px",
  },

  title: {
    fontSize: "1.8rem",
    fontWeight: "700",
  },

  headerActions: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
  },

  reportsButton: {
    padding: "10px 14px",
    minHeight: "44px",
    borderRadius: "8px",
    border: "none",
    backgroundColor: "#111827",
    color: "white",
    cursor: "pointer",
  },

  signOutButton: {
    padding: "10px 12px",
    minHeight: "44px",
    borderRadius: "8px",
    border: "1px solid #e5e7eb",
    backgroundColor: "white",
    color: "#374151",
    cursor: "pointer",
    fontSize: "13px",
  },

  pencilChip: {
    padding: "2px 8px",
    borderRadius: "999px",
    border: "1px solid #e5e7eb",
    backgroundColor: "white",
    cursor: "pointer",
    fontSize: "14px",
    lineHeight: "1.4",
  },

  section: { marginBottom: "22px" },

  label: {
    fontWeight: "bold",
    display: "block",
    marginBottom: "8px",
  },

  input: {
    width: "100%",
    padding: "13px 14px",
    borderRadius: "12px",
    border: "1px solid #dfe3da",
    backgroundColor: "#fbfcf9",
    color: "#17221e",
    font: "inherit",
  },

  button: {
    width: "100%",
    marginTop: "20px",
    padding: "14px",
    border: "none",
    borderRadius: "10px",
    backgroundColor: "#111827",
    color: "white",
    cursor: "pointer",
  },

  chipContainer: {
    padding: "10px 0",
    display: "flex",
    gap: "8px",
  },

  chip: {
    padding: "8px 14px",
    borderRadius: "999px",
    cursor: "pointer",
    fontSize: "14px",
    fontWeight: "600",
  },

  tagsContainer: {
    display: "flex",
    flexWrap: "wrap",
    gap: "10px",
    marginTop: "15px",
  },

  tag: {
    backgroundColor: "#e5e7eb",
    padding: "10px 14px",
    borderRadius: "999px",
  },

  modalOverlay: {
    position: "fixed",
    inset: 0,
    backgroundColor: "rgba(0,0,0,0.4)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
  },

  modal: {
    backgroundColor: "white",
    padding: "16px",
    borderRadius: "12px",
    width: "92%",
    maxWidth: "400px",
  },

  cancelButton: {
    width: "100%",
    marginTop: "10px",
    padding: "14px",
    borderRadius: "10px",
    backgroundColor: "#e5e7eb",
    border: "none",
    cursor: "pointer",
  },

  deleteButton: {
    width: "100%",
    marginTop: "10px",
    padding: "14px",
    borderRadius: "10px",
    backgroundColor: "#ef4444",
    color: "white",
    border: "none",
    cursor: "pointer",
  },
};

export default App;
