using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Net;
using System.Text.Json.Nodes;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Fleet;
using Ddotshub.Engine.Reports;
using Ddotshub.Engine.Schedule;
using Ddotshub.Engine.Updates;

namespace Ddotshub.Engine.Api;

/// <summary>Live plan revocation check (technician handover or customer revoke). Throws when unreachable.</summary>
public interface IPlanStatusClient { Task<bool> IsRevokedAsync(string planId, CancellationToken ct = default); }

/// <summary>Set when a handoff code belongs to a technician job: lets this PC upload results to that job only.</summary>
public sealed record JobLink(string JobId, string Token);

public interface IReleaseStatusClient
{
    /// <summary>Throws when the API cannot be reached; callers must then block every item.</summary>
    Task<IReadOnlyList<ReleaseStatus>> GetAsync(IEnumerable<string> variantIds, CancellationToken ct = default);
}

public sealed class DdhApi(HttpClient http) : IReleaseStatusClient, IUpdatesApi, IReportSink, IPlanFactory, IPlanStatusClient, IFleetApi
{
    public static DdhApi Create(string baseUrl) => new(new HttpClient { BaseAddress = SafeBase(baseUrl), Timeout = TimeSpan.FromSeconds(20) });

    /// <summary>Tokens (plan, job, device) only ever travel over HTTPS; plain HTTP is allowed for loopback development servers only.</summary>
    public static Uri SafeBase(string baseUrl)
    {
        if (!Uri.TryCreate(baseUrl.TrimEnd('/') + "/", UriKind.Absolute, out var u) || !string.IsNullOrEmpty(u.UserInfo) || !string.IsNullOrEmpty(u.Query))
            throw new ArgumentException("--api must be an absolute https URL");
        if (u.Scheme == Uri.UriSchemeHttps || (u.Scheme == Uri.UriSchemeHttp && u.IsLoopback)) return u;
        throw new ArgumentException("--api must use https (plain http is allowed only for localhost)");
    }

    public async Task<IReadOnlyList<ReleaseStatus>> GetAsync(IEnumerable<string> variantIds, CancellationToken ct = default)
    {
        var ids = string.Join(",", variantIds.Select(Uri.EscapeDataString));
        var res = await http.GetAsync($"v1/releases/status?ids={ids}", ct);
        res.EnsureSuccessStatusCode();
        return await res.Content.ReadFromJsonAsync(ContractsJson.Default.IReadOnlyListReleaseStatus, ct) ?? [];
    }

    /// <summary>Exchanges a one-time handoff code, then downloads the signed plan. Returns the raw .ddplan JSON.</summary>
    public async Task<string> FetchPlanByCodeAsync(string code, CancellationToken ct = default)
    {
        var res = await http.GetAsync($"v1/handoff/{Uri.EscapeDataString(code.Trim())}", ct);
        if (!res.IsSuccessStatusCode) throw new InvalidOperationException("handoff code is invalid, used or expired; create a fresh plan on the website");
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
        var planId = doc.RootElement.GetProperty("planId").GetString()!;
        var token = doc.RootElement.GetProperty("accessToken").GetString()!;
        Job = doc.RootElement.TryGetProperty("jobId", out var jid) && doc.RootElement.TryGetProperty("jobToken", out var jt) && jid.GetString() is { } j && jt.GetString() is { } t ? new JobLink(j, t) : null;
        using var req = new HttpRequestMessage(HttpMethod.Get, $"v1/plans/{Uri.EscapeDataString(planId)}/signed");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var signed = await http.SendAsync(req, ct);
        signed.EnsureSuccessStatusCode();
        return await signed.Content.ReadAsStringAsync(ct);
    }

    public JobLink? Job { get; private set; }

    public async Task<bool> IsRevokedAsync(string planId, CancellationToken ct = default)
    {
        var res = await http.GetAsync($"v1/plans/{Uri.EscapeDataString(planId)}/revoked", ct);
        if (res.StatusCode == HttpStatusCode.NotFound) return false; // plan from another server instance / offline file; release checks still apply
        res.EnsureSuccessStatusCode();
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
        return doc.RootElement.GetProperty("revoked").GetBoolean();
    }

