using Ddotshub.Engine.Contracts;
using Microsoft.UI.Xaml.Controls;

namespace Ddotshub.Client.Pages;

/// <summary>Manual app update check. Lists approved newer versions; selected ones become a new signed plan that goes through Review &amp; consent.</summary>
public sealed partial class UpdatesPage : Page
{
    public UpdatesPage(MainWindow w)
    {
        var status = Ui.P("Reading the apps WinGet knows about on this PC…");
        var ring = new ProgressRing { IsActive = true };
        var list = new StackPanel { Spacing = 6 };
        var error = new InfoBar { Severity = InfoBarSeverity.Error, IsOpen = false, Title = "Update check failed" };
        var picks = new List<(CheckBox Box, string PackageId)>();
        var review = Ui.Btn("Review selected updates", async (_, _) =>
        {
            try { await w.Session.LoadUpdatePlanAsync(picks.Where(p => p.Box.IsChecked == true).Select(p => p.PackageId)); w.Show(new ReviewPage(w)); }
            catch (Exception ex) { error.Message = ex.Message; error.IsOpen = true; }
        }, accent: true);
        review.IsEnabled = false;
        Content = Ui.Stack(Ui.H("App updates"),
            Ui.P("Only WinGet package ids and versions are sent to ddotshub. Updates are offered only for reviewed, approved releases, are never installed without your consent, and nothing is ever downgraded."),
            ring, status, list, review, error, Ui.Btn("Back", (_, _) => w.Show(new OpenPlanPage(w))));
        Loaded += async (_, _) =>
        {
            try
            {
                var res = await w.Session.CheckAppUpdatesAsync();
                var offers = res.Items.Where(i => i.Status == UpdateStatusValues.UpdateAvailable).ToList();
                foreach (var i in offers)
                {
                    var box = new CheckBox { Content = $"{i.Name}  ·  {i.InstalledVersion} → {i.ApprovedVersion}", IsChecked = true };
                    box.Checked += (_, _) => review.IsEnabled = true;
                    box.Unchecked += (_, _) => review.IsEnabled = picks.Any(p => p.Box.IsChecked == true);
                    picks.Add((box, i.PackageId!)); list.Children.Add(box);
                }
                foreach (var i in res.Items.Where(i => i.Status is "current" or "newer_installed"))
                    list.Children.Add(Ui.P($"{i.Name}  ·  {i.InstalledVersion}  ·  {(i.Status == "current" ? "up to date" : "newer than the reviewed release; left alone")}"));
                status.Text = offers.Count == 0 ? "No approved updates for the apps on this PC." : $"{offers.Count} approved update(s) available.";
                review.IsEnabled = offers.Count > 0;
            }
            catch (Exception ex) { status.Text = ""; error.Message = ex.Message; error.IsOpen = true; }
            finally { ring.IsActive = false; ring.Visibility = Microsoft.UI.Xaml.Visibility.Collapsed; }
        };
    }
}
