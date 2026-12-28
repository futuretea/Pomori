package main

import (
	"bytes"
	"context"
	"image/png"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/i18n"
)

type trayDisplayUpdate struct {
	title string
	tip   string
}

type trayHarness struct {
	tray      *Tray
	clock     *fakeClock
	mu        sync.Mutex
	updates   []trayDisplayUpdate
	displayFn func(title, tip string)
}

func newTrayHarness(t *testing.T) *trayHarness {
	t.Helper()
	i18n.SetLocaleFunc(func() string { return "en" })
	t.Cleanup(func() { i18n.SetLocaleFunc(nil) })

	h := &trayHarness{
		clock: &fakeClock{current: time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)},
	}
	h.tray = &Tray{
		state:     trayIdle,
		wantTip:   "Pomori",
		now:       h.clock.now,
		afterFunc: h.clock.afterFunc,
	}
	h.tray.attach(func(title, tip string) {
		h.mu.Lock()
		h.updates = append(h.updates, trayDisplayUpdate{title: title, tip: tip})
		fn := h.displayFn
		h.mu.Unlock()
		if fn != nil {
			fn(title, tip)
		}
	})
	return h
}

func (h *trayHarness) lastUpdate() trayDisplayUpdate {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.updates) == 0 {
		return trayDisplayUpdate{}
	}
	return h.updates[len(h.updates)-1]
}

func (h *trayHarness) updateCount() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.updates)
}

func TestTrayIconIsValidSquarePNG(t *testing.T) {
	cfg, err := png.DecodeConfig(bytes.NewReader(trayIconPNG))
	if err != nil {
		t.Fatalf("decode embedded tray_icon.png: %v", err)
	}
	if cfg.Width != 64 || cfg.Height != 64 {
		t.Fatalf("tray icon size = %dx%d, want 64x64", cfg.Width, cfg.Height)
	}
}

func TestFormatCountdownAndTickDelay(t *testing.T) {
	cases := []struct {
		ms   int64
		want string
	}{
		{-100, "00:00"},
		{0, "00:00"},
		{1, "00:01"},
		{1000, "00:01"},
		{1001, "00:02"},
		{59_001, "01:00"},
		{25 * 60_000, "25:00"},
		{90 * 60_000, "90:00"},
	}
	for _, tc := range cases {
		if got := formatCountdown(tc.ms); got != tc.want {
			t.Fatalf("formatCountdown(%d) = %q, want %q", tc.ms, got, tc.want)
		}
	}

	if got := nextTickDelay(25 * 60_000); got != 1005*time.Millisecond {
		t.Fatalf("nextTickDelay(25m) = %v, want 1005ms", got)
	}
	if got := nextTickDelay(1499_400); got != 405*time.Millisecond {
		t.Fatalf("nextTickDelay(1499400ms) = %v, want 405ms", got)
	}
	if got := nextTickDelay(1001); got != 6*time.Millisecond {
		t.Fatalf("nextTickDelay(1001ms) = %v, want 6ms", got)
	}
}

func TestTrayCountdownTicksNativelyAndClearsOnFinish(t *testing.T) {
	h := newTrayHarness(t)
	ctx := context.Background()

	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "", tip: "Pomori"}) {
		t.Fatalf("initial tray = %+v, want idle", got)
	}

	deadline := h.clock.now().Add(2*time.Second + 400*time.Millisecond).UnixMilli()
	h.tray.Sync(ctx, "p1", 1, trayRunning, "focus", 0, deadline)
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "00:03", tip: "00:03 · Focus · Pomori"}) {
		t.Fatalf("running tray = %+v, want 00:03", got)
	}
	firstTick := h.clock.last()
	if firstTick.delay != 405*time.Millisecond {
		t.Fatalf("first tick delay = %v, want 405ms", firstTick.delay)
	}

	// Advance to the next second boundary -> 00:02.
	h.clock.current = h.clock.current.Add(405 * time.Millisecond)
	firstTick.fn()
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "00:02", tip: "00:02 · Focus · Pomori"}) {
		t.Fatalf("after 1st tick = %+v, want 00:02", got)
	}
	secondTick := h.clock.last()

	// Advance past deadline -> clears cleanly to idle.
	h.clock.current = h.clock.current.Add(3 * time.Second)
	secondTick.fn()
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "", tip: "Pomori"}) {
		t.Fatalf("after completion = %+v, want idle", got)
	}

	// Stale tick callback after completion is ignored.
	count := h.updateCount()
	firstTick.fn()
	if h.updateCount() != count {
		t.Fatalf("stale tick mutated tray display")
	}
}

