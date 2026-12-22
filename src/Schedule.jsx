import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";

const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי"];
const today = () => {
  const d = new Date();
  d.setDate(d.getDate() - d.getDay());
  return d.toISOString().slice(0, 10);
};
const shiftKey = (date, period) => `${date}:${period}`;
const dateAdd = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const PRESETS = {
  morning: [["bartender", "11:00"], ["waiter", "11:00"], ["waiter", "11:30"], ["waiter", "12:00"], ["waiter", "12:30"]],
  evening: [["bartender", "17:00"], ["bartender", "19:00"], ["waiter", "17:00"], ["waiter", "17:00"], ["waiter", "18:00"], ["waiter", "18:30"]],
};
const newShift = (date, period) => ({ date, period, slots: PRESETS[period].map(([role, time]) => ({ role, time, workerId: "" })) });

export default function Schedule({ workers = [], isManager, workerId, onBack }) {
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
  const days = useMemo(() => DAYS.map((name, i) => ({ name, date: dateAdd(weekStart, i) })), [weekStart]);
  const key = (date, period) => shiftKey(date, period);
  const ensureShift = (date, period) => schedule[key(date, period)] || newShift(date, period);
  const commitShift = (shift) => setSchedule((prev) => ({ ...prev, [key(shift.date, shift.period)]: shift }));
  const assigned = (shift) => shift.slots.filter((slot) => slot.workerId);
  const underfilled = (shift) => shift.slots.filter((slot) => !slot.workerId).length;

  useEffect(() => {
    let cancelled = false;
    async function loadWeek() {
      setLoading(true); setError("");
      const start = weekStart; const end = dateAdd(start, DAYS.length - 1);
      const [slotsResult, availabilityResult] = await Promise.all([
        supabase.from("schedule_slots").select("id,shift_date,period,role,starts_at,worker_id,published").gte("shift_date", start).lte("shift_date", end),
        isManager ? supabase.from("schedule_availability").select("worker_id,shift_date,period,status").gte("shift_date", start).lte("shift_date", end) : supabase.from("schedule_availability").select("worker_id,shift_date,period,status").eq("worker_id", workerId).gte("shift_date", start).lte("shift_date", end),
      ]);
      if (cancelled) return;
      if (slotsResult.error || availabilityResult.error) setError(slotsResult.error?.message || availabilityResult.error?.message || "שגיאה בטעינת הסידור");
      else {
        const groups = {};
        for (const row of slotsResult.data || []) {
          const k = key(row.shift_date, row.period);
          groups[k] ||= { date: row.shift_date, period: row.period, slots: [], published: row.published };
          groups[k].slots.push({ id: row.id, role: row.role, time: String(row.starts_at).slice(0, 5), workerId: row.worker_id || "" });
        }
        setSchedule(groups);
        const a = {};
        for (const row of availabilityResult.data || []) a[`${row.worker_id}:${key(row.shift_date,row.period)}`] = row.status;
        setAvailability(a);
        setPublished((slotsResult.data || []).some((row) => row.published));
      }
      setLoading(false);
    }
    if (workerId || isManager) loadWeek();
    return () => { cancelled = true; };
  }, [weekStart, isManager, workerId]);

  const saveAvailability = async (date, period, mode) => {
    const { error: saveError } = await supabase.from("schedule_availability").upsert({ worker_id: workerId, shift_date: date, period, status: mode, updated_at: new Date().toISOString() }, { onConflict: "worker_id,shift_date,period" });
    if (saveError) setError(saveError.message);
  };
  const saveSchedule = async (publish = false) => {
    setSaving(true); setError("");
    const start = weekStart; const end = dateAdd(start, DAYS.length - 1);
    const remove = await supabase.from("schedule_slots").delete().gte("shift_date", start).lte("shift_date", end);
    if (remove.error) { setError(remove.error.message); setSaving(false); return; }
    const rows = Object.values(schedule).flatMap((shift) => shift.slots.map((slot) => ({ shift_date: shift.date, period: shift.period, role: slot.role, starts_at: slot.time || (shift.period === "morning" ? "11:00" : "17:00"), worker_id: slot.workerId || null, published: publish })));
    if (rows.length) {
      const result = await supabase.from("schedule_slots").insert(rows);
      if (result.error) setError(result.error.message); else setPublished(publish);
    } else if (!remove.error) setPublished(publish);
    setSaving(false);
  };

  const toggleAvailability = (date, period, mode) => {
    const id = workerId || "self";
    const k = `${id}:${key(date, period)}`;
    setAvailability((prev) => ({ ...prev, [k]: prev[k] === mode ? null : mode }));
    if (availability[k] !== mode) saveAvailability(date, period, mode);
    else supabase.from("schedule_availability").delete().eq("worker_id", workerId).eq("shift_date", date).eq("period", period).then(({ error: removeError }) => removeError && setError(removeError.message));
  };
  const generate = () => {
    const next = { ...schedule };
    const load = Object.fromEntries(workers.map((w) => [w.id, Object.values(schedule).flatMap(assigned).filter((s) => s.workerId === w.id).length]));
    for (const day of days) for (const period of ["morning", "evening"]) {
      const shift = next[key(day.date, period)] || newShift(day.date, period);
      const baseSlots = shift.slots.length ? shift.slots.map((slot) => ({ ...slot, workerId: "" })) : newShift(day.date, period).slots;
      const waiters = baseSlots.filter((slot) => slot.role === "waiter");
      const presetTimes = PRESETS[period].filter(([role]) => role === "waiter").map(([, time]) => time);
      while (waiters.length < 4) waiters.push({ role: "waiter", time: presetTimes[waiters.length] || presetTimes.at(-1), workerId: "" });
      shift.slots = [...baseSlots.filter((slot) => slot.role !== "waiter"), ...waiters];
      for (const slot of shift.slots) {
        const eligible = workers.filter((w) => ((slot.role === "bartender" || slot.role === "waiter") ? (w.job_role || "waiter") === slot.role : true) && !shift.slots.some((s) => s.workerId === w.id) && availability[`${w.id}:${key(day.date, period)}`] !== "unavailable");
        eligible.sort((a, b) => (load[a.id] || 0) - (load[b.id] || 0));
        if (eligible[0]) { slot.workerId = eligible[0].id; load[eligible[0].id] = (load[eligible[0].id] || 0) + 1; }
      }
      next[key(day.date, period)] = shift;
    }
    setSchedule(next); setPublished(false);
  };
  const addSlot = (date, period, role, time, worker) => { const shift = ensureShift(date, period); commitShift({ ...shift, slots: [...shift.slots, { role, time, workerId: worker || "" }] }); setAdding(null); setNewSlotWorker(""); };
  const workerName = (id) => workers.find((w) => w.id === id)?.full_name || "בחר עובד";

  return <main className="schedule-page">
    <header className="schedule-heading"><div><p className="eyebrow">תכנון שבועי</p><h1>סידור עבודה</h1></div><div className="schedule-head-actions"><button className="schedule-return" onClick={onBack}>חזרה</button><div className="schedule-week"><button onClick={() => setWeekStart(dateAdd(weekStart, -7))} aria-label="שבוע קודם">‹</button><strong>{new Date(`${weekStart}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "short" })} — {new Date(`${dateAdd(weekStart, 6)}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "short", year: "numeric" })}</strong><button onClick={() => setWeekStart(dateAdd(weekStart, 7))} aria-label="שבוע הבא">›</button></div></div></header>
    {!isManager && !published && <section className="availability-panel"><h2>הזמינות שלי</h2><p>בחרו לכל משמרת אם אתם זמינים או לא זמינים. אפשר להשאיר בלי בחירה.</p><div className="availability-grid">{days.map((day) => ["morning", "evening"].map((period) => { const value = availability[`${workerId}:${key(day.date, period)}`]; return <div key={key(day.date, period)}><strong>{day.name} · {period === "morning" ? "בוקר" : "ערב"}</strong><button className={value === "available" ? "chosen" : ""} onClick={() => toggleAvailability(day.date, period, "available")}>זמין/ה</button><button className={value === "unavailable" ? "chosen" : ""} onClick={() => toggleAvailability(day.date, period, "unavailable")}>לא זמין/ה</button></div>; }))}</div></section>}
    {error && <p className="schedule-error" role="alert">{error}</p>}
    {loading ? <p className="schedule-loading">טוען…</p> : <>{isManager && <div className="schedule-actions"><button className="schedule-primary" onClick={generate}>צור טיוטת סידור</button><button className="schedule-secondary" disabled={saving} onClick={() => saveSchedule(false)}>{saving ? "שומר…" : "שמור טיוטה"}</button><button className="schedule-secondary" disabled={saving} onClick={() => saveSchedule(true)}>{published ? "עדכן פרסום" : "פרסם לעובדים"}</button></div>}
    <div className="schedule-board">{days.map((day) => <section className="schedule-day" key={day.date}><header><strong>{day.name}</strong><span>{new Date(`${day.date}T12:00:00`).toLocaleDateString("he-IL", { day: "numeric", month: "numeric" })}</span></header>{["morning", "evening"].map((period) => { const shift = ensureShift(day.date, period); const openCount = underfilled(shift); return <article className="schedule-shift" key={period}><h3>{period === "morning" ? "בוקר" : "ערב"}</h3>{isManager && openCount > 0 && <small className="schedule-missing">חסרים {openCount}</small>}{[...shift.slots.map((slot, i) => ({ ...slot, sourceIndex: i }))].sort((a, b) => Number(a.role === "bartender") - Number(b.role === "bartender")).map((slot) => <button key={`${slot.role}-${slot.sourceIndex}`} className={`schedule-slot ${slot.role === "bartender" ? "bartender-slot" : ""} ${slot.workerId ? "filled" : "empty"}`} onClick={() => isManager && setActive({ date: day.date, period, index: slot.sourceIndex })}><span>{slot.role === "bartender" ? "ברמן" : slot.role === "runner" ? "ראנר" : slot.role === "intern" ? "מתלמד/ת" : "מלצר/ית"}</span><strong>{workerName(slot.workerId)}</strong><small>{slot.time}</small></button>)}{isManager && <div className="schedule-adds"><button className="schedule-add-one" onClick={() => { setAdding({ date: day.date, period }); setNewSlotRole("waiter"); setNewSlotTime(period === "morning" ? "11:00" : "17:00"); setNewSlotWorker(""); }}>+ הוסף שיבוץ</button></div>}</article>; })}</section>)}</div>
    {adding && <div className="schedule-modal-backdrop" onClick={() => setAdding(null)}><section className="schedule-modal" onClick={(e) => e.stopPropagation()}><h2>הוספת שיבוץ</h2><label>סוג משבצת<select value={newSlotRole} onChange={(e) => setNewSlotRole(e.target.value)}><option value="waiter">מלצר/ית</option><option value="bartender">ברמן/ית</option><option value="runner">ראנר</option><option value="intern">מתלמד/ת</option></select></label><label>שעת התחלה<select value={newSlotTime} onChange={(e) => setNewSlotTime(e.target.value)}>{(newSlotRole === "waiter" ? PRESETS[adding.period].filter(([role]) => role === "waiter").map(([, time]) => time) : newSlotRole === "bartender" ? PRESETS[adding.period].filter(([role]) => role === "bartender").map(([, time]) => time) : [adding.period === "morning" ? "11:00" : "17:00"]).map((time, i) => <option key={`${time}-${i}`} value={time}>{time}</option>)}</select></label><label>עובד/ת (אופציונלי)<select value={newSlotWorker} onChange={(e) => setNewSlotWorker(e.target.value)}><option value="">השאר ריק</option>{workers.filter((w) => !["waiter", "bartender"].includes(newSlotRole) || (w.job_role || "waiter") === newSlotRole).map((w) => <option key={w.id} value={w.id}>{w.full_name}</option>)}</select></label><button className="schedule-primary" onClick={() => addSlot(adding.date, adding.period, newSlotRole, newSlotTime, newSlotWorker)}>הוסף</button></section></div>}
    {active && <div className="schedule-modal-backdrop" onClick={() => setActive(null)}><section className="schedule-modal" onClick={(e) => e.stopPropagation()}><h2>עריכת שיבוץ</h2>{(() => { const shift = ensureShift(active.date, active.period); const slot = shift.slots[active.index]; return <><label>עובד/ת<select value={slot.workerId} onChange={(e) => { const slots = [...shift.slots]; slots[active.index] = { ...slot, workerId: e.target.value }; commitShift({ ...shift, slots }); }}><option value="">לא משובץ</option>{workers.filter((w) => !["bartender", "waiter"].includes(slot.role) || (w.job_role || "waiter") === slot.role).map((w) => <option key={w.id} value={w.id}>{w.full_name}{w.is_intern ? " · מתלמד/ת" : ""}</option>)}</select></label><label>שעת התחלה<input type="time" value={slot.time} onChange={(e) => { const slots = [...shift.slots]; slots[active.index] = { ...slot, time: e.target.value }; commitShift({ ...shift, slots }); }} /></label><button className="schedule-danger" onClick={() => { commitShift({ ...shift, slots: shift.slots.filter((_, i) => i !== active.index) }); setActive(null); }}>הסר משמרת</button><button onClick={() => setActive(null)}>סיום</button></>; })()}</section></div>}</>}
  </main>;
}
