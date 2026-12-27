package main

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/i18n"
	"pomori/locales"
)

type fakeClock struct {
	mu      sync.Mutex
	current time.Time
	timers  []*scheduledTimer
}

type scheduledTimer struct {
	delay time.Duration
	fn    func()
	timer *time.Timer
}

func (c *fakeClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.current
}

func (c *fakeClock) afterFunc(d time.Duration, fn func()) *time.Timer {
	c.mu.Lock()
	defer c.mu.Unlock()
	t := time.NewTimer(time.Hour)
	t.Stop()
	c.timers = append(c.timers, &scheduledTimer{delay: d, fn: fn, timer: t})
	return t
}

func (c *fakeClock) last() *scheduledTimer {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.timers) == 0 {
		return nil
	}
	return c.timers[len(c.timers)-1]
}

type bellHarness struct {
	bell     *Bell
	clock    *fakeClock
	mu       sync.Mutex
	calls    []notifyCall
	notifyFn func(focus, sound bool) error
	acquires int
	releases int
}

type notifyCall struct {
	focus bool
	sound bool
}

func newBellHarness() *bellHarness {
	h := &bellHarness{
		clock: &fakeClock{current: time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)},
	}
	h.bell = &Bell{
		now:       h.clock.now,
		afterFunc: h.clock.afterFunc,
		notify: func(focus, sound bool) error {
			h.mu.Lock()
			h.calls = append(h.calls, notifyCall{focus: focus, sound: sound})
			fn := h.notifyFn
			h.mu.Unlock()
			if fn != nil {
				return fn(focus, sound)
			}
			return nil
		},
		keepRunning: func(string) func() {
			h.mu.Lock()
			h.acquires++
			h.mu.Unlock()
			var once sync.Once
			return func() {
				once.Do(func() {
					h.mu.Lock()
					h.releases++
					h.mu.Unlock()
				})
			}
		},
	}
	return h
}

func TestBellForegroundFinishesBeforeFallback(t *testing.T) {
	h := newBellHarness()
	ctx := context.Background()
	deadline := h.clock.now().Add(25 * time.Minute).UnixMilli()
	h.bell.Schedule(ctx, "p1", 1, "p1:1", int64(25*time.Minute/time.Millisecond), deadline, true, true, true)

	if h.acquires != 1 || h.releases != 0 {
		t.Fatalf("power assertions = (%d, %d), want (1, 0)", h.acquires, h.releases)
	}
	scheduled := h.clock.last()
	if scheduled.delay != 25*time.Minute+backgroundGrace {
		t.Fatalf("delay = %v, want %v", scheduled.delay, 25*time.Minute+backgroundGrace)
	}

	if err := h.bell.Finished("p1:1", true, true); err != nil {
		t.Fatalf("Finished error = %v", err)
	}
	// Even if a raced callback runs after disarm, it must not fire again.
	scheduled.fn()

	if len(h.calls) != 1 || h.calls[0] != (notifyCall{focus: true, sound: true}) {
		t.Fatalf("calls = %+v, want single focus/sound call", h.calls)
	}
	if h.releases != 1 {
		t.Fatalf("releases = %d, want 1", h.releases)
	}
}

func TestBellBackgroundFallbackDeduplicatesForegroundFinished(t *testing.T) {
	h := newBellHarness()
	ctx := context.Background()
	deadline := h.clock.now().Add(5 * time.Minute).UnixMilli()
	h.bell.Schedule(ctx, "p1", 1, "p1:2", int64(5*time.Minute/time.Millisecond), deadline, false, false, true)

	h.clock.last().fn()
	if h.releases != 1 {
		t.Fatalf("releases after fallback = %d, want 1", h.releases)
	}
	// Late Schedule for an already rung token must not re-arm or leak power assertions.
	h.bell.Schedule(ctx, "p1", 2, "p1:2", 1000, deadline, false, false, true)
	if h.acquires != 1 {
		t.Fatalf("acquires after late Schedule = %d, want 1", h.acquires)
	}
	if err := h.bell.Finished("p1:2", false, false); err != nil {
		t.Fatalf("Finished error = %v", err)
	}
	if len(h.calls) != 1 || h.calls[0] != (notifyCall{focus: false, sound: false}) {
		t.Fatalf("calls = %+v, want single break/muted call", h.calls)
	}
}