func TestTrayPausedIdleAndOutOfOrderRejection(t *testing.T) {
	h := newTrayHarness(t)
	ctx := context.Background()
	deadline := h.clock.now().Add(25 * time.Minute).UnixMilli()

	h.tray.Sync(ctx, "p1", 1, trayRunning, "focus", 0, deadline)
	runningTick := h.clock.last()

	// Pause stops ticking and freezes the remaining time.
	h.tray.Sync(ctx, "p1", 2, trayPaused, "short", 4*60_000+12_300, 0)
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "04:13", tip: "04:13 · Short Break · Pomori"}) {
		t.Fatalf("paused tray = %+v, want 04:13 Short Break", got)
	}
	// Stale running tick must not overwrite paused display.
	runningTick.fn()
	if got := h.lastUpdate(); got.title != "04:13" {
		t.Fatalf("stale tick overwrote paused tray: %+v", got)
	}

	// Lower opSeq is rejected.
	h.tray.Sync(ctx, "p1", 1, trayIdle, "focus", 0, 0)
	if got := h.lastUpdate(); got.title != "04:13" {
		t.Fatalf("stale opSeq cleared paused tray: %+v", got)
	}

	// Reload into p2 retires p1; p1's late pagehide Clear must not disturb p2.
	h.tray.Sync(ctx, "p2", 1, trayPaused, "long", 15*60_000, 0)
	h.tray.Clear("p1", 3)
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "15:00", tip: "15:00 · Long Break · Pomori"}) {
		t.Fatalf("retired page Clear disturbed p2: %+v", got)
	}

	// Canceled context must be ignored.
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	h.tray.Sync(canceled, "p3", 1, trayIdle, "focus", 0, 0)
	if got := h.lastUpdate(); got.title != "15:00" {
		t.Fatalf("canceled Sync mutated tray: %+v", got)
	}

	// Active page Clear resets to idle.
	h.tray.Clear("p2", 2)
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "", tip: "Pomori"}) {
		t.Fatalf("after p2 Clear = %+v, want idle", got)
	}
}

func TestTraySleepWakeAndFinishDeadline(t *testing.T) {
	h := newTrayHarness(t)
	ctx := context.Background()
	deadline := h.clock.now().Add(25 * time.Minute).UnixMilli()
	h.tray.Sync(ctx, "p1", 1, trayRunning, "focus", 0, deadline)
	beforeSleep := h.clock.last()

	h.tray.setAsleep(true)
	beforeSleep.fn()
	if got := h.lastUpdate(); got.title != "25:00" {
		t.Fatalf("tick fired while asleep: %+v", got)
	}

	// Wake 20 minutes later -> immediately updates to 05:00 and re-arms tick.
	h.clock.current = h.clock.current.Add(20 * time.Minute)
	h.tray.setAsleep(false)
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "05:00", tip: "05:00 · Focus · Pomori"}) {
		t.Fatalf("after wake = %+v, want 05:00", got)
	}

	// Mismatched finishDeadline does not clear a newer session; matching deadline clears it.
	h.tray.finishDeadline(deadline - 1000)
	if got := h.lastUpdate(); got.title != "05:00" {
		t.Fatalf("mismatched finishDeadline cleared tray: %+v", got)
	}
	h.tray.finishDeadline(deadline)
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "", tip: "Pomori"}) {
		t.Fatalf("matching finishDeadline = %+v, want idle", got)
	}

	// Waking past deadline clears immediately.
	deadline2 := h.clock.now().Add(5 * time.Minute).UnixMilli()
	h.tray.Sync(ctx, "p1", 2, trayRunning, "short", 0, deadline2)
	h.tray.setAsleep(true)
	h.clock.current = h.clock.current.Add(10 * time.Minute)
	h.tray.setAsleep(false)
	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "", tip: "Pomori"}) {
		t.Fatalf("overdue wake = %+v, want idle", got)
	}
}

