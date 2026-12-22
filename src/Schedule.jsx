import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";

// Local calendar date as YYYY-MM-DD (toISOString would use UTC and roll back a day after midnight in Israel).
const localISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי"];
const today = () => {
  const d = new Date();
  d.setDate(d.getDate() - d.getDay());
  return localISO(d);
};
const nextWeek = () => dateAdd(today(), 7);
const shiftKey = (date, period) => `${date}:${period}`;
const dateAdd = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return localISO(d); };
const PRESETS = {
  morning: [["bartender", "11:00"], ["waiter", "11:00"], ["waiter", "11:30"], ["waiter", "12:00"], ["waiter", "12:15"]],
  evening: [["bartender", "17:00"], ["bartender", "19:00"], ["waiter", "17:00"], ["waiter", "17:00"], ["waiter", "17:30"], ["waiter", "18:00"]],
};
const newShift = (date, period) => ({ date, period, slots: PRESETS[period].map(([role, time]) => ({ role, time, workerId: "" })) });

const todayDate = () => localISO(new Date());
const ROLE_LABELS = { bartender: "ברמן/ית", waiter: "מלצר/ית", runner: "ראנר", intern: "מתלמד/ת" };
const dayLabel = (date) => new Date(`${date}T12:00:00`).toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "numeric" });
const fitsLimits = (item, time) => (!item.from || time >= item.from) && (!item.until || time < item.until);
const roleMatches = (worker, role) => role === "bartender" || role === "waiter" ? (worker.job_role || "waiter") === role : role === "intern" ? worker.is_intern === true : worker.job_role !== "manager";
// Builds a draft for the week using only workers who submitted "available" for that shift (and whose from/until limits cover the slot time).
function buildDraft(current, availability, workers, start) {
  const next = {};
  const load = {};
  for (let i = 0; i < DAYS.length; i++) for (const period of ["morning", "evening"]) {
    const date = dateAdd(start, i);
    const existing = current[shiftKey(date, period)];
    const baseSlots = existing?.slots.length ? existing.slots.map((slot) => ({ role: slot.role, time: slot.time, workerId: "", closing: slot.closing === true })) : newShift(date, period).slots;
    const waiters = baseSlots.filter((slot) => slot.role === "waiter");
    const presetTimes = PRESETS[period].filter(([role]) => role === "waiter").map(([, time]) => time);
    while (waiters.length < 4) waiters.push({ role: "waiter", time: presetTimes[waiters.length] || presetTimes.at(-1), workerId: "" });
    const slots = [...baseSlots.filter((slot) => slot.role !== "waiter"), ...waiters];
    for (const slot of slots) {
      const eligible = workers.filter((w) => {
        const item = availability[`${w.id}:${shiftKey(date, period)}`];
        return item?.status === "available" && fitsLimits(item, slot.time) && roleMatches(w, slot.role) && !slots.some((s) => s.workerId === w.id);
      }).sort((a, b) => (load[a.id] || 0) - (load[b.id] || 0) || Math.random() - 0.5);
      if (eligible[0]) { slot.workerId = eligible[0].id; load[eligible[0].id] = (load[eligible[0].id] || 0) + 1; }
    }
    next[shiftKey(date, period)] = { date, period, slots };
  }
  return next;
}

