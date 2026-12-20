using Microsoft.UI.Xaml.Controls;

namespace Ddotshub.Client.Pages;

public sealed partial class ProgressPage : Page
{
    private readonly CancellationTokenSource _cts = new();
    public ProgressPage(MainWindow w)
    {
        var status = Ui.P("Starting…");
        Content = Ui.Stack(Ui.H("Installing"), new ProgressRing { IsActive = true }, status, Ui.Btn("Cancel after current app", (_, _) => _cts.Cancel()));
        var progress = new Progress<string>(step => status.Text = step switch
        {
            "preflight" => "Checking Windows, WinGet and what is already installed…",
            "validate" => "Confirming every release is still approved…",
            "install" => "Installing apps one at a time…",
            "confirm" => "Confirming the installed versions…",
            _ => "Saving results…",
        });
        Loaded += async (_, _) =>
        {
            try { w.Show(new ResultsPage(w, await w.Session.InstallAsync(progress, _cts.Token))); }
            catch (Exception ex) { status.Text = $"Stopped: {ex.Message}"; }
        };
    }
}
