using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Ddotshub.Engine.Contracts;

namespace Ddotshub.Engine.Api;

public interface IReleaseStatusClient
{
    /// <summary>Throws when the API cannot be reached; callers must then block every item.</summary>
    Task<IReadOnlyList<ReleaseStatus>> GetAsync(IEnumerable<string> variantIds, CancellationToken ct = default);
}

public sealed class DdhApi(HttpClient http) : IReleaseStatusClient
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
}
