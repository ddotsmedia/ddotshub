using Ddotshub.Engine.Contracts;

namespace Ddotshub.Engine.Reports;

public interface IReportSink { Task SendReportAsync(InstallReport report, CancellationToken ct = default); }

/// <summary>Opt-in anonymous result reporting (plan §4 Privacy): package id, version, state and error code only.</summary>
public static class InstallReports
{
    public const string OptInKey = "reports.optin";

    /// <summary>Drops run id, plan id, source id, reasons and timestamps. Null when there is nothing to send.</summary>
    public static InstallReport? From(RunReport run, string clientVersion)
    {
        var items = run.Items.Take(50).Select(i => new ReportItem(i.PackageId, i.DetectedVersion is { Length: <= 64 } v ? v : null, i.State, i.ExitCode)).ToList();
        if (items.Count == 0) return null;
        var evidence = run.Items.Select(i => i.Evidence).Distinct().Count() == 1 ? run.Items[0].Evidence : EvidenceValues.Simulated; // mixed never claims live
        return new InstallReport(clientVersion, evidence, items);
    }

    /// <summary>Sends only when the user opted in. Failures are swallowed: reporting must never affect an install.</summary>
    public static async Task<bool> SendIfOptedInAsync(bool optedIn, IReportSink sink, RunReport run, string clientVersion, CancellationToken ct = default)
    {
        if (!optedIn || From(run, clientVersion) is not { } r) return false;
        try { await sink.SendReportAsync(r, ct); return true; }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { Serilog.Log.Warning("install report not sent: {Type}", e.GetType().Name); return false; }
    }
}
