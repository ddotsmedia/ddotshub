using System.Security.Cryptography;
using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.State;
using Ddotshub.Engine.WinGet;
using Serilog;

namespace Ddotshub.Engine.Pipeline;

public sealed record EngineOptions(IWinGet WinGet, IReleaseStatusClient Status, StateStore Store, IReadOnlyDictionary<string, ECDsa> Keys)
{
    public bool Consent { get; init; }
    public bool RequireWindows { get; init; }
    public string? EvidenceOverride { get; init; }
    public Func<DateTimeOffset> Now { get; init; } = () => DateTimeOffset.UtcNow;
    public ILogger Log { get; init; } = Serilog.Log.Logger;
    /// <summary>Reports each pipeline step name as it starts (used by the WinUI client).</summary>
    public IProgress<string>? Progress { get; init; }
}

/// <summary>Runs Review → Preflight → Validate → Install → Confirm → Recover.</summary>
public sealed class PlanRunner(EngineOptions opt)
{
    public static IReadOnlyList<IStep> Steps { get; } = [new ReviewStep(), new PreflightStep(), new ValidateStep(), new InstallStep(), new ConfirmStep(), new RecoverStep()];
    private string Evidence => opt.EvidenceOverride ?? opt.WinGet.Evidence;

    public async Task<RunReport> RunAsync(string signedPlanJson, CancellationToken ct = default)
    {
        await ReconcileAsync(ct);
        var plan = PlanVerifier.Verify(PlanVerifier.Read(signedPlanJson), opt.Keys, opt.Now());
        var ctx = NewContext(plan, signedPlanJson, $"run-{opt.Now():yyyyMMddHHmmss}-{Guid.NewGuid().ToString("N")[..6]}");
        foreach (var i in plan.Items) ctx.Outcomes[i.PackageId] = new ItemOutcome(i);
        await new ReviewStep().RunAsync(ctx, ct); // throws before anything is written if consent is missing
        opt.Store.StartRun(ctx.RunId, plan.PlanId, signedPlanJson, opt.Now());
        foreach (var o in ctx.Outcomes.Values) ctx.Persist(o, StateStore.Pending);
        return await ExecuteAsync(ctx, skipReview: true, ct);
    }

    /// <summary>Re-attempts only failed, unconfirmed and cancelled items; installed/current/blocked/restart_pending are left untouched.</summary>
    public async Task<RunReport> RetryAsync(string runId, CancellationToken ct = default)
    {
        await ReconcileAsync(ct);
        var run = opt.Store.GetRun(runId) ?? throw new InvalidOperationException($"run {runId} not found");
        var plan = PlanVerifier.Verify(PlanVerifier.Read(run.PlanJson), opt.Keys, opt.Now()); // signature + expiry re-checked
        var ctx = NewContext(plan, run.PlanJson, runId);
        var prior = opt.Store.Items(runId).ToDictionary(i => i.PackageId);
        string[] retryable = [ItemStateValues.Failed, ItemStateValues.Unconfirmed, ItemStateValues.Cancelled];
        foreach (var i in plan.Items)
        {
            var o = new ItemOutcome(i);
            if (prior.TryGetValue(i.PackageId, out var p) && !retryable.Contains(p.State)) { o.State = p.State; o.Reason = p.Reason; o.DetectedVersion = p.Version; o.ExitCode = p.ExitCode; }
            ctx.Outcomes[i.PackageId] = o;
        }
        opt.Store.ReopenRun(runId);
        return await ExecuteAsync(ctx, skipReview: false, ct);
    }

    /// <summary>Closes runs interrupted mid-install by re-checking inventory; nothing is re-installed here.</summary>
    public async Task<int> ReconcileAsync(CancellationToken ct = default)
    {
        var runs = opt.Store.UnfinishedRuns();
        if (runs.Count == 0) return 0;
        var inv = await opt.WinGet.ExportAsync(ct);
        foreach (var run in runs)
        {
            foreach (var i in opt.Store.Items(run.Id).Where(i => i.State is StateStore.Installing or StateStore.Pending))
            {
                var version = PlanVersion(run.PlanJson, i.PackageId);
                var have = inv.VersionOf(i.SourceId);
                var (state, reason) = i.State == StateStore.Pending ? (ItemStateValues.Cancelled, "run was interrupted before this item started")
                    : have is not null && version is not null && Versions.Compare(have, version) >= 0 ? (ItemStateValues.Installed, "detected after an interrupted run")
                    : (ItemStateValues.Unconfirmed, "run was interrupted during install; not detected");
                opt.Store.Upsert(i with { State = state, Reason = reason, Version = have, At = opt.Now() });
            }
            opt.Store.FinishRun(run.Id, opt.Now());
        }
        return runs.Count;
    }

    private static string? PlanVersion(string planJson, string packageId)
    {
        try
        {
            var sp = PlanVerifier.Read(planJson);
            var p = System.Text.Json.JsonSerializer.Deserialize(Convert.FromBase64String(sp.Payload), ContractsJson.Default.PlanPayload);
            return p?.Items.FirstOrDefault(i => i.PackageId == packageId)?.Variant.Version;
        }
        catch { return null; }
    }

    private RunContext NewContext(PlanPayload plan, string json, string runId) => new()
    {
        Plan = plan, PlanJson = json, RunId = runId, WinGet = opt.WinGet, Status = opt.Status, Store = opt.Store, Evidence = Evidence,
        Now = opt.Now, Consent = opt.Consent, RequireWindows = opt.RequireWindows, Log = opt.Log,
    };

    private async Task<RunReport> ExecuteAsync(RunContext ctx, bool skipReview, CancellationToken ct)
    {
        var started = opt.Now();
        foreach (var step in Steps)
        {
            if (skipReview && step is ReviewStep) continue;
            if (step is ReviewStep) { ctx.Review.Clear(); foreach (var i in ctx.Plan.Items) ctx.Review.Add(new(i.PackageId, i.Name, i.Variant.SourceId, i.Variant.Version, i.Variant.Scope, i.Variant.Arch, i.LicenceUrl, i.KnownPrompts)); continue; } // retry reuses the original consent
            ctx.Log.Information("step {Step} start", step.Name);
            opt.Progress?.Report(step.Name);
            await step.RunAsync(ctx, ct);
        }
        return new RunReport(ctx.RunId, ctx.Plan.PlanId, started, opt.Now(), ctx.Plan.Items.Select(i => ctx.ToResult(ctx.Outcomes[i.PackageId])).ToList());
    }
}