func TestBellLateFinishedDoesNotDisarmNextSession(t *testing.T) {
	h := newBellHarness()
	ctx := context.Background()
	deadline1 := h.clock.now().Add(25 * time.Minute).UnixMilli()
	h.bell.Schedule(ctx, "p1", 1, "p1:1", 25*60_000, deadline1, true, true, true)
	h.clock.last().fn()

	// Next session is armed before the foreground dedupe Finished("p1:1") reaches the lock.
	deadline2 := h.clock.now().Add(5 * time.Minute).UnixMilli()
	h.bell.Schedule(ctx, "p1", 2, "p1:2", 5*60_000, deadline2, false, true, true)
	nextTimer := h.clock.last()

	if err := h.bell.Finished("p1:1", true, true); err != nil {
		t.Fatalf("Finished p1:1 error = %v", err)
	}
	if h.acquires != 2 || h.releases != 1 {
		t.Fatalf("power assertions = (%d, %d), want (2, 1)", h.acquires, h.releases)
	}

	nextTimer.fn()
	if len(h.calls) != 2 || h.calls[1] != (notifyCall{focus: false, sound: true}) {
		t.Fatalf("calls = %+v, want second session fallback to fire", h.calls)
	}
	if h.releases != 2 {
		t.Fatalf("releases = %d, want 2", h.releases)
	}
}

func TestBellBackgroundErrorSurfacesOnceOnForegroundFinished(t *testing.T) {
	h := newBellHarness()
	ctx := context.Background()
	denied := errors.New("notification denied")
	started := make(chan struct{})
	proceed := make(chan struct{})
	h.notifyFn = func(bool, bool) error {
		close(started)
		<-proceed
		return denied
	}

	deadline := h.clock.now().Add(time.Minute).UnixMilli()
	h.bell.Schedule(ctx, "p1", 1, "p1:3", 60_000, deadline, true, true, true)

	go h.clock.last().fn()
	<-started

	errCh := make(chan error, 1)
	go func() {
		errCh <- h.bell.Finished("p1:3", true, true)
	}()
	close(proceed)

	if err := <-errCh; !errors.Is(err, denied) {
		t.Fatalf("Finished error = %v, want %v", err, denied)
	}
	if err := h.bell.Finished("p1:3", true, true); err != nil {
		t.Fatalf("second Finished error = %v, want nil", err)
	}
	if len(h.calls) != 1 {
		t.Fatalf("calls = %d, want 1", len(h.calls))
	}
}

func TestBellRescheduleReusesPowerAssertionAndCancelDisarms(t *testing.T) {
	h := newBellHarness()
	ctx := context.Background()
	deadline := h.clock.now().Add(25 * time.Minute).UnixMilli()
	h.bell.Schedule(ctx, "p1", 1, "p1:4", 25*60_000, deadline, true, true, true)
	first := h.clock.last()

	h.bell.Schedule(ctx, "p1", 2, "p1:4", 24*60_000, deadline, true, false, true)
	second := h.clock.last()
	if h.acquires != 1 || h.releases != 0 {
		t.Fatalf("power assertions after reschedule = (%d, %d), want (1, 0)", h.acquires, h.releases)
	}
	first.fn()
	if len(h.calls) != 0 {
		t.Fatalf("stale timer fired: %+v", h.calls)
	}

	h.bell.Cancel("p1", 3)
	second.fn()
	if len(h.calls) != 0 {
		t.Fatalf("canceled timer fired: %+v", h.calls)
	}
	if h.releases != 1 {
		t.Fatalf("releases after cancel = %d, want 1", h.releases)
	}
}

