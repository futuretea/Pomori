package main

import (
	"context"
	"fmt"
	"log"
	"runtime"
	"slices"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"pomori/locales"
)

const backgroundGrace = 250 * time.Millisecond

var sleeping = mygo.NewEvent[bool]("sleeping")

func sendPowerState(asleep bool) {
	if err := sleeping.Broadcast(asleep); err != nil {
		log.Printf("notify timer of power state: %v", err)
	}
}

type pageGate struct {
	page         string
	retiredPages map[string]struct{}
	lastOpSeq    uint64
}

func (g *pageGate) accept(page string, opSeq uint64, allowSwitch bool) bool {
	if page != "" {
		if _, retired := g.retiredPages[page]; retired {
			return false
		}
		if page != g.page {
			if !allowSwitch && g.page != "" {
				return false
			}
			if g.page != "" {
				if g.retiredPages == nil {
					g.retiredPages = make(map[string]struct{})
				}
				g.retiredPages[g.page] = struct{}{}
			}
			g.page = page
			g.lastOpSeq = 0
		}
	}
	if opSeq > 0 {
		if opSeq <= g.lastOpSeq {
			return false
		}
		g.lastOpSeq = opSeq
	}
	return true
}

// Bell delivers local reminders even while the web view is throttled or hidden.
type Bell struct {
	mu           sync.Mutex
	mobile       bool
	timer        *time.Timer
	releasePower func()
	powerBusy    bool
	timerSeq     uint64
	gate         pageGate
	armed        bool
	token        string
	deadlineMs   int64
	focus        bool
	sound        bool
	keepAwake    bool
	asleep       bool
	rungToken    string
	rungErr      error
	rungDone     chan struct{}

	notify      func(focus, sound bool) error
	onFinish    func(deadlineMs int64)
	now         func() time.Time
	afterFunc   func(time.Duration, func()) *time.Timer
	keepRunning func(string) func()
}

func isMobilePlatform(goos string) bool {
	return goos == "ios" || goos == "android"
}

func notificationSilent(goos string, sound bool) bool {
	if isMobilePlatform(goos) {
		return !sound
	}
	return true
}

func newBell() *Bell {
	mobile := isMobilePlatform(runtime.GOOS)
	keepPower := mygo.Power.KeepRunning
	if mobile {
		keepPower = func(reason string) func() { return mygo.Power.KeepAwake(reason, true) }
	}
	return &Bell{
		mobile:      mobile,
		notify:      deliverNotification,
		now:         time.Now,
		afterFunc:   time.AfterFunc,
		keepRunning: keepPower,
	}
}

func notificationBody(focus bool) string {
	if focus {
		return locales.NotifyFocus()
	}
	return locales.NotifyBreak()
}

func deliverNotification(focus, sound bool) error {
	if sound {
		mygo.Shell.Beep()
	}
	if runtime.GOOS == "darwin" {
		mygo.App.Dock.Bounce(false)
	}
	if mygo.NotificationsSupported() {
		return mygo.NewNotification(mygo.NotificationOptions{
			Title:  "Pomori",
			Body:   notificationBody(focus),
			Silent: notificationSilent(runtime.GOOS, sound),
		}).Show()
	}
	return nil
}

func (b *Bell) acceptOpLocked(page string, opSeq uint64, allowSwitch bool) bool {
	return b.gate.accept(page, opSeq, allowSwitch)
}

func (b *Bell) wantsPowerLocked() bool {
	if !b.armed {
		return false
	}
	if b.mobile {
		return b.keepAwake && !b.asleep
	}
	return true
}

func (b *Bell) triggerPowerLocked() bool {
	if b.powerBusy {
		return false
	}
	needAcquire := b.wantsPowerLocked() && b.releasePower == nil && b.keepRunning != nil
	needRelease := !b.wantsPowerLocked() && b.releasePower != nil
	if !needAcquire && !needRelease {
		return false
	}
	b.powerBusy = true
	return true
}