    /// <summary>Uploads the run report to the technician job this plan came from. No-op for ordinary plans.</summary>
    public async Task<bool> UploadJobResultsAsync(RunReport report, CancellationToken ct = default)
    {
        if (Job is null) return false;
        using var req = new HttpRequestMessage(HttpMethod.Post, $"v1/jobs/{Uri.EscapeDataString(Job.JobId)}/results")
            { Content = JsonContent.Create(report, ContractsJson.Default.RunReport) };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Job.Token);
        var res = await http.SendAsync(req, ct);
        return res.IsSuccessStatusCode;
    }

    public async Task<UpdateCheckRes> CheckUpdatesAsync(UpdateCheckReq req, CancellationToken ct = default)
    {
        var res = await http.PostAsJsonAsync("v1/updates/check", req, ContractsJson.Default.UpdateCheckReq, ct);
        res.EnsureSuccessStatusCode();
        return await res.Content.ReadFromJsonAsync(ContractsJson.Default.UpdateCheckRes, ct) ?? throw new InvalidOperationException("empty update check response");
    }

    public async Task<SignedPlan?> GetClientReleaseAsync(string channel, CancellationToken ct = default)
    {
        var res = await http.GetAsync($"v1/client/latest?channel={Uri.EscapeDataString(channel)}", ct);
        if (res.StatusCode == HttpStatusCode.NotFound) return null;
        res.EnsureSuccessStatusCode();
        return await res.Content.ReadFromJsonAsync(ContractsJson.Default.SignedPlan, ct);
    }

    public async Task SendReportAsync(InstallReport report, CancellationToken ct = default)
    {
        var res = await http.PostAsJsonAsync("v1/reports", report, ContractsJson.Default.InstallReport, ct);
        res.EnsureSuccessStatusCode();
    }

    /// <summary>Creates a fresh signed plan for the given catalogue packages (used for "update selected"). Returns the raw .ddplan JSON.</summary>
    public async Task<string> CreatePlanAsync(IEnumerable<string> packageIds, CancellationToken ct = default)
    {
        var body = new JsonObject { ["clientRequestId"] = Guid.NewGuid().ToString(), ["packageIds"] = new JsonArray(packageIds.Select(p => (JsonNode)JsonValue.Create(p)!).ToArray()) };
        var res = await http.PostAsync("v1/plans", new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json"), ct);
        if (!res.IsSuccessStatusCode) throw new InvalidOperationException($"could not create an update plan ({(int)res.StatusCode}); the release may have been withdrawn");
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(ct));
        var planId = doc.RootElement.GetProperty("planId").GetString()!;
        var token = doc.RootElement.GetProperty("accessToken").GetString()!;
        using var req = new HttpRequestMessage(HttpMethod.Get, $"v1/plans/{Uri.EscapeDataString(planId)}/signed");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var signed = await http.SendAsync(req, ct);
        signed.EnsureSuccessStatusCode();
        return await signed.Content.ReadAsStringAsync(ct);
    }

    public async Task<EnrollRes> EnrollAsync(EnrollReq req, CancellationToken ct = default)
    {
        var res = await http.PostAsJsonAsync("v1/fleet/enroll", req, ContractsJson.Default.EnrollReq, ct);
        if (!res.IsSuccessStatusCode) throw new InvalidOperationException($"enrollment refused ({(int)res.StatusCode}): token invalid, used up or expired, or no free seats");
        return await res.Content.ReadFromJsonAsync(ContractsJson.Default.EnrollRes, ct) ?? throw new InvalidOperationException("empty enrollment response");
    }

    public async Task<string> RotateAsync(string deviceToken, CancellationToken ct = default)
    {
        using var req = Device(HttpMethod.Post, "v1/fleet/device/rotate", deviceToken);
        req.Content = new StringContent("{}", System.Text.Encoding.UTF8, "application/json");
        var res = await http.SendAsync(req, ct);
        res.EnsureSuccessStatusCode();
        return (await res.Content.ReadFromJsonAsync(ContractsJson.Default.RotateRes, ct))?.DeviceToken ?? throw new InvalidOperationException("empty rotation response");
    }

    public async Task<FleetDesired> DesiredAsync(string deviceToken, CancellationToken ct = default)
    {
        using var req = Device(HttpMethod.Get, "v1/fleet/device/desired", deviceToken);
        var res = await http.SendAsync(req, ct);
        res.EnsureSuccessStatusCode();
        return await res.Content.ReadFromJsonAsync(ContractsJson.Default.FleetDesired, ct) ?? throw new InvalidOperationException("empty desired state");
    }

    public async Task ReportAsync(string deviceToken, DeviceReport report, CancellationToken ct = default)
    {
        using var req = Device(HttpMethod.Post, "v1/fleet/device/report", deviceToken);
        req.Content = JsonContent.Create(report, ContractsJson.Default.DeviceReport);
        (await http.SendAsync(req, ct)).EnsureSuccessStatusCode();
    }

    public async Task<string> DevicePlanAsync(string deviceToken, CancellationToken ct = default)
    {
        using var req = Device(HttpMethod.Post, "v1/fleet/device/plan", deviceToken);
        req.Content = new StringContent("{}", System.Text.Encoding.UTF8, "application/json");
        var res = await http.SendAsync(req, ct);
        res.EnsureSuccessStatusCode();
        return await res.Content.ReadAsStringAsync(ct);
    }

    private static HttpRequestMessage Device(HttpMethod m, string path, string token)
    {
        var req = new HttpRequestMessage(m, path);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return req;
    }
}
