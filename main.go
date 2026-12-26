package main

import (
	"log"
	"runtime"

	"github.com/egoist/mygo"
)

var sleeping = mygo.NewEvent[bool]("sleeping")

func sendPowerState(asleep bool) {
	if err := sleeping.Broadcast(asleep); err != nil {
		log.Printf("notify timer of power state: %v", err)
	}
}

// Bell delivers a local reminder even when the window is minimized.
type Bell struct{}

func (Bell) Finished(focus, sound bool) error {
	body := "休息结束，准备好再开始下一轮专注。"
	if focus {
		body = "专注完成，休息一下吧。"
	}
	if sound {
		mygo.Shell.Beep()
	}
	if runtime.GOOS == "darwin" {
		mygo.App.Dock.Bounce(false)
	}
	if mygo.NotificationsSupported() {
		return mygo.NewNotification(mygo.NotificationOptions{
			Title: "Pomori", Body: body, Silent: true,
		}).Show()
	}
	return nil
}

func main() {
	mygo.App.SetName("Pomori")
	mygo.Bind(Bell{})
	mygo.BindWindowControls()
	mygo.App.WhenReady(func() {
		opts := mygo.WindowOptions{
			Title: "Pomori", URL: "/", Width: 820, Height: 800,
			MinWidth: 360, MinHeight: 560, BackgroundColor: "#a6d6ff",
			Page: mygo.PageOptions{BackgroundThrottling: mygo.ThrottlingOff},
		}
		if runtime.GOOS == "darwin" {
			opts.TitleBarStyle = mygo.TitleBarHiddenInset
			opts.TrafficLightPosition = &mygo.Point{X: 19, Y: 27}
		}
		win := mygo.NewWindow(opts)
		mygo.Power.OnSuspend(func() { sendPowerState(true) })
		mygo.Power.OnResume(func() { sendPowerState(false) })
		mygo.App.OnNotificationClick(func(string) {
			win.Restore()
			win.Show()
			win.Focus()
		})
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
