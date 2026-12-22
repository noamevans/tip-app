import { useState, useEffect } from "react";
import { createWorker, updateWorker, deleteWorker, getPendingUsers, approveUser, addInternship } from "./api";
import { supabase } from "./supabase";

function ManageWorkers({ onBack, workers, setWorkers, profile, onDirtyChange }) {
  const isManager = profile?.role === 'manager'

  // ── Pending approvals (manager only) ──────────────────────
  const [pending, setPending] = useState([]);
  const [pendingWorkerSel, setPendingWorkerSel] = useState({});
  const [approving, setApproving] = useState(new Set());

  useEffect(() => {
    if (!isManager) return;
    getPendingUsers().then(setPending).catch(() => {});
  }, [isManager]);

  const handleApprove = async (userId) => {
    const workerId = pendingWorkerSel[userId];
    if (!workerId) { alert('נא לבחור עובד לשיוך'); return; }
    setApproving((prev) => new Set(prev).add(userId));
    try {
      await approveUser(userId, workerId);
      setPending((prev) => prev.filter((p) => p.id !== userId));
    } catch (err) {
      alert(err.message);
    } finally {
      setApproving((prev) => { const s = new Set(prev); s.delete(userId); return s; });
    }
  };

  // ── Worker CRUD ────────────────────────────────────────────
  const [newName, setNewName] = useState("");
  const [newRate, setNewRate] = useState("");
  const [newRole, setNewRole] = useState("waiter");
  const [saving, setSaving] = useState(false);
  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState("");
  const [editRate, setEditRate] = useState("");
  const [editRole, setEditRole] = useState("waiter");
  const [editIntern, setEditIntern] = useState(true);
  const [rateDate, setRateDate] = useState(null);

  const handleAdd = async () => {
    if (!newName.trim()) return;
    setSaving(true);
    try {
      const w = await createWorker(newName.trim(), newRate !== "" ? Number(newRate) : null);
      const roleResult = await supabase.from("workers").update({ job_role: newRole, is_intern: true }).eq("id", w.id);
      if (roleResult.error) throw roleResult.error;
      w.job_role = newRole;
      w.is_intern = true;
      setWorkers((prev) =>
        [...prev, w].sort((a, b) => a.full_name.localeCompare(b.full_name))
      );
      setNewName("");
      setNewRate("");
      setNewRole("waiter");
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (w) => {
    if (editId !== w.id && !confirmDiscardEdit()) return;
    setEditId(w.id);
    setEditName(w.full_name);
    setEditRate(w.strict_pay != null ? String(w.strict_pay) : "");
    setEditRole(w.job_role || "waiter");
    setEditIntern(w.is_intern !== false);
  };

  const saveEdit = async (effectiveFrom) => {
    setSaving(true);
    try {
      const updated = await updateWorker(
        editId,
        editName.trim(),
        editRate !== "" ? Number(editRate) : null,
        effectiveFrom
      );
      const roleResult = await supabase.from("workers").update({ job_role: editRole, is_intern: editIntern }).eq("id", editId);
      if (roleResult.error) throw roleResult.error;
      updated.job_role = editRole;
      updated.is_intern = editIntern;
      setWorkers((prev) =>
        prev.map((w) => (w.id === editId ? updated : w))
          .sort((a, b) => a.full_name.localeCompare(b.full_name))
      );
      setEditId(null);
      setRateDate(null);
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  // Changing or clearing the rate needs a start date, so past shifts keep the
  // rate they were reported with. A name-only edit saves straight away.
  const handleSaveEdit = () => {
    const newRate = editRate !== "" ? Number(editRate) : null;
    const w = workers.find((x) => x.id === editId);
    const oldRate = w?.strict_pay != null ? Number(w.strict_pay) : null;
    if (newRate === oldRate) return saveEdit(null);
    setRateDate(new Date().toLocaleDateString("en-CA"));
  };

  // ── Internship shifts (התלמדות) ────────────────────────────
  const [internWorker, setInternWorker] = useState(null);
  const [internDate, setInternDate] = useState("");
  const [internHours, setInternHours] = useState("");

  const openIntern = (w) => {
    setInternWorker(w);
    setInternDate(new Date().toLocaleDateString("en-CA"));
    setInternHours("");
  };

  const saveIntern = async () => {
    setSaving(true);
    try {
      await addInternship(internWorker.id, internDate, Number(internHours));
      setInternWorker(null);
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const editingWorker = workers.find((w) => w.id === editId);
  const editChanged = !!editingWorker && (
    editName !== editingWorker.full_name
    || editRate !== (editingWorker.strict_pay != null ? String(editingWorker.strict_pay) : "")
    || editRole !== (editingWorker.job_role || "waiter")
    || editIntern !== (editingWorker.is_intern !== false)
  );
  const dirty = editChanged || newName.trim() !== "" || newRate !== "" || internWorker != null;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const confirmDiscardEdit = () => !editChanged || window.confirm("יש שינויים שלא נשמרו בעריכת העובד/ת. להמשיך בלי לשמור?");

  const handleDelete = async (id) => {
    const name = workers.find((w) => w.id === id)?.full_name || "העובד/ת";
    if (!window.confirm(`למחוק את ${name}? אי אפשר לבטל את הפעולה.`)) return;
    setSaving(true);
    try {
      await deleteWorker(id);
      setWorkers((prev) => prev.filter((w) => w.id !== id));
      if (editId === id) setEditId(null);
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={styles.page}>
      <div style={styles.card}>

        <div style={styles.header}>
          <h1 style={styles.title}>עובדים</h1>
          <button onClick={onBack} style={styles.backButton}>חזור →</button>
        </div>

        {/* PENDING APPROVALS */}
        {isManager && pending.length > 0 && (
          <div style={styles.pendingSection}>
            <h2 style={styles.pendingTitle}>ממתינים לאישור</h2>
            {pending.map((p) => (
              <div key={p.id} style={styles.pendingRow}>
                <div style={styles.pendingInfo}>
                  <span style={styles.pendingEmail}>{p.email}</span>
                </div>
                <div style={styles.pendingActions}>
                  <select
                    value={pendingWorkerSel[p.id] ?? ''}
                    onChange={(e) => setPendingWorkerSel((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    style={styles.pendingSelect}
                    disabled={approving.has(p.id)}
                  >
                    <option value="">שייך עובד</option>
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>{w.full_name}</option>
                    ))}
                  </select>
                  <button
                    style={styles.approveButton}
                    onClick={() => handleApprove(p.id)}
                    disabled={approving.has(p.id) || !pendingWorkerSel[p.id]}
                  >
                    {approving.has(p.id) ? '…' : 'אשר'}
                  </button>
                </div>
              </div>
            ))}
            <div style={styles.divider} />
          </div>
        )}

        {/* WORKERS LIST */}
        <div style={styles.list}>
          {workers.length === 0 && (
            <p style={styles.empty}>אין עובדים עדיין.</p>
          )}
          {workers.map((w) =>
            editId === w.id ? (
              <div key={w.id} style={styles.editRow}>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  style={{ ...styles.input, flex: 2 }}
                  disabled={saving}
                />
                <select value={editRole} onChange={(e) => setEditRole(e.target.value)} style={{ ...styles.input, flex: 1 }} disabled={saving} aria-label="תפקיד">
                  <option value="waiter">מלצר/ית</option><option value="bartender">ברמן/ית</option><option value="manager">מנהל/ת</option>
                </select>
                <label style={styles.internToggle}><input type="checkbox" checked={editIntern} onChange={(e) => setEditIntern(e.target.checked)} disabled={saving} /> מתלמד/ת</label>
                <input
                  type="number"
                  value={editRate}
                  onChange={(e) => setEditRate(e.target.value)}
                  placeholder="₪/שעה"
                  style={{ ...styles.input, flex: 1 }}
                  disabled={saving}
                />
                <button onClick={handleSaveEdit} style={styles.saveButton} disabled={saving || !editName.trim()}>
                  שמור
                </button>
                <button onClick={() => setEditId(null)} style={styles.cancelButton} disabled={saving}>
                  ✕
                </button>
              </div>
            ) : (
              <div key={w.id} style={styles.row}>
                <div style={styles.workerInfo}>
                  <span style={styles.name}>{w.full_name}</span>
                  <span style={styles.rate}>{w.job_role === "bartender" ? "ברמן/ית" : w.job_role === "manager" ? "מנהל/ת" : "מלצר/ית"}{w.is_intern ? " · מתלמד/ת" : ""}</span>
                  <span style={styles.rate}>
                    {w.strict_pay != null ? `₪${w.strict_pay}/ש` : "יחסי"}
                  </span>
                </div>
                <div style={styles.actions}>
                  <button onClick={() => openIntern(w)} style={styles.editButton} disabled={saving} title="הוסף התלמדות">
                    +
                  </button>
                  <button onClick={() => openEdit(w)} style={styles.editButton} disabled={saving}>
                    עריכה
                  </button>
                  <button onClick={() => handleDelete(w.id)} style={styles.deleteButton} disabled={saving}>
                    מחק
                  </button>
                </div>
              </div>
            )
          )}
        </div>

        {/* ADD WORKER */}
        <div style={styles.addSection}>
          <div style={styles.addRow}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAdd()}
              placeholder="שם מלא"
              style={{ ...styles.input, flex: 2 }}
              disabled={saving}
            />
            <select value={newRole} onChange={(e) => setNewRole(e.target.value)} style={{ ...styles.input, flex: 1 }} disabled={saving} aria-label="תפקיד עובד">
              <option value="waiter">מלצר/ית</option><option value="bartender">ברמן/ית</option><option value="manager">מנהל/ת</option>
            </select>
            <input
              type="number"
              value={newRate}
              onChange={(e) => setNewRate(e.target.value)}
              placeholder="₪/שעה (אופציונלי)"
              style={{ ...styles.input, flex: 1 }}
              disabled={saving}
            />
          </div>
          <button onClick={handleAdd} style={styles.addButton} disabled={saving || !newName.trim()}>
            {saving ? "…" : "הוסף עובד"}
          </button>
        </div>

      </div>

      {/* START DATE FOR A CHANGED RATE */}
      {rateDate !== null && (
        <div style={styles.overlay}>
          <div style={styles.modal}>
            <h2 style={styles.modalTitle}>מאיזה תאריך התעריף החדש?</h2>
            <p style={styles.modalNote}>
              משמרות לפני התאריך הזה יישארו עם התעריף הקודם.
            </p>
            <input
              type="date"
              value={rateDate}
              onChange={(e) => setRateDate(e.target.value)}
              style={styles.input}
              disabled={saving}
            />
            <div style={styles.modalActions}>
              <button
                onClick={() => saveEdit(rateDate)}
                style={styles.saveButton}
                disabled={saving || !rateDate}
              >
                {saving ? "…" : "שמור"}
              </button>
              <button
                onClick={() => setRateDate(null)}
                style={styles.cancelButton}
                disabled={saving}
              >
                ביטול
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD AN INTERNSHIP SHIFT */}
      {internWorker && (
        <div style={styles.overlay}>
          <div style={styles.modal}>
            <h2 style={styles.modalTitle}>התלמדות — {internWorker.full_name}</h2>
            <p style={styles.modalNote}>
              שעות בלבד, ללא תשלום. יופיע בדוח כשורה עם התאריך והשעות.
            </p>
            <input
              type="date"
              value={internDate}
              onChange={(e) => setInternDate(e.target.value)}
              style={styles.input}
              disabled={saving}
            />
            <input
              type="number"
              value={internHours}
              onChange={(e) => setInternHours(e.target.value)}
              placeholder="שעות"
              style={styles.input}
              disabled={saving}
            />
            <div style={styles.modalActions}>
              <button
                onClick={saveIntern}
                style={styles.saveButton}
                disabled={saving || !internDate || !(Number(internHours) > 0)}
              >
                {saving ? "…" : "שמור"}
              </button>
              <button
                onClick={() => setInternWorker(null)}
                style={styles.cancelButton}
                disabled={saving}
              >
                ביטול
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    backgroundColor: "#6b6d70",
    display: "flex",
    justifyContent: "center",
    alignItems: "flex-start",
    padding: "20px",
    fontFamily: "Arial",
  },
  card: {
    width: "100%",
    maxWidth: "550px",
    backgroundColor: "white",
    padding: "clamp(16px, 5vw, 30px)",
    borderRadius: "16px",
    boxShadow: "0 4px 12px rgba(0,0,0,0.1)",
    marginTop: "20px",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "24px",
  },
  title: { fontSize: "22px", fontWeight: "700", margin: 0 },
  backButton: {
    padding: "8px 12px",
    borderRadius: "8px",
    border: "1px solid #ddd",
    backgroundColor: "white",
    cursor: "pointer",
  },
  pendingSection: {
    marginBottom: "8px",
  },
  pendingTitle: {
    fontSize: "15px",
    fontWeight: "700",
    margin: "0 0 12px",
    color: "#111827",
  },
  pendingRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "10px 0",
    gap: "10px",
    borderBottom: "1px solid #f3f4f6",
  },
  pendingInfo: {
    flex: 1,
    minWidth: 0,
  },
  pendingEmail: {
    fontSize: "13px",
    color: "#374151",
    display: "block",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  pendingActions: {
    display: "flex",
    gap: "8px",
    flexShrink: 0,
  },
  pendingSelect: {
    padding: "6px 8px",
    borderRadius: "8px",
    border: "1px solid #ccc",
    fontSize: "13px",
    maxWidth: "130px",
  },
  approveButton: {
    padding: "6px 14px",
    borderRadius: "8px",
    border: "none",
    backgroundColor: "#111827",
    color: "white",
    cursor: "pointer",
    fontSize: "13px",
    whiteSpace: "nowrap",
  },
  divider: {
    borderTop: "2px solid #e5e7eb",
    margin: "16px 0",
  },
  list: { marginBottom: "24px" },
  empty: { textAlign: "center", color: "#6b7280", padding: "20px 0" },
  row: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "12px 0",
    borderBottom: "1px solid #e5e7eb",
  },
  workerInfo: { display: "flex", flexDirection: "column", gap: "2px" },
  name: { fontSize: "15px" },
  rate: { fontSize: "12px", color: "#6b7280" },
  actions: { display: "flex", gap: "8px" },
  editRow: {
    display: "flex",
    gap: "8px",
    alignItems: "center",
    padding: "10px 0",
    borderBottom: "1px solid #e5e7eb",
  },
  editButton: {
    padding: "6px 12px",
    borderRadius: "8px",
    border: "1px solid #ddd",
    backgroundColor: "white",
    cursor: "pointer",
    fontSize: "13px",
  },
  saveButton: {
    padding: "6px 12px",
    borderRadius: "8px",
    border: "none",
    backgroundColor: "#111827",
    color: "white",
    cursor: "pointer",
    fontSize: "13px",
  },
  cancelButton: {
    padding: "6px 10px",
    borderRadius: "8px",
    border: "1px solid #ddd",
    backgroundColor: "white",
    cursor: "pointer",
    fontSize: "13px",
  },
  deleteButton: {
    padding: "6px 12px",
    borderRadius: "8px",
    border: "none",
    backgroundColor: "#ef4444",
    color: "white",
    cursor: "pointer",
    fontSize: "13px",
  },
  overlay: {
    position: "fixed",
    inset: 0,
    backgroundColor: "rgba(0,0,0,0.45)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    padding: "20px",
  },
  modal: {
    width: "100%",
    maxWidth: "320px",
    backgroundColor: "white",
    padding: "20px",
    borderRadius: "16px",
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },
  modalTitle: { fontSize: "17px", fontWeight: "700", margin: 0 },
  modalNote: { fontSize: "13px", color: "#6b7280", margin: 0, lineHeight: 1.5 },
  modalActions: { display: "flex", gap: "8px" },
  addSection: { display: "flex", flexDirection: "column", gap: "10px" },
  addRow: { display: "flex", gap: "8px" },
  input: {
    padding: "12px",
    borderRadius: "8px",
    border: "1px solid #ccc",
    fontSize: "14px",
    minWidth: 0,
  },
  internToggle: { display: "flex", alignItems: "center", gap: 5, fontSize: 12, whiteSpace: "nowrap" },
  addButton: {
    width: "100%",
    padding: "12px",
    borderRadius: "8px",
    border: "none",
    backgroundColor: "#111827",
    color: "white",
    cursor: "pointer",
    fontSize: "14px",
  },
};

export default ManageWorkers;
