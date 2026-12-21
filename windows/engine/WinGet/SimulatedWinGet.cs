namespace Ddotshub.Engine.WinGet;

/// <summary>Scripted WinGet for tests and dry runs. Every result it produces is labelled "simulated".</summary>
public sealed class SimulatedWinGet : IWinGet
{
    public string Evidence => "simulated";
    public Dictionary<string, string> Installed { get; } = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>"id@version" pairs present in the simulated source. Null = everything except ids starting with "Ddotshub.Unavailable".</summary>
    public HashSet<string>? Available { get; set; }
    /// <summary>Per-id scripted install: exit code and whether the package then appears in inventory (and at which version).</summary>
    public Dictionary<string, (int ExitCode, string? ResultingVersion)> Outcomes { get; } = new(StringComparer.OrdinalIgnoreCase);
    public List<string> InstallCalls { get; } = [];
    public bool Missing { get; set; }

    public Task<string?> VersionAsync(CancellationToken ct = default) => Task.FromResult(Missing ? null : "v1.12.0-simulated");
    public Task<Inventory> ExportAsync(CancellationToken ct = default) => Task.FromResult(new Inventory(new Dictionary<string, string>(Installed, StringComparer.OrdinalIgnoreCase)));

    public Task<ShowResult> ShowAsync(string id, string version, CancellationToken ct = default)
    {
        var found = Available?.Contains($"{id}@{version}") ?? !id.StartsWith("Ddotshub.Unavailable", StringComparison.OrdinalIgnoreCase);
        return Task.FromResult(new ShowResult(found, found ? 0 : ReturnCodes.NoManifestFound));
    }

    public Task<int> InstallAsync(string id, string version, string scope, CancellationToken ct = default)
    {
        InstallCalls.Add(id);
        var (code, resulting) = Outcomes.TryGetValue(id, out var o) ? o : (0, version);
        if (resulting is not null) Installed[id] = resulting;
        return Task.FromResult(code);
    }
}
