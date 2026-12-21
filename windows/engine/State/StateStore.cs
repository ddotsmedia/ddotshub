using Microsoft.Data.Sqlite;

namespace Ddotshub.Engine.State;

public sealed record StoredItem(string RunId, string PackageId, string SourceId, string State, string? Version, int? ExitCode, string Reason, string Evidence, DateTimeOffset At);
public sealed record StoredRun(string Id, string PlanId, string PlanJson, DateTimeOffset StartedAt, DateTimeOffset? FinishedAt);

/// <summary>Per-item run state in SQLite (%LOCALAPPDATA%\ddotshub\state.db). Written before and after every install.</summary>
public sealed class StateStore : IDisposable
{
    /// <summary>Internal state written just before an install starts; never reported, reconciled on next start.</summary>
    public const string Installing = "installing";
    public const string Pending = "pending";
    private readonly SqliteConnection _c;

    public StateStore(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        _c = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Pooling = false }.ToString());
        _c.Open();
        Exec("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, plan_id TEXT, started_at TEXT, finished_at TEXT, plan_json TEXT);
            CREATE TABLE IF NOT EXISTS items(run_id TEXT, package_id TEXT, source_id TEXT, state TEXT, version TEXT, exit_code INT, reason TEXT, evidence TEXT, at TEXT, PRIMARY KEY(run_id, package_id));
            CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            """);
    }

    public static string DefaultPath() => Path.Combine(DataDir(), "state.db");
    public static string DataDir() => Environment.GetEnvironmentVariable("DDH_HOME") is { Length: > 0 } h ? h
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ddotshub");

    public void StartRun(string id, string planId, string planJson, DateTimeOffset at) =>
        Exec("INSERT INTO runs(id, plan_id, started_at, plan_json) VALUES ($id, $p, $s, $j)", ("$id", id), ("$p", planId), ("$s", at.ToString("O")), ("$j", planJson));
    public void FinishRun(string id, DateTimeOffset at) => Exec("UPDATE runs SET finished_at = $f WHERE id = $id", ("$f", at.ToString("O")), ("$id", id));
    public void ReopenRun(string id) => Exec("UPDATE runs SET finished_at = NULL WHERE id = $id", ("$id", id));

    public void Upsert(StoredItem i) => Exec("""
        INSERT INTO items(run_id, package_id, source_id, state, version, exit_code, reason, evidence, at) VALUES ($r, $p, $s, $st, $v, $e, $re, $ev, $at)
        ON CONFLICT(run_id, package_id) DO UPDATE SET state = excluded.state, version = excluded.version, exit_code = excluded.exit_code, reason = excluded.reason, evidence = excluded.evidence, at = excluded.at
        """, ("$r", i.RunId), ("$p", i.PackageId), ("$s", i.SourceId), ("$st", i.State), ("$v", i.Version), ("$e", i.ExitCode), ("$re", i.Reason), ("$ev", i.Evidence), ("$at", i.At.ToString("O")));

    public string? GetSetting(string key)
    {
        using var cmd = Cmd("SELECT value FROM settings WHERE key = $k", ("$k", key));
        return cmd.ExecuteScalar() as string;
    }
    public void SetSetting(string key, string value) =>
        Exec("INSERT INTO settings(key, value) VALUES ($k, $v) ON CONFLICT(key) DO UPDATE SET value = excluded.value", ("$k", key), ("$v", value));
    public bool ReportsOptIn { get => GetSetting(Reports.InstallReports.OptInKey) == "on"; set => SetSetting(Reports.InstallReports.OptInKey, value ? "on" : "off"); }

    public StoredRun? GetRun(string id) => Runs("SELECT id, plan_id, plan_json, started_at, finished_at FROM runs WHERE id = $id", ("$id", id)).FirstOrDefault();
    public IReadOnlyList<StoredRun> UnfinishedRuns() => Runs("SELECT id, plan_id, plan_json, started_at, finished_at FROM runs WHERE finished_at IS NULL");

    public IReadOnlyList<StoredItem> Items(string runId)
    {
        using var cmd = Cmd("SELECT run_id, package_id, source_id, state, version, exit_code, reason, evidence, at FROM items WHERE run_id = $r ORDER BY rowid", ("$r", runId));
        using var rd = cmd.ExecuteReader();
        var list = new List<StoredItem>();
        while (rd.Read())
            list.Add(new(rd.GetString(0), rd.GetString(1), rd.GetString(2), rd.GetString(3), rd.IsDBNull(4) ? null : rd.GetString(4),
                rd.IsDBNull(5) ? null : rd.GetInt32(5), rd.GetString(6), rd.GetString(7), DateTimeOffset.Parse(rd.GetString(8), System.Globalization.CultureInfo.InvariantCulture)));
        return list;
    }

    private List<StoredRun> Runs(string q, params (string, object?)[] ps)
    {
        using var cmd = Cmd(q, ps);
        using var rd = cmd.ExecuteReader();
        var list = new List<StoredRun>();
        while (rd.Read())
            list.Add(new(rd.GetString(0), rd.GetString(1), rd.GetString(2), DateTimeOffset.Parse(rd.GetString(3), System.Globalization.CultureInfo.InvariantCulture),
                rd.IsDBNull(4) ? null : DateTimeOffset.Parse(rd.GetString(4), System.Globalization.CultureInfo.InvariantCulture)));
        return list;
    }

    private SqliteCommand Cmd(string q, params (string, object?)[] ps)
    {
        var cmd = _c.CreateCommand();
        cmd.CommandText = q;
        foreach (var (k, v) in ps) cmd.Parameters.AddWithValue(k, v ?? DBNull.Value);
        return cmd;
    }
    private void Exec(string q, params (string, object?)[] ps) { using var c = Cmd(q, ps); c.ExecuteNonQuery(); }
    public void Dispose() => _c.Dispose();
}
