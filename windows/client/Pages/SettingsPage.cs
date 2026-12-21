using Microsoft.UI.Xaml.Controls;

namespace Ddotshub.Client.Pages;

/// <summary>Anonymous result reporting (off by default), update channel and the manual ddotshub update check.</summary>
public sealed partial class SettingsPage : Page
{
    public SettingsPage(MainWindow w)
    {
        var reports = new ToggleSwitch { Header = "Send anonymous install results (package id, version, result and error code only)", IsOn = w.Session.ReportsOptIn };
        reports.Toggled += (_, _) => w.Session.ReportsOptIn = reports.IsOn;
        var channel = new ComboBox { Header = "Update channel", ItemsSource = new[] { "beta", "stable" }, SelectedItem = w.Session.Channel, Width = 220 };
        channel.SelectionChanged += (_, _) => w.Session.Channel = (string)channel.SelectedItem;
        var info = new InfoBar { IsOpen = false, IsClosable = true };
        var download = Ui.Btn("Download and verify", (_, _) => { });
        download.Visibility = Microsoft.UI.Xaml.Visibility.Collapsed;
        Ddotshub.Engine.Contracts.ClientReleasePayload? latest = null;
        void Show(InfoBarSeverity sev, string title, string msg) { info.Severity = sev; info.Title = title; info.Message = msg; info.IsOpen = true; }
        download.Click += async (_, _) =>
        {
            try
            {
                download.IsEnabled = false;
                var path = await w.Session.DownloadClientAsync(latest!);
                Show(InfoBarSeverity.Success, "Downloaded and verified", $"SHA-256 matches the signed release manifest. Close ddotshub, then extract and run: {path}");
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe") { ArgumentList = { "/select," + path } });
            }
            catch (Exception ex) { Show(InfoBarSeverity.Error, "Download failed", ex.Message); }
            finally { download.IsEnabled = true; }
        };
        var sched = w.Session.Schedule;
        var weekly = new ToggleSwitch { Header = "Check for app updates every Sunday at 10:00 (only while you are signed in)", IsOn = sched is not null };
        var auto = new CheckBox { Content = "Also install approved updates for apps that don't need admin rights. Admin-scope updates are always left for you to review.", IsChecked = sched?.AutoInstall == true };
        void ApplySchedule()
        {
            try { w.Session.SetSchedule(weekly.IsOn, "SUN", "10:00", auto.IsChecked == true); }
            catch (Exception ex) { Show(InfoBarSeverity.Error, "Could not change the schedule", ex.Message); }
        }
        weekly.Toggled += (_, _) => ApplySchedule();
        auto.Checked += (_, _) => { if (weekly.IsOn) ApplySchedule(); };
        auto.Unchecked += (_, _) => { if (weekly.IsOn) ApplySchedule(); };
        Content = Ui.Stack(Ui.H("Settings"), reports, channel, weekly, auto,
            Ui.P($"ddotshub {Session.Version}"),
            Ui.Btn("Check for ddotshub updates", async (_, _) =>
            {
                try
                {
                    var u = await w.Session.CheckClientAsync();
                    latest = u?.Release;
                    download.Visibility = u?.IsNewer == true ? Microsoft.UI.Xaml.Visibility.Visible : Microsoft.UI.Xaml.Visibility.Collapsed;
                    if (u is null) Show(InfoBarSeverity.Informational, "No release published", $"There is no {w.Session.Channel} release yet.");
                    else if (u.IsNewer) Show(InfoBarSeverity.Warning, $"ddotshub {u.Release.Version} is available", u.Release.Notes);
                    else Show(InfoBarSeverity.Success, "Up to date", $"You have the latest {w.Session.Channel} release.");
                }
                catch (Exception ex) { Show(InfoBarSeverity.Error, "Update check failed", ex.Message); }
            }),
            download, info, Ui.Btn("Back", (_, _) => w.Show(new OpenPlanPage(w))));
    }
}