func (b *Bell) drainPower() {
	for {
		b.mu.Lock()
		var acquire func(string) func()
		var release func()
		switch {
		case b.wantsPowerLocked() && b.releasePower == nil && b.keepRunning != nil:
			acquire = b.keepRunning
		case !b.wantsPowerLocked() && b.releasePower != nil:
			release = b.releasePower
			b.releasePower = nil
		default:
			b.powerBusy = false
			b.mu.Unlock()
			return
		}
		b.mu.Unlock()

		if release != nil {
			release()
			continue
		}
		rel := acquire("Pomori timer")
		b.mu.Lock()
		b.releasePower = rel
		b.mu.Unlock()
	}
}

// Schedule arms a native fallback reminder for an active timer session.
func (b *Bell) Schedule(ctx context.Context, page string, opSeq uint64, token string, delayMs, deadlineMs int64, focus, sound, keepAwake bool) {
	if ctx != nil && ctx.Err() != nil {
		return
	}
	b.mu.Lock()
	if !b.acceptOpLocked(page, opSeq, true) {
		b.mu.Unlock()
		return
	}
	if token == "" || token == b.rungToken {
		b.disarmLocked()
		runPower := b.triggerPowerLocked()
		b.mu.Unlock()
		if runPower {
			b.drainPower()
		}
		return
	}
	b.token = token
	b.deadlineMs = deadlineMs
	b.focus = focus
	b.sound = sound
	b.keepAwake = keepAwake
	b.armed = true
	if !b.asleep {
		wait := max(time.Duration(0), time.Duration(delayMs)*time.Millisecond) + backgroundGrace
		b.armTimerLocked(wait)
	}
	runPower := b.triggerPowerLocked()
	b.mu.Unlock()

	if runPower {
		b.drainPower()
	}
}

// Cancel disarms any pending native reminder and releases power assertions.
func (b *Bell) Cancel(page string, opSeq uint64) {
	b.mu.Lock()
	if !b.acceptOpLocked(page, opSeq, false) {
		b.mu.Unlock()
		return
	}
	b.disarmLocked()
	runPower := b.triggerPowerLocked()
	b.mu.Unlock()
	if runPower {
		b.drainPower()
	}
}

// Finished delivers a reminder for token at most once, deduplicating against the native fallback.
func (b *Bell) Finished(token string, focus, sound bool) error {
	b.mu.Lock()
	if token != "" && token == b.rungToken {
		done := b.rungDone
		if b.token == token {
			b.disarmLocked()
		}
		runPower := b.triggerPowerLocked()
		b.mu.Unlock()
		if runPower {
			b.drainPower()
		}
		if done != nil {
			<-done
		}
		b.mu.Lock()
		var err error
		if b.rungToken == token {
			err = b.rungErr
			b.rungErr = nil
		}
		b.mu.Unlock()
		return err
	}
	if token == "" || b.token == token {
		b.disarmLocked()
	}
	if token != "" {
		b.rungToken = token
		b.rungErr = nil
		b.rungDone = nil
	}
	notify := b.notify
	runPower := b.triggerPowerLocked()
	b.mu.Unlock()
	if runPower {
		b.drainPower()
	}
	if notify == nil {
		return nil
	}
	return notify(focus, sound)
}

func (b *Bell) setAsleep(asleep bool) {
	b.mu.Lock()
	b.asleep = asleep
	if asleep {
		b.stopTimerLocked()
	} else if b.armed {
		now := time.Now
		if b.now != nil {
			now = b.now
		}
		rem := time.Duration(b.deadlineMs-now().UnixMilli()) * time.Millisecond
		wait := max(time.Duration(0), rem) + backgroundGrace
		b.armTimerLocked(wait)
	}
	runPower := b.triggerPowerLocked()
	b.mu.Unlock()

	if runPower {
		b.drainPower()
	}
}

func (b *Bell) armTimerLocked(wait time.Duration) {
	b.stopTimerLocked()
	seq := b.timerSeq
	after := time.AfterFunc
	if b.afterFunc != nil {
		after = b.afterFunc
	}
	b.timer = after(wait, func() { b.fire(seq) })
}

func (b *Bell) stopTimerLocked() {
	b.timerSeq++
	if b.timer != nil {
		b.timer.Stop()
		b.timer = nil
	}
}

