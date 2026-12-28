package main

import (
	"context"
	_ "embed"
	"fmt"
	"log"
	"runtime"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"pomori/locales"
)

//go:embed tray_icon.png
var trayIconPNG []byte

const (
	trayIdle    = "idle"
	trayPaused  = "paused"
	trayRunning = "running"
)

// Tray owns the desktop menu bar / system tray countdown display.
// While a session is running, it ticks natively from deadlineMs so the menu bar
// stays accurate even when the window is hidden and WebView timers throttle.
type Tray struct {
	mu          sync.Mutex
	gate        pageGate
	state       string
	mode        string
	remainingMs int64
	deadlineMs  int64
	asleep      bool
	closed      bool
	timer       *time.Timer
	timerSeq    uint64

	wantTitle   string
	wantTip     string
	shownTitle  string
	shownTip    string
	hasShown    bool
	displayBusy bool

	display   func(title, tip string)
	now       func() time.Time
	afterFunc func(time.Duration, func()) *time.Timer
}

func newTray() *Tray {
	return &Tray{
		state:     trayIdle,
		wantTip:   "Pomori",
		now:       time.Now,
		afterFunc: time.AfterFunc,
	}
}

func formatCountdown(ms int64) string {
	if ms <= 0 {
		return "00:00"
	}
	seconds := (ms + 999) / 1000
	return fmt.Sprintf("%02d:%02d", seconds/60, seconds%60)
}

func nextTickDelay(remMs int64) time.Duration {
	mod := remMs % 1000
	if mod == 0 {
		mod = 1000
	}
	return time.Duration(mod+5) * time.Millisecond
}

func trayModeLabel(mode string) string {
	switch mode {
	case "short":
		return locales.ModeShort()
	case "long":
		return locales.ModeLong()
	default:
		return locales.ModeFocus()
	}
}

func trayDisplayText(ms int64, mode string) (string, string) {
	mmss := formatCountdown(ms)
	return mmss, locales.WindowTitle(mmss, trayModeLabel(mode))
}

func (t *Tray) nowTime() time.Time {
	if t.now != nil {
		return t.now()
	}
	return time.Now()
}

func (t *Tray) stopTimerLocked() {
	t.timerSeq++
	if t.timer != nil {
		t.timer.Stop()
		t.timer = nil
	}
}

func (t *Tray) armTimerLocked(wait time.Duration) {
	t.stopTimerLocked()
	seq := t.timerSeq
	after := time.AfterFunc
	if t.afterFunc != nil {
		after = t.afterFunc
	}
	t.timer = after(wait, func() { t.tick(seq) })
}

func (t *Tray) setIdleLocked() {
	t.stopTimerLocked()
	t.state = trayIdle
	t.mode = ""
	t.remainingMs = 0
	t.deadlineMs = 0
	t.wantTitle = ""
	t.wantTip = "Pomori"
}

func (t *Tray) recomputeLocked() {
	switch t.state {
	case trayPaused:
		if t.remainingMs <= 0 {
			t.setIdleLocked()
			return
		}
		t.stopTimerLocked()
		t.wantTitle, t.wantTip = trayDisplayText(t.remainingMs, t.mode)
	case trayRunning:
		rem := t.deadlineMs - t.nowTime().UnixMilli()
		if rem <= 0 {
			t.setIdleLocked()
			return
		}
		t.wantTitle, t.wantTip = trayDisplayText(rem, t.mode)
		if t.asleep || t.closed {
			t.stopTimerLocked()
			return
		}
		t.armTimerLocked(nextTickDelay(rem))
	default:
		t.setIdleLocked()
	}
}

func (t *Tray) triggerDisplayLocked() bool {
	if t.displayBusy || t.closed || t.display == nil {
		return false
	}
	if t.hasShown && t.wantTitle == t.shownTitle && t.wantTip == t.shownTip {
		return false
	}
	t.displayBusy = true
	return true
}

func (t *Tray) drainDisplay() {
	for {
		t.mu.Lock()
		if t.closed || t.display == nil || (t.hasShown && t.wantTitle == t.shownTitle && t.wantTip == t.shownTip) {
			t.displayBusy = false
			t.mu.Unlock()
			return
		}
		title, tip, fn := t.wantTitle, t.wantTip, t.display
		t.mu.Unlock()

		fn(title, tip)

		t.mu.Lock()
		t.shownTitle = title
		t.shownTip = tip
		t.hasShown = true
		t.mu.Unlock()
	}
}