func TestBellRejectsOutOfOrderAndRetiredPageOps(t *testing.T) {
	h := newBellHarness()
	ctx := context.Background()
	deadline := h.clock.now().Add(25 * time.Minute).UnixMilli()

	// Cancel(seq=2) arrives before Schedule(seq=1) due to concurrent IPC goroutines.
	h.bell.Cancel("p1", 2)
	h.bell.Schedule(ctx, "p1", 1, "p1:1", 25*60_000, deadline, true, true, true)
	if h.acquires != 0 || h.clock.last() != nil {
		t.Fatalf("stale out-of-order Schedule armed timer: acquires=%d", h.acquires)
	}

	// Arm p1, then reload into p2 before p1's pagehide Cancel and in-flight Schedule arrive.
	h.bell.Schedule(ctx, "p1", 3, "p1:2", 60_000, deadline, true, true, true)
	h.bell.Schedule(ctx, "p2", 1, "p2:1", 60_000, deadline, true, true, true)
	p2Timer := h.clock.last()

	h.bell.Cancel("p1", 4)
	h.bell.Schedule(ctx, "p1", 5, "p1:2", 30_000, deadline, true, false, true)
	if h.acquires != 1 || h.releases != 0 {
		t.Fatalf("retired page disturbed p2 power assertions: (%d, %d)", h.acquires, h.releases)
	}

	// Canceled navigation context must never arm a timer.
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	h.bell.Schedule(canceled, "p3", 1, "p3:1", 10_000, deadline, true, true, true)
	if h.clock.last() != p2Timer {
		t.Fatalf("canceled context armed a timer")
	}

	// p2 timer remains intact and finishes cleanly.
	p2Timer.fn()
	if len(h.calls) != 1 || h.calls[0] != (notifyCall{focus: true, sound: true}) || h.releases != 1 {
		t.Fatalf("calls=%+v releases=%d, want p2 fallback fire once", h.calls, h.releases)
	}
}

func TestBellSleepAndWakeRecalculatesFromWallClock(t *testing.T) {
	h := newBellHarness()
	ctx := context.Background()
	deadline := h.clock.now().Add(25 * time.Minute).UnixMilli()
	h.bell.Schedule(ctx, "p1", 1, "p1:5", 25*60_000, deadline, true, true, true)
	beforeSleep := h.clock.last()

	h.bell.setAsleep(true)
	beforeSleep.fn()
	if len(h.calls) != 0 {
		t.Fatalf("timer fired during sleep: %+v", h.calls)
	}

	// Wake 23 minutes later with 2 minutes left.
	h.clock.current = h.clock.current.Add(23 * time.Minute)
	h.bell.setAsleep(false)
	afterWake := h.clock.last()
	if afterWake.delay != 2*time.Minute+backgroundGrace {
		t.Fatalf("wake delay = %v, want %v", afterWake.delay, 2*time.Minute+backgroundGrace)
	}

	// Sleep again past the deadline; waking should schedule only the grace window.
	h.bell.setAsleep(true)
	h.clock.current = h.clock.current.Add(5 * time.Minute)
	h.bell.setAsleep(false)
	overdue := h.clock.last()
	if overdue.delay != backgroundGrace {
		t.Fatalf("overdue wake delay = %v, want %v", overdue.delay, backgroundGrace)
	}
	overdue.fn()
	if len(h.calls) != 1 {
		t.Fatalf("calls = %d, want 1", len(h.calls))
	}
}

func TestBellCancelWhileAcquiringPowerReleasesAssertion(t *testing.T) {
	h := newBellHarness()
	inKeepRunning := make(chan struct{})
	allowReturn := make(chan struct{})
	origKeep := h.bell.keepRunning
	h.bell.keepRunning = func(reason string) func() {
		close(inKeepRunning)
		<-allowReturn
		return origKeep(reason)
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		h.bell.Schedule(context.Background(), "p1", 1, "p1:6", 60_000, h.clock.now().Add(time.Minute).UnixMilli(), true, true, true)
	}()
	<-inKeepRunning
	h.bell.Cancel("p1", 2)
	close(allowReturn)
	<-done

	h.mu.Lock()
	acquires, releases := h.acquires, h.releases
	h.mu.Unlock()
	if acquires != 1 || releases != 1 {
		t.Fatalf("power assertions = (%d, %d), want (1, 1)", acquires, releases)
	}
}