func (b *Bell) disarmLocked() {
	b.stopTimerLocked()
	b.armed = false
}

func (b *Bell) fire(seq uint64) {
	b.mu.Lock()
	if b.timerSeq != seq || !b.armed || b.asleep {
		b.mu.Unlock()
		return
	}
	token, focus, sound, deadlineMs := b.token, b.focus, b.sound, b.deadlineMs
	done := make(chan struct{})
	b.rungToken = token
	b.rungErr = nil
	b.rungDone = done
	b.disarmLocked()
	notify := b.notify
	onFinish := b.onFinish
	runPower := b.triggerPowerLocked()
	b.mu.Unlock()

	if onFinish != nil {
		onFinish(deadlineMs)
	}
	if runPower {
		b.drainPower()
	}
	var err error
	if notify != nil {
		err = notify(focus, sound)
	}
	if err != nil {
		log.Printf("deliver background reminder: %v", err)
	}

	b.mu.Lock()
	if b.rungToken == token {
		b.rungErr = err
	}
	close(done)
	b.mu.Unlock()
}

// LocaleState reports the user's chosen language override and the active app locale.
type LocaleState struct {
	Chosen string `json:"chosen"`
	Locale string `json:"locale"`
}

// Locale exposes application language selection to the frontend.
type Locale struct {
	mu      sync.Mutex
	chosen  func() string
	current func() string
	set     func(string)
	valid   func(string) bool
}

func newLocale() *Locale {
	return &Locale{
		chosen:  mygo.App.ChosenLocale,
		current: mygo.App.Locale,
		set:     mygo.App.SetLocale,
		valid: func(tag string) bool {
			return slices.Contains(locales.Catalog.Languages(), tag)
		},
	}
}

// Get returns the saved locale override ("" for system default) and active locale.
func (l *Locale) Get() LocaleState {
	l.mu.Lock()
	defer l.mu.Unlock()
	return LocaleState{Chosen: l.chosen(), Locale: l.current()}
}

// Set updates the persisted locale override ("", or one of the app's supported tags).
func (l *Locale) Set(tag string) (LocaleState, error) {
	if tag != "" && !l.valid(tag) {
		return LocaleState{}, fmt.Errorf("unsupported locale: %q", tag)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.set(tag)
	// ChosenLocale synchronizes with the main thread after SetLocale completes.
	chosen := l.chosen()
	return LocaleState{Chosen: chosen, Locale: l.current()}, nil
}

func main() {
	mobile := isMobilePlatform(runtime.GOOS)
	bell := newBell()
	var tray *Tray
	mygo.App.SetName("Pomori")
	mygo.Bind(bell)
	mygo.Bind(newLocale())
	if !mobile {
		tray = newTray()
		bell.onFinish = tray.finishDeadline
		mygo.Bind(tray)
		mygo.BindWindowControls()
	}
	mygo.App.WhenReady(func() {
		if mobile {
			mygo.SystemBars.SetStyle(mygo.BarStyleAuto)
		}
		opts := mygo.WindowOptions{
			Title: "Pomori", URL: "/", Width: 820, Height: 800,
			MinWidth: 360, MinHeight: 560, BackgroundColor: "light-dark(#a6d6ff, #101e3e)",
		}
		if runtime.GOOS == "darwin" {
			opts.TitleBarStyle = mygo.TitleBarHiddenInset
			opts.TrafficLightPosition = &mygo.Point{X: 19, Y: 27}
		}
		win := mygo.NewWindow(opts)
		reveal := func() { showMainWindow(win) }
		if !mobile {
			reveal = setupDesktopLifecycle(win, tray)
		}
		mygo.Power.OnSuspend(func() {
			bell.setAsleep(true)
			if tray != nil {
				tray.setAsleep(true)
			}
			sendPowerState(true)
		})
		mygo.Power.OnResume(func() {
			bell.setAsleep(false)
			if tray != nil {
				tray.setAsleep(false)
			}
			sendPowerState(false)
		})
		mygo.App.OnNotificationClick(func(string) {
			reveal()
		})
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
