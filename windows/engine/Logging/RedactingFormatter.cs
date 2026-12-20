using System.Text.RegularExpressions;
using Serilog;
using Serilog.Events;
using Serilog.Formatting;
using Serilog.Formatting.Display;

namespace Ddotshub.Engine.Logging;

/// <summary>Strips the user profile path, user name and bearer/plan tokens from every log line before it is written.</summary>
public sealed partial class RedactingFormatter(string template = "{Timestamp:O} [{Level:u3}] {Message:lj}{NewLine}{Exception}") : ITextFormatter
{
    private readonly MessageTemplateTextFormatter _inner = new(template);
    [GeneratedRegex(@"(Bearer\s+|[?&]t=|""accessToken""\s*:\s*"")[A-Za-z0-9_\-]{16,}", RegexOptions.IgnoreCase)] private static partial Regex Token();

    public static string Redact(string s)
    {
        var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (profile.Length > 3) s = s.Replace(profile, "%USERPROFILE%", StringComparison.OrdinalIgnoreCase);
        var user = Environment.UserName;
        if (user.Length > 2) s = Regex.Replace(s, $@"\b{Regex.Escape(user)}\b", "%USERNAME%", RegexOptions.IgnoreCase);
        return Token().Replace(s, m => m.Groups[1].Value + "[redacted]");
    }

    public void Format(LogEvent logEvent, TextWriter output)
    {
        using var sw = new StringWriter();
        _inner.Format(logEvent, sw);
        output.Write(Redact(sw.ToString()));
    }

    public static ILogger Create(string dir) => new LoggerConfiguration().MinimumLevel.Information()
        .WriteTo.File(new RedactingFormatter(), Path.Combine(dir, "logs", "engine-.log"), rollingInterval: RollingInterval.Day, retainedFileCountLimit: 14)
        .CreateLogger();
}
