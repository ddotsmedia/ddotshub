using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.State;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Engine.Pipeline;

/// <summary>1 Review: resolve exact id, version, arch, scope, licence and prompts; require explicit consent.</summary>
public sealed class ReviewStep : IStep
{
    public string Name => "review";
    public Task RunAsync(RunContext ctx, CancellationToken ct)
    {
        foreach (var i in ctx.Plan.Items)
            ctx.Review.Add(new(i.PackageId, i.Name, i.Variant.SourceId, i.Variant.Version, i.Variant.Scope, i.Variant.Arch, i.LicenceUrl, i.KnownPrompts));
        if (!ctx.Consent) throw new ConsentRequired();
        return Task.CompletedTask;
    }
}

/// <summary>2 Preflight: OS, WinGet presence, free disk, current inventory. Never downgrades.</summary>
public sealed class PreflightStep : IStep
{
    public const long MinFreeBytes = 1L << 30;
    public string Name => "preflight";
    public async Task RunAsync(RunContext ctx, CancellationToken ct)
    {
        string? block = null;
        if (ctx.RequireWindows && !(OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000) && System.Runtime.InteropServices.RuntimeInformation.OSArchitecture == System.Runtime.InteropServices.Architecture.X64))
            block = "unsupported OS: Windows 11 x64 is required";
        else if (await ctx.WinGet.VersionAsync(ct) is null)
            block = "WinGet is missing: install or repair 'App Installer' from the Microsoft Store (https://aka.ms/getwinget), then retry";
        else if (ctx.RequireWindows && FreeBytes() is { } free && free < MinFreeBytes)
            block = $"less than 1 GB free on the system drive ({free / (1 << 20)} MB)";
        if (block is not null) { foreach (var o in ctx.Open) o.Decide(ItemStateValues.Blocked, block); return; }
        ctx.Inventory = await ctx.WinGet.ExportAsync(ct);
    }
    private static long? FreeBytes()
    {
        try { return new DriveInfo(Path.GetPathRoot(Environment.SystemDirectory) ?? "C:\\").AvailableFreeSpace; } catch { return null; }
    }
}

/// <summary>3 Validate: approval, expiry, arch, live withdrawal status, exact version present in the source.</summary>
public sealed class ValidateStep : IStep
{
    public string Name => "validate";
    public async Task RunAsync(RunContext ctx, CancellationToken ct)
    {
        foreach (var o in ctx.Open.ToList())
        {
            var v = o.Item.Variant;
            if (v.Approval != ApprovalStateValues.Approved) o.Decide(ItemStateValues.Blocked, $"release is {v.Approval}, not approved");
            else if (v.ApprovalExpiresAt is { } e && e <= ctx.Now()) o.Decide(ItemStateValues.Blocked, "approval expired");
            else if (v.Arch != ArchValues.X64) o.Decide(ItemStateValues.Blocked, "only x64 is supported");
        }
        var open = ctx.Open.ToList();
        if (open.Count == 0) return;
        if (ctx.Status is Api.IPlanStatusClient plans)
        {
            bool revoked;
            try { revoked = await plans.IsRevokedAsync(ctx.Plan.PlanId, ct); }
            catch (Exception ex) when (ex is not OperationCanceledException) { revoked = true; } // fail closed, like release status
            if (revoked) { foreach (var o in open) o.Decide(ItemStateValues.Blocked, "plan revoked (handed over or access withdrawn) or status unreachable"); return; }
        }
        IReadOnlyList<ReleaseStatus> statuses;
        try { statuses = await ctx.Status.GetAsync(open.Select(o => o.Item.Variant.Id), ct); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            foreach (var o in open) o.Decide(ItemStateValues.Blocked, "cannot confirm withdrawal status (service unreachable)");
            return;
        }
        var byVariant = statuses.Where(s => s.VariantId is not null).ToDictionary(s => s.VariantId!, StringComparer.OrdinalIgnoreCase);
        foreach (var o in open)
        {
            var st = byVariant.TryGetValue(o.Item.Variant.Id, out var s) ? s.Approval : "unknown";
            if (st != ApprovalStateValues.Approved) { o.Decide(ItemStateValues.Blocked, st == "unknown" ? "release unknown to the service" : $"release {st} by ddotshub"); continue; }
            var show = await ctx.WinGet.ShowAsync(o.Item.Variant.SourceId, o.Item.Variant.Version, ct);
            if (!show.Found) o.Decide(ItemStateValues.Blocked, "approved version unavailable in the WinGet source", exit: show.ExitCode);
        }
    }
}