export default function Schedule({ workers = [], isManager, workerId, onDirtyChange }) {
  const [weekStart, setWeekStart] = useState(today);
  const [availability, setAvailability] = useState({});
  const [schedule, setSchedule] = useState({});
  const [published, setPublished] = useState(false);
  const [active, setActive] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(null);
  const [newSlotRole, setNewSlotRole] = useState("waiter");
  const [newSlotTime, setNewSlotTime] = useState("11:00");
  const [newSlotWorker, setNewSlotWorker] = useState("");
  const [editingAvailability, setEditingAvailability] = useState(null);
  const [availabilityStatus, setAvailabilityStatus] = useState("available");
  const [availabilityFrom, setAvailabilityFrom] = useState("");
  const [availabilityUntil, setAvailabilityUntil] = useState("");
  const [availabilitySubmitted, setAvailabilitySubmitted] = useState(false);
  const [editingAvailabilityPage, setEditingAvailabilityPage] = useState(false);
  const [returnWeekStart, setReturnWeekStart] = useState(null);
  const [draftReady, setDraftReady] = useState(false);
  const generateOnLoad = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [handoffPicker, setHandoffPicker] = useState(null);
  const [handoffListOpen, setHandoffListOpen] = useState(false);
  const [publishedSlots, setPublishedSlots] = useState([]);
  const [handoffs, setHandoffs] = useState([]);
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [handoffError, setHandoffError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [handoffDetail, setHandoffDetail] = useState(null);
  const [selectedShift, setSelectedShift] = useState(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const confirmDiscard = () => !dirty || window.confirm("יש שינויים בסידור שלא נשמרו. להמשיך בלי לשמור?");
  const workersRef = useRef(workers);
  useEffect(() => { workersRef.current = workers; }, [workers]);
  const days = useMemo(() => DAYS.map((name, i) => ({ name, date: dateAdd(weekStart, i) })), [weekStart]);
  const key = (date, period) => shiftKey(date, period);
  const ensureShift = (date, period) => schedule[key(date, period)] || newShift(date, period);
  const commitShift = (shift) => { setDirty(true); setSchedule((prev) => ({ ...prev, [key(shift.date, shift.period)]: shift })); };
  const underfilled = (shift) => shift.slots.filter((slot) => !slot.workerId).length;
  const workerShiftCounts = useMemo(() => {
    const counts = new Map(workers.map((worker) => [worker.id, new Set()]));
    for (const shift of Object.values(schedule)) {
      for (const slot of shift.slots) if (slot.workerId) {
        if (!counts.has(slot.workerId)) counts.set(slot.workerId, new Set());
        counts.get(slot.workerId).add(key(shift.date, shift.period));
      }
    }
    return workers.map((worker) => ({ worker, count: counts.get(worker.id)?.size || 0 }))
      .sort((a, b) => b.count - a.count || a.worker.full_name.localeCompare(b.worker.full_name, "he"));
  }, [workers, schedule]);

  useEffect(() => {
    let cancelled = false;
    async function loadWeek() {
      setLoading(true); setError("");
      const start = weekStart; const end = dateAdd(start, DAYS.length - 1);
      const [slotsResult, availabilityResult] = await Promise.all([
        supabase.from("schedule_slots").select("id,shift_date,period,role,starts_at,worker_id,published,is_closing").gte("shift_date", start).lte("shift_date", end),
        isManager ? supabase.from("schedule_availability").select("worker_id,shift_date,period,status,available_from,available_until").gte("shift_date", start).lte("shift_date", end) : supabase.from("schedule_availability").select("worker_id,shift_date,period,status,available_from,available_until").eq("worker_id", workerId).gte("shift_date", start).lte("shift_date", end),
      ]);
      if (cancelled) return;
      if (slotsResult.error || availabilityResult.error) setError(slotsResult.error?.message || availabilityResult.error?.message || "שגיאה בטעינת הסידור");
      else {
        const groups = {};
        for (const row of slotsResult.data || []) {
          const k = key(row.shift_date, row.period);
          groups[k] ||= { date: row.shift_date, period: row.period, slots: [], published: row.published };
          groups[k].slots.push({ id: row.id, role: row.role, time: String(row.starts_at).slice(0, 5), workerId: row.worker_id || "", closing: row.is_closing === true });
        }
        const a = {};
        for (const row of availabilityResult.data || []) a[`${row.worker_id}:${key(row.shift_date,row.period)}`] = { status: row.status, from: row.available_from?.slice(0,5) || "", until: row.available_until?.slice(0,5) || "" };
        setAvailability(a);
        if (generateOnLoad.current) { generateOnLoad.current = false; setSchedule(buildDraft(groups, a, workersRef.current, start)); setDraftReady(true); setDirty(true); }
        else { setSchedule(groups); setDirty(false); }
        setPublished((slotsResult.data || []).some((row) => row.published));
      }
      setLoading(false);
    }
    if (workerId || isManager) loadWeek();
    return () => { cancelled = true; };
  }, [weekStart, isManager, workerId, reloadKey]);

  useEffect(() => {
    let cancelled = false;
    supabase.from("schedule_handoffs").select("id,shift_date,period,role,starts_at,from_worker_id").eq("status", "open").gte("shift_date", todayDate()).order("shift_date").order("starts_at")
      .then(({ data }) => { if (!cancelled && data) setHandoffs(data); });
    return () => { cancelled = true; };
  }, [reloadKey]);

  const saveAvailability = async () => {
    if (!editingAvailability || (availabilityFrom && availabilityUntil && availabilityFrom >= availabilityUntil)) {
      setError("שעת הסיום חייבת להיות אחרי שעת ההתחלה"); return;
    }
    setSaving(true); setError("");
    const { date, period } = editingAvailability;
    const { error: saveError } = await supabase.from("schedule_availability").upsert({ worker_id: workerId, shift_date: date, period, status: availabilityStatus, available_from: availabilityFrom || null, available_until: availabilityUntil || null, updated_at: new Date().toISOString() }, { onConflict: "worker_id,shift_date,period" });
    if (saveError) setError(saveError.message);
    else { setAvailability((prev) => ({ ...prev, [`${workerId}:${key(date,period)}`]: { status: availabilityStatus, from: availabilityFrom, until: availabilityUntil } })); setEditingAvailability(null); }
    setSaving(false);
  };
  const submitAvailability = async () => {
    const rows = days.flatMap((day) => ["morning", "evening"].flatMap((period) => {
      const item = availability[`${workerId}:${key(day.date, period)}`];
      return item ? [{ worker_id: workerId, shift_date: day.date, period, status: item.status, available_from: item.from || null, available_until: item.until || null, updated_at: new Date().toISOString() }] : [];
    }));
    if (!rows.length) { setError("בחרו לפחות משמרת אחת לפני ההגשה"); return; }
    setSaving(true); setError("");
    const { error: submitError } = await supabase.from("schedule_availability").upsert(rows, { onConflict: "worker_id,shift_date,period" });
    if (submitError) setError(submitError.message);
    else { setAvailabilitySubmitted(true); setEditingAvailabilityPage(false); setWeekStart(returnWeekStart || today()); }
    setSaving(false);
  };
  const resetAvailability = async () => {
    if (!editingAvailability || !workerId) return;
    setSaving(true); setError("");
    const { date, period } = editingAvailability;
    const { error: resetError } = await supabase.from("schedule_availability").delete().eq("worker_id", workerId).eq("shift_date", date).eq("period", period);
    if (resetError) setError(resetError.message);
    else {
      setAvailability((prev) => { const next = { ...prev }; delete next[`${workerId}:${key(date, period)}`]; return next; });
      setEditingAvailability(null);
    }
    setSaving(false);
  };
  const saveSchedule = async (publish = false) => {
    setSaving(true); setError("");
    const start = weekStart; const end = dateAdd(start, DAYS.length - 1);
    const remove = await supabase.from("schedule_slots").delete().gte("shift_date", start).lte("shift_date", end);
    if (remove.error) { setError(remove.error.message); setSaving(false); return; }
    const rows = Object.values(schedule).flatMap((shift) => shift.slots.map((slot) => ({ shift_date: shift.date, period: shift.period, role: slot.role, starts_at: slot.time || (shift.period === "morning" ? "11:00" : "17:00"), worker_id: slot.workerId || null, is_closing: slot.role === "waiter" && shift.period === "evening" && slot.closing === true, published: publish })));
    if (rows.length) {
      const result = await supabase.from("schedule_slots").insert(rows);
      if (result.error) setError(result.error.message); else { setPublished(publish); setDraftReady(false); setDirty(false); }
    } else if (!remove.error) { setPublished(publish); setDirty(false); }
    setSaving(false);
  };

  const createSchedule = () => {
    const target = nextWeek();
    setError("");
    if (weekStart === target) { setSchedule(buildDraft(schedule, availability, workers, target)); setPublished(false); setDraftReady(true); setDirty(true); return; }
    if (!confirmDiscard()) return;
    generateOnLoad.current = true; setDraftReady(false); setWeekStart(target);
  };
  const me = workers.find((w) => w.id === workerId);
  const loadHandoffData = async () => {
    setHandoffBusy(true); setHandoffError("");
    const from = today(); const to = dateAdd(nextWeek(), DAYS.length - 1);
    const [slotsResult, handoffsResult] = await Promise.all([
      supabase.from("schedule_slots").select("shift_date,period,role,starts_at,worker_id").eq("published", true).gte("shift_date", from).lte("shift_date", to),
      supabase.from("schedule_handoffs").select("id,shift_date,period,role,starts_at,from_worker_id").eq("status", "open").gte("shift_date", todayDate()).order("shift_date").order("starts_at"),
    ]);
    if (slotsResult.error || handoffsResult.error) setHandoffError(slotsResult.error?.message || handoffsResult.error?.message);
    else { setPublishedSlots(slotsResult.data || []); setHandoffs(handoffsResult.data || []); }
    setHandoffBusy(false);
  };
  const openHandoffPicker = () => { setMenuOpen(false); setHandoffPicker({ week: null }); loadHandoffData(); };
  const openHandoffList = () => { setMenuOpen(false); setHandoffListOpen(true); loadHandoffData(); };
  const weekPublished = (start) => publishedSlots.some((slot) => slot.shift_date >= start && slot.shift_date <= dateAdd(start, DAYS.length - 1));
  const sameShift = (a, b) => a.shift_date === b.shift_date && a.period === b.period && a.role === b.role && String(a.starts_at).slice(0, 5) === String(b.starts_at).slice(0, 5);
  const myHandoffSlots = (start) => publishedSlots.filter((slot) => slot.worker_id === workerId && slot.shift_date >= start && slot.shift_date >= todayDate() && slot.shift_date <= dateAdd(start, DAYS.length - 1))
    .sort((a, b) => a.shift_date.localeCompare(b.shift_date) || a.period.localeCompare(b.period) * -1);
  const offerHandoff = async (slot) => {
    setHandoffBusy(true); setHandoffError("");
    const { error: offerError } = await supabase.from("schedule_handoffs").insert({ shift_date: slot.shift_date, period: slot.period, role: slot.role, starts_at: slot.starts_at, from_worker_id: workerId });
    if (offerError) { setHandoffError(offerError.message); setHandoffBusy(false); } else loadHandoffData();
  };
  const cancelHandoff = async (id) => {
    setHandoffBusy(true); setHandoffError("");
    const { error: cancelError } = await supabase.from("schedule_handoffs").update({ status: "cancelled" }).eq("id", id);
    if (cancelError) { setHandoffError(cancelError.message); setHandoffBusy(false); } else { setHandoffDetail(null); loadHandoffData(); }
  };
  const claimHandoff = async (id) => {
    setHandoffBusy(true); setHandoffError("");
    const { error: claimError } = await supabase.rpc("claim_shift_handoff", { handoff_id: id });
    if (claimError) { setHandoffError(claimError.message); setHandoffBusy(false); } else { setHandoffDetail(null); setReloadKey((k) => k + 1); loadHandoffData(); }
  };
  const shiftLine = (item) => `${dayLabel(item.shift_date)} · ${item.period === "morning" ? "בוקר" : "ערב"} · ${ROLE_LABELS[item.role] || item.role} · ${String(item.starts_at).slice(0, 5)}`;
  const visibleHandoffs = handoffs.filter((h) => (isManager && !workerId) || h.from_worker_id === workerId || (me && roleMatches(me, h.role)));
  const weekdayName = (date) => new Date(`${date}T12:00:00`).toLocaleDateString("he-IL", { weekday: "long" });
  const handoffSentence = (h) => `${h.from_worker_id === workerId ? "את/ה מוסר/ת" : `${workerName(h.from_worker_id)} רוצה למסור`} משמרת ${h.period === "morning" ? "בוקר" : "ערב"} ב${weekdayName(h.shift_date)}`;
  // Floor waiters, then floor interns/runners, then bartenders, then bar interns (intern section follows the intern's own job role).
  const slotOrder = (slot) => {
    if (slot.role === "waiter") return 0;
    if (slot.role === "bartender") return 2;
    if (slot.role === "intern" && workers.find((w) => w.id === slot.workerId)?.job_role === "bartender") return 3;
    return 1;
  };
  const addSlot = (date, period, role, time, worker) => { const shift = ensureShift(date, period); commitShift({ ...shift, slots: [...shift.slots, { role, time, workerId: worker || "" }] }); setAdding(null); setNewSlotWorker(""); };
  const workerName = (id) => workers.find((w) => w.id === id)?.full_name || "בחר עובד";
  const workersForRole = (role) => workers.filter((worker) => {
    if (role === "waiter" || role === "bartender") return (worker.job_role || "waiter") === role;
    if (role === "intern") return worker.is_intern === true;
    return worker.job_role !== "manager";
  });

  return <main className="schedule-page" onClick={(e) => { if (selectedShift && !e.target.closest(".schedule-shift, .schedule-modal-backdrop")) setSelectedShift(null); }}>
    <header className="schedule-heading"><div><p className="eyebrow">{editingAvailabilityPage ? "הגשת זמינות" : "תכנון שבועי"}</p><h1>{editingAvailabilityPage ? "בחירת משמרות" : "סידור עבודה"}</h1></div><div className="schedule-head-actions">{editingAvailabilityPage && <button className="schedule-submit" disabled={saving} onClick={submitAvailability}>{saving ? "שולח…" : "שמור והגש"}</button>}{editingAvailabilityPage && <button className="schedule-return" onClick={() => { setEditingAvailabilityPage(false); setWeekStart(returnWeekStart || today()); }}>חזרה לסידור</button>}<div className="schedule-week"><button onClick={() => { if (!confirmDiscard()) return; setAvailabilitySubmitted(false); setDraftReady(false); setWeekStart(dateAdd(weekStart, -7)); }} aria-label="שבוע קודם">‹</button><strong>{new Date(`${weekStart}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "short" })} — {new Date(`${dateAdd(weekStart, DAYS.length - 1)}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "short", year: "numeric" })}</strong><button onClick={() => { if (!confirmDiscard()) return; setAvailabilitySubmitted(false); setDraftReady(false); setWeekStart(dateAdd(weekStart, 7)); }} aria-label="שבוע הבא">›</button></div>{workerId && !editingAvailabilityPage && <div className="schedule-menu"><button className="schedule-menu-toggle" aria-label="פעולות" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>⋯</button>{menuOpen && <><div className="schedule-menu-scrim" onClick={() => setMenuOpen(false)} /><div className="schedule-menu-list" role="menu"><button role="menuitem" onClick={() => { if (!confirmDiscard()) return; setMenuOpen(false); setAvailabilitySubmitted(false); setDraftReady(false); setReturnWeekStart(weekStart); setWeekStart(nextWeek()); setEditingAvailabilityPage(true); }}>הגשת משמרות</button><button role="menuitem" onClick={openHandoffPicker}>מסירת משמרת</button><button role="menuitem" onClick={openHandoffList}>משמרות במסירה</button></div></>}</div>}</div></header>
    {workerId && editingAvailabilityPage && <section className="availability-panel"><h2>הזמינות שלי</h2><p>בחרו משמרת כדי להגדיר זמינות או שעות מוגבלות.</p><div className="availability-week">{days.map((day) => <section className="availability-day" key={day.date}><strong>{day.name}<small>{new Date(`${day.date}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "numeric" })}</small></strong>{["morning", "evening"].map((period) => { const item = availability[`${workerId}:${key(day.date,period)}`]; return <button className={`availability-shift ${item?.status || "unset"}`} key={period} onClick={() => { setEditingAvailability({ date: day.date, period }); setAvailabilityStatus(item?.status || "available"); setAvailabilityFrom(item?.from || ""); setAvailabilityUntil(item?.until || ""); }}><b>{period === "morning" ? "בוקר" : "ערב"}</b><small>{item ? item.status === "unavailable" ? "לא זמין/ה" : item.from || item.until ? `${item.from || "—"}–${item.until || "—"}` : "זמין/ה" : "הגדרת זמינות +"}</small></button>; })}</section>)}</div></section>}
    {error && <p className="schedule-error" role="alert">{error}</p>}
    {availabilitySubmitted && <p className="schedule-submitted" role="status">המשמרות הוגשו בהצלחה</p>}
    {!editingAvailabilityPage && visibleHandoffs.length > 0 && <section className="handoff-feed" aria-label="משמרות במסירה">{visibleHandoffs.map((h) => <button key={h.id} className={h.from_worker_id === workerId ? "mine" : ""} onClick={() => { setHandoffError(""); setHandoffDetail(h); }}><span>⇄</span>{handoffSentence(h)}<b>‹</b></button>)}</section>}
    {loading ? <p className="schedule-loading">טוען…</p> : <>{isManager && !editingAvailabilityPage && <div className="schedule-actions"><button className="schedule-primary" onClick={createSchedule}>צור סידור</button><button className="schedule-secondary" disabled={saving} onClick={() => saveSchedule(false)}>{saving ? "שומר…" : "שמור טיוטה"}</button><button className="schedule-secondary" disabled={saving} onClick={() => saveSchedule(true)}>{published ? "עדכן פרסום" : "פרסם לעובדים"}</button></div>}
    {isManager && draftReady && !editingAvailabilityPage && <div className="schedule-draft-banner" role="status"><span>נוצרה טיוטה לשבוע הבא לפי הזמינות שהעובדים הגישו. אפשר לערוך ואז לשמור.</span><div><button className="schedule-primary" disabled={saving} onClick={() => saveSchedule(false)}>{saving ? "שומר…" : "שמור טיוטה"}</button><button className="schedule-secondary" disabled={saving} onClick={() => saveSchedule(true)}>שמור ופרסם</button></div></div>}
    {!editingAvailabilityPage && !isManager && !published && <p className="schedule-unpublished">הסידור לשבוע זה עדיין לא זמין</p>}
    {!editingAvailabilityPage && (isManager || published) && <><div className="schedule-board">{days.map((day) => <section className="schedule-day" key={day.date}><header><strong>{day.name}</strong><span>{new Date(`${day.date}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "numeric" })}</span></header>{["morning", "evening"].map((period) => { const shift = ensureShift(day.date, period); const openCount = underfilled(shift); return <article className={`schedule-shift ${isManager ? "editable" : ""} ${selectedShift === key(day.date, period) ? "selected" : ""}`} key={period} aria-label={period === "morning" ? "בוקר" : "ערב"} onClick={() => isManager && setSelectedShift(key(day.date, period))}>{isManager && openCount > 0 && <small className="schedule-missing">חסרים {openCount}</small>}{[...shift.slots.map((slot, i) => ({ ...slot, sourceIndex: i }))].sort((a, b) => slotOrder(a) - slotOrder(b)).map((slot, i, sorted) => <Fragment key={`${slot.role}-${slot.sourceIndex}`}>{i > 0 && i === sorted.findIndex((item) => slotOrder(item) >= 1) && <div className="schedule-slot-spacer" aria-hidden="true" />}{i > 0 && i === sorted.findIndex((item) => slotOrder(item) >= 2) && <hr className="schedule-bar-divider" />}{i === 0 && slotOrder(slot) < 2 && <small className="schedule-group-label">פלור</small>}{i === sorted.findIndex((item) => slotOrder(item) >= 2) && <small className="schedule-group-label">בר</small>}<button className={`schedule-slot ${slot.role === "intern" || slot.role === "runner" ? "support-slot" : ""} ${i === sorted.findIndex((item) => slotOrder(item) >= 2) ? "bar-start" : ""} ${slot.workerId ? "filled" : "empty"} ${workerId && slot.workerId === workerId ? "mine" : ""}`} onClick={(e) => { if (!isManager) return; e.stopPropagation(); if (selectedShift === key(day.date, period)) setActive({ date: day.date, period, index: slot.sourceIndex }); else setSelectedShift(key(day.date, period)); }}>{(slot.role === "runner" || slot.role === "intern" || slot.closing) && <span>{slot.role === "runner" ? "ראנר" : slot.role === "intern" ? "מתלמד/ת" : "סגירה"}</span>}<strong>{workerName(slot.workerId)}</strong><small>{slot.time}</small></button></Fragment>)}{isManager && <div className="schedule-adds"><button className="schedule-add-plus" aria-label="הוסף שיבוץ" tabIndex={selectedShift === key(day.date, period) ? 0 : -1} onClick={(e) => { e.stopPropagation(); setAdding({ date: day.date, period }); setNewSlotRole("waiter"); setNewSlotTime(period === "morning" ? "11:00" : "17:00"); setNewSlotWorker(""); }}>+</button></div>}</article>; })}</section>)}</div>{isManager && <section className="schedule-worker-counts"><h2>משמרות השבוע לפי עובד</h2><div className="schedule-worker-groups"><section><h3>בר</h3>{workerShiftCounts.filter(({ worker }) => worker.job_role === "bartender").map(({ worker, count }) => <article key={worker.id}><strong>{worker.full_name}</strong><span>{count} {count === 1 ? "משמרת" : "משמרות"}</span></article>)}</section><section><h3>פלור</h3>{workerShiftCounts.filter(({ worker }) => worker.job_role !== "bartender").map(({ worker, count }) => <article key={worker.id}><strong>{worker.full_name}</strong><span>{count} {count === 1 ? "משמרת" : "משמרות"}</span></article>)}</section></div></section>}</>}
    {editingAvailability && <div className="schedule-modal-backdrop" onClick={() => setEditingAvailability(null)}><section className="schedule-modal availability-modal" onClick={(e) => e.stopPropagation()}><h2>{days.find((day) => day.date === editingAvailability.date)?.name} · {editingAvailability.period === "morning" ? "משמרת בוקר" : "משמרת ערב"}</h2><label>זמינות<select value={availabilityStatus} onChange={(e) => setAvailabilityStatus(e.target.value)}><option value="available">זמין/ה</option><option value="unavailable">לא זמין/ה</option></select></label><p className="availability-limit-note">אפשר להוסיף טווח שעות מוגבל בתוך המשמרת</p><div className="availability-time-range"><label>מ־<input type="time" value={availabilityFrom} onChange={(e) => setAvailabilityFrom(e.target.value)} /></label><label>עד־<input type="time" value={availabilityUntil} onChange={(e) => setAvailabilityUntil(e.target.value)} /></label></div><div className="availability-modal-actions"><button className="schedule-reset" disabled={saving} onClick={resetAvailability}>איפוס</button><button className="schedule-primary" disabled={saving} onClick={saveAvailability}>{saving ? "שומר…" : "שמור זמינות"}</button></div></section></div>}
    {adding && <div className="schedule-modal-backdrop" onClick={() => setAdding(null)}><section className="schedule-modal" onClick={(e) => e.stopPropagation()}><h2>הוספת שיבוץ</h2><label>סוג משבצת<select value={newSlotRole} onChange={(e) => setNewSlotRole(e.target.value)}><option value="waiter">מלצר/ית</option><option value="bartender">ברמן/ית</option><option value="runner">ראנר</option><option value="intern">מתלמד/ת</option></select></label><label>שעת התחלה<select value={newSlotTime} onChange={(e) => setNewSlotTime(e.target.value)}>{(newSlotRole === "waiter" ? PRESETS[adding.period].filter(([role]) => role === "waiter").map(([, time]) => time) : newSlotRole === "bartender" ? PRESETS[adding.period].filter(([role]) => role === "bartender").map(([, time]) => time) : [adding.period === "morning" ? "11:00" : "17:00"]).map((time, i) => <option key={`${time}-${i}`} value={time}>{time}</option>)}</select></label><label>עובד/ת (אופציונלי)<select value={newSlotWorker} onChange={(e) => setNewSlotWorker(e.target.value)}><option value="">השאר ריק</option>{workersForRole(newSlotRole).map((w) => <option key={w.id} value={w.id}>{w.full_name}</option>)}</select></label><button className="schedule-primary" onClick={() => addSlot(adding.date, adding.period, newSlotRole, newSlotTime, newSlotWorker)}>הוסף</button></section></div>}
    {active && <div className="schedule-modal-backdrop" onClick={() => setActive(null)}><section className="schedule-modal" onClick={(e) => e.stopPropagation()}><h2>עריכת שיבוץ</h2>{(() => { const shift = ensureShift(active.date, active.period); const slot = shift.slots[active.index]; return <><label>עובד/ת<select value={slot.workerId} onChange={(e) => { const slots = [...shift.slots]; slots[active.index] = { ...slot, workerId: e.target.value }; commitShift({ ...shift, slots }); }}><option value="">לא משובץ</option>{workersForRole(slot.role).map((w) => <option key={w.id} value={w.id}>{w.full_name}{w.is_intern ? " · מתלמד/ת" : ""}</option>)}</select></label><label>שעת התחלה<input type="time" value={slot.time} onChange={(e) => { const slots = [...shift.slots]; slots[active.index] = { ...slot, time: e.target.value }; commitShift({ ...shift, slots }); }} /></label>{slot.role === "waiter" && active.period === "evening" && <label className="schedule-check"><input type="checkbox" checked={slot.closing === true} onChange={(e) => { const slots = [...shift.slots]; slots[active.index] = { ...slot, closing: e.target.checked }; commitShift({ ...shift, slots }); }} />סגירה</label>}<button className="schedule-danger" onClick={() => { if (!window.confirm(slot.workerId ? `להסיר את ${workerName(slot.workerId)} מהמשמרת?` : "להסיר את המשבצת מהמשמרת?")) return; commitShift({ ...shift, slots: shift.slots.filter((_, i) => i !== active.index) }); setActive(null); }}>הסר משמרת</button><button onClick={() => setActive(null)}>סיום</button></>; })()}</section></div>}</>}
    {handoffPicker && <div className="schedule-modal-backdrop" onClick={() => setHandoffPicker(null)}><section className="schedule-modal handoff-modal" onClick={(e) => e.stopPropagation()}><h2>מסירת משמרת</h2>
      {handoffError && <p className="schedule-error" role="alert">{handoffError}</p>}
      {handoffBusy && !publishedSlots.length ? <p className="handoff-empty">טוען…</p> : <>
        <div className="handoff-weeks">{[["this", today(), "השבוע"], ["next", nextWeek(), "שבוע הבא"]].filter(([, start]) => weekPublished(start)).map(([id, , label]) => <button key={id} className={handoffPicker.week === id ? "chosen" : ""} onClick={() => setHandoffPicker({ week: id })}>{label}</button>)}</div>
        {!weekPublished(today()) && !weekPublished(nextWeek()) && <p className="handoff-empty">אין סידור מפורסם להשבוע או לשבוע הבא</p>}
        {handoffPicker.week && (() => { const mine = myHandoffSlots(handoffPicker.week === "this" ? today() : nextWeek()); return mine.length ? <div className="handoff-list">{mine.map((slot) => { const open = handoffs.find((h) => h.from_worker_id === workerId && sameShift(h, slot)); return <article key={`${slot.shift_date}-${slot.period}-${slot.role}-${slot.starts_at}`}><span>{shiftLine(slot)}</span>{open ? <button className="schedule-reset" disabled={handoffBusy} onClick={() => cancelHandoff(open.id)}>בטל מסירה</button> : <button className="schedule-primary" disabled={handoffBusy} onClick={() => offerHandoff(slot)}>מסור</button>}</article>; })}</div> : <p className="handoff-empty">אין לך משמרות למסירה בשבוע הזה</p>; })()}
      </>}
      <button onClick={() => setHandoffPicker(null)}>סגירה</button></section></div>}
    {handoffListOpen && <div className="schedule-modal-backdrop" onClick={() => setHandoffListOpen(false)}><section className="schedule-modal handoff-modal" onClick={(e) => e.stopPropagation()}><h2>משמרות במסירה</h2>
      {handoffError && <p className="schedule-error" role="alert">{handoffError}</p>}
      {handoffBusy && !handoffs.length ? <p className="handoff-empty">טוען…</p> : visibleHandoffs.length ? <div className="handoff-list">{visibleHandoffs.map((h) => { const mine = h.from_worker_id === workerId; const fits = me && roleMatches(me, h.role); return <article key={h.id}><span>{shiftLine(h)}<small>{mine ? "המשמרת שלך" : `מוסר/ת: ${workerName(h.from_worker_id)}`}</small></span>{mine ? <button className="schedule-reset" disabled={handoffBusy} onClick={() => cancelHandoff(h.id)}>בטל</button> : fits ? <button className="schedule-primary" disabled={handoffBusy} onClick={() => claimHandoff(h.id)}>קח משמרת</button> : <small className="handoff-na">לא מתאים לתפקיד שלך</small>}</article>; })}</div> : <p className="handoff-empty">אין כרגע משמרות במסירה</p>}
      <button onClick={() => setHandoffListOpen(false)}>סגירה</button></section></div>}
    {handoffDetail && <div className="schedule-modal-backdrop" onClick={() => setHandoffDetail(null)}><section className="schedule-modal handoff-modal" onClick={(e) => e.stopPropagation()}><h2>פרטי מסירה</h2>
      {handoffError && <p className="schedule-error" role="alert">{handoffError}</p>}
      <dl className="handoff-details"><div><dt>מוסר/ת</dt><dd>{workerName(handoffDetail.from_worker_id)}</dd></div><div><dt>יום</dt><dd>{dayLabel(handoffDetail.shift_date)}</dd></div><div><dt>משמרת</dt><dd>{handoffDetail.period === "morning" ? "בוקר" : "ערב"}</dd></div><div><dt>תפקיד</dt><dd>{ROLE_LABELS[handoffDetail.role] || handoffDetail.role}</dd></div><div><dt>שעת התחלה</dt><dd>{String(handoffDetail.starts_at).slice(0, 5)}</dd></div></dl>
      {handoffDetail.from_worker_id === workerId ? <button className="schedule-reset" disabled={handoffBusy} onClick={() => cancelHandoff(handoffDetail.id)}>בטל מסירה</button> : workerId && me && roleMatches(me, handoffDetail.role) ? <button className="schedule-primary" disabled={handoffBusy} onClick={() => claimHandoff(handoffDetail.id)}>{handoffBusy ? "לוקח…" : "קח משמרת"}</button> : null}
      <button onClick={() => setHandoffDetail(null)}>סגירה</button></section></div>}
  </main>;
}