// Sync updates the tray countdown state from the frontend.
func (t *Tray) Sync(ctx context.Context, page string, opSeq uint64, state, mode string, remainingMs, deadlineMs int64) {
	if ctx != nil && ctx.Err() != nil {
		return
	}
	t.mu.Lock()
	if t.closed || !t.gate.accept(page, opSeq, true) {
		t.mu.Unlock()
		return
	}
	switch state {
	case trayRunning:
		t.state = trayRunning
		t.mode = mode
		t.remainingMs = 0
		t.deadlineMs = deadlineMs
	case trayPaused:
		t.state = trayPaused
		t.mode = mode
		t.remainingMs = remainingMs
		t.deadlineMs = 0
	default:
		t.state = trayIdle
	}
	t.recomputeLocked()
	run := t.triggerDisplayLocked()
	t.mu.Unlock()
	if run {
		t.drainDisplay()
	}
}

// Clear resets the tray countdown when a page unloads.
func (t *Tray) Clear(page string, opSeq uint64) {
	t.mu.Lock()
	if t.closed || !t.gate.accept(page, opSeq, false) {
		t.mu.Unlock()
		return
	}
	t.setIdleLocked()
	run := t.triggerDisplayLocked()
	t.mu.Unlock()
	if run {
		t.drainDisplay()
	}
}

func (t *Tray) tick(seq uint64) {
	t.mu.Lock()
	if t.closed || t.asleep || t.timerSeq != seq || t.state != trayRunning {
		t.mu.Unlock()
		return
	}
	t.recomputeLocked()
	run := t.triggerDisplayLocked()
	t.mu.Unlock()
	if run {
		t.drainDisplay()
	}
}

func (t *Tray) finishDeadline(deadlineMs int64) {
	t.mu.Lock()
	if t.closed || t.state != trayRunning || t.deadlineMs != deadlineMs {
		t.mu.Unlock()
		return
	}
	t.setIdleLocked()
	run := t.triggerDisplayLocked()
	t.mu.Unlock()
	if run {
		t.drainDisplay()
	}
}

func (t *Tray) setAsleep(asleep bool) {
	t.mu.Lock()
	t.asleep = asleep
	if t.closed {
		t.mu.Unlock()
		return
	}
	if asleep {
		t.stopTimerLocked()
		t.mu.Unlock()
		return
	}
	if t.state == trayRunning {
		t.recomputeLocked()
	}
	run := t.triggerDisplayLocked()
	t.mu.Unlock()
	if run {
		t.drainDisplay()
	}
}

func (t *Tray) attach(display func(title, tip string)) {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return
	}
	t.display = display
	t.hasShown = false
	run := t.triggerDisplayLocked()
	t.mu.Unlock()
	if run {
		t.drainDisplay()
	}
}

func (t *Tray) refreshDisplay() {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return
	}
	t.recomputeLocked()
	run := t.triggerDisplayLocked()
	t.mu.Unlock()
	if run {
		t.drainDisplay()
	}
}

func (t *Tray) close() {
	t.mu.Lock()
	t.closed = true
	t.stopTimerLocked()
	t.display = nil
	t.mu.Unlock()
}

func canHideToBackground(quitting, hasTray bool, goos string) bool {
	return !quitting && (hasTray || goos == "darwin")
}

func windowIsShown(appHidden, visible, minimized bool) bool {
	return !appHidden && visible && !minimized
}

func shouldShowOnActivate(hasVisibleWindows, appHidden, visible, minimized bool) bool {
	return !hasVisibleWindows || !windowIsShown(appHidden, visible, minimized)
}

func shouldHideOnTrayClick(appHidden, visible, minimized, focused bool, goos string) bool {
	if !windowIsShown(appHidden, visible, minimized) {
		return false
	}
	if goos == "darwin" {
		return focused
	}
	return true
}

func trayToggleLabel(shown bool) string {
	if shown {
		return locales.TrayHide()
	}
	return locales.TrayShow()
}

type windowHider struct {
	goos      string
	isFull    func() bool
	leaveFull func()
	hideNow   func()
	showNow   func()
	pending   bool
	quitting  bool
}

func (h *windowHider) hide() {
	if h.goos == "darwin" && h.isFull() {
		h.pending = true
		h.leaveFull()
		return
	}
	h.pending = false
	h.hideNow()
}

func (h *windowHider) show() {
	h.pending = false
	h.showNow()
}

