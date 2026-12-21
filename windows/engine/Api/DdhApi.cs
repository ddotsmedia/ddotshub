using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Net;
using System.Text.Json.Nodes;
using Ddotshub.Engine.Contracts;
using Ddotshub.Engine.Reports;
using Ddotshub.Engine.Schedule;
using Ddotshub.Engine.Updates;

namespace Ddotshub.Engine.Api;

public interface IReleaseStatusClient
{
    /// <summary>Throws when the API cannot be reached; callers must then block every item.</summary>
    Task<IReadOnlyList<ReleaseStatus>> GetAsync(IEnumerable<string> variantIds, CancellationToken ct = default);
}

public sealed class DdhApi(HttpClient http) : IReleaseStatusClient, IUpdatesApi, IReportSink, IPlanFactory
{
    public static DdhApi Create(string baseUrl) => new(new HttpClient { BaseAddress = new Uri(baseUrl.TrimEnd('/') + "/"), Timeout = TimeSpan.FromSeconds(20) });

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
        using var req = new HttpRequestMessage(HttpMethod.Get, $"v1/plans/{Uri.EscapeDataString(planId)}/signed");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var signed = await http.SendAsync(req, ct);
        signed.EnsureSuccessStatusCode();
        return await signed.Content.ReadAsStringAsync(ct);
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
}