func TestTraySerializesDisplayUpdatesAndRefreshesLocale(t *testing.T) {
	h := newTrayHarness(t)
	ctx := context.Background()

	inDisplay := make(chan struct{})
	allowDisplay := make(chan struct{})
	var blockOnce sync.Once
	h.displayFn = func(title, _ string) {
		if title == "10:00" {
			blockOnce.Do(func() {
				close(inDisplay)
				<-allowDisplay
			})
		}
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		h.tray.Sync(ctx, "p1", 1, trayPaused, "focus", 10*60_000, 0)
	}()
	<-inDisplay

	// Change locale and state while the earlier display write is in flight.
	i18n.SetLocaleFunc(func() string { return "zh-Hans" })
	h.tray.Sync(ctx, "p1", 2, trayPaused, "short", 5*60_000, 0)
	h.tray.refreshDisplay()
	close(allowDisplay)
	<-done

	if got := h.lastUpdate(); got != (trayDisplayUpdate{title: "05:00", tip: "05:00 · 短休息 · Pomori"}) {
		t.Fatalf("final serialized display = %+v, want 05:00 短休息", got)
	}

	// Verify localized toggle labels across all 7 languages.
	for _, tc := range []struct {
		locale, show, hide string
	}{
		{"en", "Show Pomori", "Hide Pomori"},
		{"zh-Hans", "显示 Pomori", "收起 Pomori"},
		{"zh-Hant", "顯示 Pomori", "收起 Pomori"},
		{"ja", "Pomori を表示", "Pomori を隠す"},
		{"ko", "Pomori 보기", "Pomori 숨기기"},
		{"fr", "Afficher Pomori", "Masquer Pomori"},
		{"de", "Pomori anzeigen", "Pomori ausblenden"},
	} {
		i18n.SetLocaleFunc(func() string { return tc.locale })
		if got := trayToggleLabel(false); got != tc.show {
			t.Fatalf("%s trayToggleLabel(false) = %q, want %q", tc.locale, got, tc.show)
		}
		if got := trayToggleLabel(true); got != tc.hide {
			t.Fatalf("%s trayToggleLabel(true) = %q, want %q", tc.locale, got, tc.hide)
		}
	}
}

