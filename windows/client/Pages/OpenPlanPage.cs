using Microsoft.UI.Xaml.Controls;
using Windows.Storage.Pickers;

namespace Ddotshub.Client.Pages;

public sealed partial class OpenPlanPage : Page
{
    public OpenPlanPage(MainWindow w)
    {
        var code = new TextBox { Header = "Handoff code from the website", PlaceholderText = "XXXX-XXXX", MaxLength = 9, Width = 220 };
        var error = new InfoBar { Severity = InfoBarSeverity.Error, IsOpen = false, Title = "Cannot open plan" };
        async Task Load(string? file, string? c)
        {
            try { await w.Session.LoadAsync(file, c); w.Show(new ReviewPage(w)); }
            catch (Exception ex) { error.Message = ex.Message; error.IsOpen = true; }
        }
        Content = Ui.Stack(
            Ui.H("Open your setup plan"),
            Ui.P("Enter the 8-character code shown on the ddotshub website, or open the .ddplan file you downloaded. Plans are verified before anything is shown."),
            code,
            Ui.Btn("Continue with code", async (_, _) => await Load(null, code.Text), accent: true),
            Ui.Btn("Open .ddplan file…", async (_, _) =>
            {
                var picker = new FileOpenPicker();
                WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(w));
                picker.FileTypeFilter.Add(".ddplan");
                var f = await picker.PickSingleFileAsync();
                if (f is not null) await Load(f.Path, null);
            }),
            error,
            Ui.Btn("Check for app updates", (_, _) => w.Show(new UpdatesPage(w))),
            Ui.Btn("Settings and ddotshub updates", (_, _) => w.Show(new SettingsPage(w))));
        if (w.Session.LaunchArg is { } arg && arg.EndsWith(".ddplan", StringComparison.OrdinalIgnoreCase) && File.Exists(arg)) _ = Load(arg, null);
    }
}