/// <summary>4 Install: one at a time, exact id + version + scope; state persisted before and after each install.</summary>
public sealed class InstallStep : IStep
{
    public string Name => "install";
    public async Task RunAsync(RunContext ctx, CancellationToken ct)
    {
        foreach (var o in ctx.Open.ToList())
        {
            var v = o.Item.Variant;
            var have = ctx.Inventory.VersionOf(v.SourceId);
            if (have is not null && Versions.Compare(have, v.Version) == 0) { o.Decide(ItemStateValues.Current, "already at the approved version", have); ctx.Persist(o); continue; }
            if (have is not null && Versions.Compare(have, v.Version) > 0) { o.Decide(ItemStateValues.Current, $"newer version {have} installed; never downgrade", have); ctx.Persist(o); continue; }
            ct.ThrowIfCancellationRequested();
            ctx.Persist(o, StateStore.Installing);
            int code;
            try { code = await ctx.WinGet.InstallAsync(v.SourceId, v.Version, v.Scope, ct); }
            catch (OperationCanceledException) { o.Decide(ItemStateValues.Cancelled, "cancelled"); ctx.Persist(o); throw; }
            o.ExitCode = code;
            switch (code)
            {
                case 0: o.AwaitingConfirm = true; o.Reason = "installer reported success"; break;
                case ReturnCodes.RebootRequiredToFinish or ReturnCodes.RebootInitiated: o.Decide(ItemStateValues.RestartPending, "restart the PC to finish installation (ddotshub never forces a restart)"); break;
                case ReturnCodes.InstallCancelledByUser or ReturnCodes.CtrlSignalReceived: o.Decide(ItemStateValues.Cancelled, "installation cancelled"); break;
                case ReturnCodes.InstallDowngrade: o.Decide(ItemStateValues.Current, "a higher version is already installed; never downgrade"); break;
                default: o.Decide(ItemStateValues.Failed, ReturnCodes.Describe(code)); break;
            }
            ctx.Persist(o, o.AwaitingConfirm ? StateStore.Installing : null);
        }
    }
}

/// <summary>5 Confirm: re-export inventory; success means the expected version is detected on the device.</summary>
public sealed class ConfirmStep : IStep
{
    public string Name => "confirm";
    public async Task RunAsync(RunContext ctx, CancellationToken ct)
    {
        var awaiting = ctx.Outcomes.Values.Where(o => o.AwaitingConfirm).ToList();
        if (awaiting.Count == 0) return;
        ctx.Inventory = await ctx.WinGet.ExportAsync(ct);
        foreach (var o in awaiting)
        {
            var have = ctx.Inventory.VersionOf(o.Item.Variant.SourceId);
            if (have is not null && Versions.Compare(have, o.Item.Variant.Version) >= 0) o.Decide(ItemStateValues.Installed, "installed and detected", have);
            else o.Decide(ItemStateValues.Unconfirmed, "installer reported success but the package was not detected", have);
        }
    }
}

/// <summary>6 Recover: persist every final state and close the run. No rollback claims.</summary>
public sealed class RecoverStep : IStep
{
    public string Name => "recover";
    public Task RunAsync(RunContext ctx, CancellationToken ct)
    {
        foreach (var o in ctx.Outcomes.Values)
        {
            if (!o.Decided) o.Decide(ItemStateValues.Unconfirmed, "run ended before this item was decided");
            ctx.Persist(o);
        }
        ctx.Store.FinishRun(ctx.RunId, ctx.Now());
        return Task.CompletedTask;
    }
}