func (h *windowHider) leftFullScreen() {
	if !h.pending || h.quitting {
		h.pending = false
		return
	}
	h.pending = false
	h.hideNow()
}

func showMainWindow(win *mygo.Window) {
	if mygo.App.IsHidden() {
		mygo.App.Show()
	}
	win.Restore()
	win.Show()
	win.Focus()
}

func buildTrayMenu(win *mygo.Window, shown bool, hide, show func()) (*mygo.Menu, *mygo.MenuItem) {
	toggleItem := &mygo.MenuItem{
		Label: trayToggleLabel(shown),
		Click: func(*mygo.MenuItem, *mygo.Window) {
			if windowIsShown(mygo.App.IsHidden(), win.IsVisible(), win.IsMinimized()) {
				hide()
				return
			}
			show()
		},
	}
	menu := mygo.NewMenu([]*mygo.MenuItem{
		toggleItem,
		mygo.Separator(),
		{Role: mygo.RoleQuit},
	})
	return menu, toggleItem
}

func wireTrayInteractions(nativeTray *mygo.Tray, win *mygo.Window, hide, show func()) func() {
	if runtime.GOOS == "linux" {
		menu, toggleItem := buildTrayMenu(win, true, hide, show)
		nativeTray.SetMenu(menu)
		refreshMenu := func() {
			shown := windowIsShown(mygo.App.IsHidden(), win.IsVisible(), win.IsMinimized())
			toggleItem.SetLabel(trayToggleLabel(shown))
		}
		win.OnShow(refreshMenu)
		win.OnHide(refreshMenu)
		win.OnMinimize(refreshMenu)
		win.OnRestore(refreshMenu)
		return refreshMenu
	}
	nativeTray.OnClick(func() {
		if shouldHideOnTrayClick(mygo.App.IsHidden(), win.IsVisible(), win.IsMinimized(), win.IsFocused(), runtime.GOOS) {
			hide()
			return
		}
		show()
	})
	nativeTray.OnRightClick(func() {
		shown := windowIsShown(mygo.App.IsHidden(), win.IsVisible(), win.IsMinimized())
		menu, _ := buildTrayMenu(win, shown, hide, show)
		nativeTray.SetMenu(menu)
		defer nativeTray.SetMenu(nil)
		nativeTray.PopUpMenu()
	})
	return nil
}

func setupDesktopLifecycle(win *mygo.Window, status *Tray) func() {
	hider := &windowHider{
		goos:      runtime.GOOS,
		isFull:    win.IsFullScreen,
		leaveFull: func() { win.SetFullScreen(false) },
		hideNow:   win.Hide,
		showNow:   func() { showMainWindow(win) },
	}
	mygo.App.OnBeforeQuit(func(*mygo.QuitEvent) {
		hider.quitting = true
		hider.pending = false
	})
	mygo.App.OnQuitCanceled(func() { hider.quitting = false })
	win.OnLeaveFullScreen(hider.leftFullScreen)

	nativeTray, err := mygo.NewTray(mygo.TrayOptions{
		ID:             "pomori.timer",
		Icon:           trayIconPNG,
		IconIsTemplate: true,
		ToolTip:        "Pomori",
	})
	if err != nil {
		log.Printf("create tray icon: %v", err)
	}

	var refreshMenu func()
	if nativeTray == nil {
		status.close()
	} else {
		status.attach(func(title, tip string) {
			nativeTray.SetTitle(title)
			nativeTray.SetToolTip(tip)
		})
		refreshMenu = wireTrayInteractions(nativeTray, win, hider.hide, hider.show)
	}

	mygo.App.OnLocaleChanged(func(string) {
		status.refreshDisplay()
		if refreshMenu != nil {
			refreshMenu()
		}
	})
	win.OnClose(func(e *mygo.CloseEvent) {
		if canHideToBackground(hider.quitting, nativeTray != nil, runtime.GOOS) {
			e.PreventDefault()
			hider.hide()
		}
	})
	mygo.App.OnActivate(func(hasVisibleWindows bool) {
		if shouldShowOnActivate(hasVisibleWindows, mygo.App.IsHidden(), win.IsVisible(), win.IsMinimized()) {
			hider.show()
		}
	})
	mygo.App.OnWillQuit(func(*mygo.QuitEvent) {
		status.close()
		if nativeTray != nil {
			nativeTray.Destroy()
		}
	})
	return hider.show
}