func TestNotificationBodyByLocale(t *testing.T) {
	t.Cleanup(func() { i18n.SetLocaleFunc(nil) })

	wantLangs := []string{"de", "en", "fr", "ja", "ko", "zh-Hans", "zh-Hant"}
	gotLangs := slices.Clone(locales.Catalog.Languages())
	slices.Sort(gotLangs)
	if !slices.Equal(gotLangs, wantLangs) {
		t.Fatalf("catalog languages = %v, want %v", gotLangs, wantLangs)
	}

	cases := []struct {
		locale string
		focus  string
		rest   string
	}{
		{"en", "Focus complete. Time for a break.", "Break is over. Ready for the next focus session."},
		{"zh-Hans", "专注完成，休息一下吧。", "休息结束，准备好再开始下一轮专注。"},
		{"zh-Hant", "專注完成，休息一下吧。", "休息結束，準備好再開始下一輪專注。"},
		{"ja", "集中お疲れさまでした。少し休憩しましょう。", "休憩が終わりました。次の集中を始めましょう。"},
		{"ko", "집중이 끝났어요. 잠시 쉬어 가세요.", "휴식이 끝났어요. 다음 집중을 시작해 보세요."},
		{"fr", "Session terminée. Prenez une pause.", "La pause est terminée. Prêt pour la prochaine session."},
		{"de", "Fokuszeit abgeschlossen. Zeit für eine Pause.", "Pause vorbei. Bereit für die nächste Fokuszeit."},
	}
	for _, tc := range cases {
		i18n.SetLocaleFunc(func() string { return tc.locale })
		if got := notificationBody(true); got != tc.focus {
			t.Fatalf("%s focus notification = %q, want %q", tc.locale, got, tc.focus)
		}
		if got := notificationBody(false); got != tc.rest {
			t.Fatalf("%s break notification = %q, want %q", tc.locale, got, tc.rest)
		}
	}
}

func TestLocaleServiceValidationAndSync(t *testing.T) {
	var events []string
	chosen := ""
	active := "en"

	svc := &Locale{
		chosen: func() string {
			events = append(events, "chosen")
			return chosen
		},
		current: func() string {
			events = append(events, "current")
			return active
		},
		set: func(tag string) {
			events = append(events, "set:"+tag)
			chosen = tag
			if tag == "" {
				active = "en"
			} else {
				active = tag
			}
		},
		valid: func(tag string) bool {
			return slices.Contains(locales.Catalog.Languages(), tag)
		},
	}

	if got := svc.Get(); got != (LocaleState{Chosen: "", Locale: "en"}) {
		t.Fatalf("initial Get() = %+v, want {Chosen:\"\" Locale:\"en\"}", got)
	}

	events = nil
	got, err := svc.Set("ja")
	if err != nil {
		t.Fatalf("Set(ja) unexpected error: %v", err)
	}
	if got != (LocaleState{Chosen: "ja", Locale: "ja"}) {
		t.Fatalf("Set(ja) = %+v, want {Chosen:\"ja\" Locale:\"ja\"}", got)
	}
	wantOrder := []string{"set:ja", "chosen", "current"}
	if !slices.Equal(events, wantOrder) {
		t.Fatalf("Set(ja) call order = %v, want %v", events, wantOrder)
	}

	if got, err = svc.Set(""); err != nil || got != (LocaleState{Chosen: "", Locale: "en"}) {
		t.Fatalf("Set(\"\") = (%+v, %v), want ({Chosen:\"\" Locale:\"en\"}, nil)", got, err)
	}

	events = nil
	if _, err := svc.Set("es"); err == nil {
		t.Fatal("Set(es) expected error for unsupported locale")
	}
	if _, err := svc.Set("not a tag"); err == nil {
		t.Fatal("Set(invalid) expected error for invalid locale")
	}
	if len(events) != 0 {
		t.Fatalf("rejected Set calls invoked backend hooks: %v", events)
	}
}
