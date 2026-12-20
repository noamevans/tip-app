import { useState } from "react";
import { getWorkerReport } from "./api";
import { downloadWorkerReportPdf } from "./utils/pdf";
import { downloadWorkerReportExcel } from "./utils/excel";

const fmtDate = (d) => d.slice(8) + '/' + d.slice(5, 7)

function ReportTable({ report }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={styles.table}>
        <thead>
          <tr>
            <th style={styles.th}>תאריך</th>
            <th style={styles.th}>שעות</th>
            <th style={styles.th}>תעריף</th>
            <th style={styles.th}>סה"כ שולם</th>
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row, i) => (
            <tr key={i} style={{ backgroundColor: i % 2 === 0 ? "#ffffff" : "#f3f4f6" }}>
              <td style={styles.td}>{fmtDate(row.shift_date)}</td>
              <td style={styles.td}>{row.hours.toFixed(2)}</td>
              {row.kind === 'internship' ? (
                <td style={styles.td} colSpan={2}>התלמדות</td>
              ) : (
                <>
                  <td style={styles.td}>{Math.round(row.rate)}</td>
                  <td style={styles.td}>{Math.round(row.total_paid)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr style={{ backgroundColor: "#111827", color: "white" }}>
            <td style={styles.tfoot} colSpan={2}>סה"כ</td>
            <td style={styles.tfoot}></td>
            <td style={styles.tfoot}>{Math.round(report.total_paid)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function CreateDoc({ onBack, workers = [], workersLoading = false, profile }) {
  const isWorker = profile?.role === 'worker'
  const [worker, setWorker] = useState(isWorker ? (profile?.worker_id ?? '') : '')
  const [fromDate, setFromDate] = useState("");
  const [untilDate, setUntilDate] = useState("");
  const [loading, setLoading] = useState(false);
  const [reports, setReports] = useState(null);

  const handleGenerate = async () => {
    if (!worker || !fromDate || !untilDate) {
      alert("נא למלא את כל השדות");
      return;
    }
    if (new Date(fromDate) > new Date(untilDate)) {
      alert("תאריך ההתחלה לא יכול להיות אחרי תאריך הסיום");
      return;
    }
    setLoading(true);
    setReports(null);
    try {
      // ponytail: one request per worker instead of a bulk endpoint. Fine at
      // tens of workers; add worker_id=all to GET /shifts/report if it drags.
      const ids = worker === 'all' ? workers.map((w) => w.id) : [worker];
      const data = await Promise.all(ids.map((id) => getWorkerReport(id, fromDate, untilDate)));
      setReports(data.filter((r) => r.rows.length > 0));
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  const workerName = workers.find((w) => w.id === worker)?.full_name ?? '';

  return (
    <div style={styles.page}>
      <div style={styles.card}>

        <div style={styles.header}>
          <h1 style={styles.title}>דוח לענת</h1>
          <button onClick={onBack} style={styles.backButton}>חזור →</button>
        </div>

        <label style={styles.label}>עובד:</label>
        {isWorker ? (
          <p style={styles.lockedWorker}>{workerName || '…'}</p>
        ) : (
          <select
            value={worker}
            onChange={(e) => setWorker(e.target.value)}
            style={styles.input}
            disabled={workersLoading}
          >
            <option value="">{workersLoading ? "טוען…" : "בחר עובד"}</option>
            <option value="all">כולם</option>
            {workers.map((w) => (
              <option key={w.id} value={w.id}>{w.full_name}</option>
            ))}
          </select>
        )}

        <label style={styles.label}>מתאריך:</label>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          style={styles.input}
        />

        <label style={styles.label}>עד תאריך:</label>
        <input
          type="date"
          value={untilDate}
          onChange={(e) => setUntilDate(e.target.value)}
          style={styles.input}
        />

        <button onClick={handleGenerate} style={styles.button} disabled={loading}>
          {loading ? "יוצר…" : "צור דוח"}
        </button>

        {reports && (
          <div style={styles.results}>
            {reports.length === 0 ? (
              <p style={styles.empty}>לא נמצאו משמרות בטווח התאריכים שנבחר.</p>
            ) : (
              <>
                {reports.map((r) => (
                  <div key={r.worker_id} style={styles.section}>
                    <h2 style={styles.sectionTitle}>{r.full_name}</h2>
                    <ReportTable report={r} />
                  </div>
                ))}
                <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
                  <button
                    style={styles.exportButton}
                    onClick={() => downloadWorkerReportPdf(reports, fromDate, untilDate)}
                  >
                    הורד PDF
                  </button>
                  <button
                    style={styles.exportButton}
                    onClick={() => downloadWorkerReportExcel(reports, fromDate, untilDate)}
                  >
                    הורד Excel
                  </button>
                </div>
              </>
            )}
          </div>
        )}

      </div>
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
    maxWidth: "700px",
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

  backButton: {
    padding: "8px 12px",
    borderRadius: "8px",
    border: "1px solid #ddd",
    backgroundColor: "white",
    cursor: "pointer",
  },

  title: {
    fontSize: "22px",
    fontWeight: "700",
    margin: 0,
  },

  label: {
    display: "block",
    marginTop: "12px",
    marginBottom: "6px",
    fontWeight: "bold",
  },

  input: {
    width: "100%",
    padding: "12px",
    borderRadius: "8px",
    border: "1px solid #ccc",
    fontSize: "14px",
  },

  lockedWorker: {
    padding: "12px",
    borderRadius: "8px",
    border: "1px solid #e5e7eb",
    backgroundColor: "#f9fafb",
    fontSize: "14px",
    margin: 0,
    color: "#374151",
  },

  button: {
    width: "100%",
    marginTop: "20px",
    padding: "14px",
    borderRadius: "10px",
    border: "none",
    backgroundColor: "#111827",
    color: "white",
    fontSize: "16px",
    cursor: "pointer",
  },

  exportButton: {
    flex: 1,
    padding: "14px",
    borderRadius: "10px",
    border: "none",
    backgroundColor: "#111827",
    color: "white",
    fontSize: "16px",
    cursor: "pointer",
  },

  results: {
    marginTop: "28px",
  },

  section: {
    marginBottom: "28px",
  },

  sectionTitle: {
    fontSize: "17px",
    fontWeight: "700",
    margin: "0 0 10px",
  },

  empty: {
    textAlign: "center",
    color: "#6b7280",
    padding: "20px 0",
  },

  table: {
    width: "100%",
    borderCollapse: "collapse",
  },

  th: {
    padding: "clamp(8px, 2vw, 12px)",
    backgroundColor: "#111827",
    color: "white",
    fontSize: "14px",
    textAlign: "center",
    whiteSpace: "nowrap",
  },

  td: {
    padding: "clamp(8px, 2vw, 12px)",
    borderBottom: "1px solid #e5e7eb",
    textAlign: "center",
    whiteSpace: "nowrap",
  },

  tfoot: {
    padding: "12px",
    textAlign: "center",
    fontWeight: "bold",
  },
};

export default CreateDoc;
