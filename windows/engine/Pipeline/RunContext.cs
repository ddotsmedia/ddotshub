using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.State;
using Ddotshub.Engine.WinGet;
using Serilog;

namespace Ddotshub.Engine.Pipeline;

public sealed class ItemOutcome(PlanItem item)
{
    public PlanItem Item { get; } = item;
    public string? State { get; set; }            // null until decided; ItemStateValues afterwards
    public string? DetectedVersion { get; set; }
    public int? ExitCode { get; set; }
    public string Reason { get; set; } = "";
    public bool AwaitingConfirm { get; set; }
    public bool Decided => State is not null;
    public void Decide(string state, string reason, string? version = null, int? exit = null) { State = state; Reason = reason; DetectedVersion = version ?? DetectedVersion; ExitCode = exit ?? ExitCode; AwaitingConfirm = false; }
}

public sealed record ReviewItem(string PackageId, string Name, string SourceId, string Version, string Scope, string Arch, string? LicenceUrl, IReadOnlyList<string> KnownPrompts);

public sealed class RunContext
{
    public required PlanPayload Plan { get; init; }
    public required string PlanJson { get; init; }
    public required string RunId { get; init; }
    public required IWinGet WinGet { get; init; }
    public required IReleaseStatusClient Status { get; init; }
    public required StateStore Store { get; init; }
    public required string Evidence { get; init; }
    public Func<DateTimeOffset> Now { get; init; } = () => DateTimeOffset.UtcNow;
    public bool Consent { get; init; }
    public bool RequireWindows { get; init; }
    public ILogger Log { get; init; } = Serilog.Log.Logger;
    public List<ReviewItem> Review { get; } = [];
    public Inventory Inventory { get; set; } = Inventory.Empty;
    public Dictionary<string, ItemOutcome> Outcomes { get; } = new();
    public IEnumerable<ItemOutcome> Open => Outcomes.Values.Where(o => !o.Decided && !o.AwaitingConfirm);

    public void Persist(ItemOutcome o, string? state = null) => Store.Upsert(new StoredItem(RunId, o.Item.PackageId, o.Item.Variant.SourceId,
        state ?? o.State ?? StateStore.Pending, o.DetectedVersion, o.ExitCode, o.Reason, Evidence, Now()));

    public ItemResult ToResult(ItemOutcome o) => new(o.Item.PackageId, o.Item.Variant.SourceId, o.State ?? ItemStateValues.Unconfirmed,
        o.DetectedVersion, o.ExitCode, o.Reason, Evidence, Now());
}

public interface IStep { string Name { get; } Task RunAsync(RunContext ctx, CancellationToken ct); }

public sealed class ConsentRequired() : Exception("explicit consent is required before installing (re-run with --yes after reviewing)");