func TestDesktopCloseAndTrayClickPolicies(t *testing.T) {
	closeCases := []struct {
		quitting, hasTray bool
		goos              string
		want              bool
	}{
		{false, true, "darwin", true},
		{false, false, "darwin", true},
		{false, true, "windows", true},
		{false, true, "linux", true},
		{false, false, "windows", false},
		{false, false, "linux", false},
		{true, true, "darwin", false},
		{true, true, "windows", false},
	}
	for _, tc := range closeCases {
		if got := canHideToBackground(tc.quitting, tc.hasTray, tc.goos); got != tc.want {
			t.Fatalf("canHideToBackground(%v, %v, %q) = %v, want %v", tc.quitting, tc.hasTray, tc.goos, got, tc.want)
		}
	}

	clickCases := []struct {
		appHidden, visible, minimized, focused bool
		goos                                   string
		want                                   bool
	}{
		{true, true, false, true, "darwin", false},
		{false, false, false, false, "darwin", false},
		{false, true, true, false, "darwin", false},
		{false, true, false, false, "darwin", false},
		{false, true, false, true, "darwin", true},
		{false, true, false, false, "windows", true},
		{false, true, true, false, "windows", false},
	}
	for _, tc := range clickCases {
		if got := shouldHideOnTrayClick(tc.appHidden, tc.visible, tc.minimized, tc.focused, tc.goos); got != tc.want {
			t.Fatalf("shouldHideOnTrayClick(%+v) = %v, want %v", tc, got, tc.want)
		}
	}

	activateCases := []struct {
		hasVisibleWindows, appHidden, visible, minimized bool
		want                                             bool
	}{
		{false, false, false, false, true},
		// Secondary window (About/DevTools) visible while main window is hidden.
		{true, false, false, false, true},
		{true, false, true, true, true},
		{true, true, true, false, true},
		{true, false, true, false, false},
	}
	for _, tc := range activateCases {
		if got := shouldShowOnActivate(tc.hasVisibleWindows, tc.appHidden, tc.visible, tc.minimized); got != tc.want {
			t.Fatalf("shouldShowOnActivate(%+v) = %v, want %v", tc, got, tc.want)
		}
	}
}

func TestWindowHiderDefersFullScreenHideOnDarwin(t *testing.T) {
	var events []string
	full := true
	h := &windowHider{
		goos:      "darwin",
		isFull:    func() bool { return full },
		leaveFull: func() { events = append(events, "leaveFull"); full = false },
		hideNow:   func() { events = append(events, "hide") },
		showNow:   func() { events = append(events, "show") },
	}

	h.hide()
	if len(events) != 1 || events[0] != "leaveFull" {
		t.Fatalf("fullscreen hide events = %v, want [leaveFull]", events)
	}
	h.leftFullScreen()
	if len(events) != 2 || events[1] != "hide" {
		t.Fatalf("after leftFullScreen events = %v, want [leaveFull hide]", events)
	}

	// Showing before fullscreen exit finishes cancels the pending hide.
	events = nil
	full = true
	h.hide()
	h.show()
	h.leftFullScreen()
	if len(events) != 2 || events[0] != "leaveFull" || events[1] != "show" {
		t.Fatalf("canceled hide events = %v, want [leaveFull show]", events)
	}

	// Quitting before fullscreen exit finishes also cancels the pending hide.
	events = nil
	full = true
	h.hide()
	h.quitting = true
	h.leftFullScreen()
	if len(events) != 1 || events[0] != "leaveFull" {
		t.Fatalf("quitting hide events = %v, want [leaveFull]", events)
	}

	// Non-darwin hides directly even if fullscreen.
	events = nil
	h.goos = "windows"
	h.quitting = false
	full = true
	h.hide()
	if len(events) != 1 || events[0] != "hide" {
		t.Fatalf("windows hide events = %v, want [hide]", events)
	}
}

func TestTrayCloseStopsTickerAndIgnoresSubsequentCalls(t *testing.T) {
	h := newTrayHarness(t)
	ctx := context.Background()
	deadline := h.clock.now().Add(10 * time.Minute).UnixMilli()
	h.tray.Sync(ctx, "p1", 1, trayRunning, "focus", 0, deadline)
	beforeTick := h.clock.last()
	beforeCount := h.updateCount()

	h.tray.close()
	h.tray.Sync(ctx, "p1", 2, trayRunning, "short", 0, deadline+60_000)
	h.tray.Clear("p1", 3)
	h.tray.setAsleep(false)
	h.tray.refreshDisplay()
	h.tray.finishDeadline(deadline)
	beforeTick.fn()
	h.tray.attach(func(string, string) { t.Fatal("closed tray invoked newly attached display") })

	if h.clock.last() != beforeTick {
		t.Fatal("closed tray armed a new countdown timer")
	}
	if h.updateCount() != beforeCount {
		t.Fatalf("closed tray emitted display updates: got %d, want %d", h.updateCount(), beforeCount)
	}
}
