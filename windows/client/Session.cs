using Ddotshub.Engine.Api;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Crypto;
using Ddotshub.Engine.Pipeline;
using Ddotshub.Engine.State;
using Ddotshub.Engine.WinGet;

namespace Ddotshub.Client;

public sealed class Session
{
    public string? LaunchArg { get; set; }
    public string Api { get; set; } = Environment.GetEnvironmentVariable("DDH_API") ?? "http://127.0.0.1:3411";
    public string? PlanJson { get; private set; }
    public PlanPayload? Plan { get; private set; }

    public async Task LoadAsync(string? file, string? code)
    {
        PlanJson = file is not null ? await File.ReadAllTextAsync(file) : await DdhApi.Create(Api).FetchPlanByCodeAsync(code!);
        Plan = PlanVerifier.Verify(PlanVerifier.Read(PlanJson), KeyStore.Embedded(), DateTimeOffset.UtcNow); // reject before showing anything
    }

    public async Task<RunReport> InstallAsync(IProgress<string> progress, CancellationToken ct)
    {
        using var store = new StateStore(StateStore.DefaultPath());
        var runner = new PlanRunner(new EngineOptions(new WinGetCli(), DdhApi.Create(Api), store, KeyStore.Embedded()) { Consent = true, RequireWindows = true, Progress = progress });
        return await runner.RunAsync(PlanJson!, ct);
    }
}
