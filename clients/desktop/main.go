package main

import (
	"context"
	"log"
	"net/url"
	"runtime"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/plugins/updater"
)

// Only expose appearance and the built-in, signed updater to the web UI.
type Client struct{}

func (Client) SetDark(dark bool) {
	if dark {
		mygo.Theme.SetSource(mygo.ThemeDark)
	} else {
		mygo.Theme.SetSource(mygo.ThemeLight)
	}
}

func (Client) CheckUpdate() { updater.CheckForUpdates() }

func (Client) SetZoom(ctx context.Context, percent int) {
	if page := mygo.CallerPage(ctx); page != nil && percent >= 80 && percent <= 150 {
		page.SetZoomFactor(float64(percent) / 100)
	}
}

func openWindow() {
	win := mygo.NewWindow(mygo.WindowOptions{
		Title: "Pilothouse", URL: "/", StateKey: "workspace",
		Width: 1360, Height: 880, MinWidth: 780, MinHeight: 540,
		TitleBarStyle: mygo.TitleBarHidden, TitleBarHeight: 32,
		BackgroundColor: "light-dark(#f9f9fa, #121212)",
	})
	win.Page().OnWillNavigate(func(e *mygo.NavigateEvent) {
		u, err := url.Parse(e.URL)
		if err == nil && (u.Scheme == "mygo" && u.Host == "localhost" ||
			u.Scheme == "http" && u.Host == "mygo.localhost") {
			return
		}
		e.PreventDefault()
		if err == nil && e.UserInitiated && (u.Scheme == "https" || u.Scheme == "http") {
			go mygo.Shell.OpenExternal(e.URL)
		}
	})
}

func main() {
	mygo.Use(updater.New(updater.Options{Language: "zh-CN"}))
	mygo.Bind(Client{})
	mygo.App.WhenReady(openWindow)
	if runtime.GOOS == "darwin" {
		mygo.App.OnWindowAllClosed(func() {})
		mygo.App.OnActivate(func(visible bool) {
			if !visible {
				openWindow()
			}
		})
	}
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
