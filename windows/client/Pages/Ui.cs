using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;

namespace Ddotshub.Client.Pages;

/// <summary>Small helpers so the pages stay code-only (no per-page XAML to drift).</summary>
internal static class Ui
{
    public static StackPanel Stack(params UIElement[] children)
    {
        var s = new StackPanel { Spacing = 12, Padding = new Thickness(32) };
        foreach (var c in children) s.Children.Add(c);
        return s;
    }
    public static TextBlock H(string text) => new() { Text = text, Style = (Style)Application.Current.Resources["TitleTextBlockStyle"] };
    public static TextBlock P(string text) => new() { Text = text, TextWrapping = TextWrapping.Wrap };
    public static Button Btn(string text, RoutedEventHandler onClick, bool accent = false)
    {
        var b = new Button { Content = text };
        if (accent) b.Style = (Style)Application.Current.Resources["AccentButtonStyle"];
        b.Click += onClick;
        return b;
    }
}
