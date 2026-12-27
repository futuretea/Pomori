package main

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestMobilePlatformAndNotificationSilence(t *testing.T) {
	if !isMobilePlatform("ios") || !isMobilePlatform("android") {
		t.Fatal("ios and android must be recognized as mobile platforms")
	}
	for _, desktop := range []string{"darwin", "windows", "linux"} {
		if isMobilePlatform(desktop) {
			t.Fatalf("%s must not be recognized as mobile", desktop)
		}
		// Desktop uses Shell.Beep for audio, so notifications stay silent.
		if !notificationSilent(desktop, true) || !notificationSilent(desktop, false) {
			t.Fatalf("%s notifications should always be silent", desktop)
		}
	}
	for _, mobile := range []string{"ios", "android"} {
		// Mobile Shell.Beep only triggers haptics, so notification audio follows sound.
		if notificationSilent(mobile, true) {
			t.Fatalf("%s notification with sound=true must not be silent", mobile)
		}
		if !notificationSilent(mobile, false) {
			t.Fatalf("%s notification with sound=false must be silent", mobile)
		}
	}
}

func TestMobileBellKeepAwakeLifecycle(t *testing.T) {
	h := newBellHarness()
	h.bell.mobile = true
	ctx := context.Background()
	deadline := h.clock.now().Add(25 * time.Minute).UnixMilli()

	// Starting with keepAwake=false must not acquire the screen wake lock.
	h.bell.Schedule(ctx, "p1", 1, "p1:1", 25*60_000, deadline, true, true, false)
	if h.acquires != 0 || h.releases != 0 {
		t.Fatalf("after keepAwake=false: assertions=(%d, %d), want (0, 0)", h.acquires, h.releases)
	}

	// Enabling keepAwake mid-session acquires the screen wake lock immediately.
	h.bell.Schedule(ctx, "p1", 2, "p1:1", 24*60_000, deadline, true, true, true)
	if h.acquires != 1 || h.releases != 0 {
		t.Fatalf("after enabling keepAwake: assertions=(%d, %d), want (1, 0)", h.acquires, h.releases)
	}

	// Disabling keepAwake mid-session releases it immediately.
	h.bell.Schedule(ctx, "p1", 3, "p1:1", 23*60_000, deadline, true, true, false)
	if h.acquires != 1 || h.releases != 1 {
		t.Fatalf("after disabling keepAwake: assertions=(%d, %d), want (1, 1)", h.acquires, h.releases)
	}

	// Re-enable, background the app (suspend) -> releases wake lock; resume -> re-acquires.
	h.bell.Schedule(ctx, "p1", 4, "p1:1", 22*60_000, deadline, true, true, true)
	if h.acquires != 2 || h.releases != 1 {
		t.Fatalf("after re-enabling keepAwake: assertions=(%d, %d), want (2, 1)", h.acquires, h.releases)
	}
	h.bell.setAsleep(true)
	if h.acquires != 2 || h.releases != 2 {
		t.Fatalf("after mobile suspend: assertions=(%d, %d), want (2, 2)", h.acquires, h.releases)
	}
	h.bell.setAsleep(false)
	if h.acquires != 3 || h.releases != 2 {
		t.Fatalf("after mobile resume: assertions=(%d, %d), want (3, 2)", h.acquires, h.releases)
	}

	// Canceling releases the wake lock cleanly.
	h.bell.Cancel("p1", 5)
	if h.acquires != 3 || h.releases != 3 {
		t.Fatalf("after cancel: assertions=(%d, %d), want (3, 3)", h.acquires, h.releases)
	}
}

func TestMobileBellSuspendWhileAcquiringPowerReleasesAssertion(t *testing.T) {
	h := newBellHarness()
	h.bell.mobile = true
	inAcquire := make(chan struct{})
	allowReturn := make(chan struct{})
	origKeep := h.bell.keepRunning
	h.bell.keepRunning = func(reason string) func() {
		close(inAcquire)
		<-allowReturn
		return origKeep(reason)
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		h.bell.Schedule(context.Background(), "p1", 1, "p1:1", 60_000, h.clock.now().Add(time.Minute).UnixMilli(), true, true, true)
	}()
	<-inAcquire
	h.bell.setAsleep(true)
	close(allowReturn)
	<-done

	h.mu.Lock()
	acquires, releases := h.acquires, h.releases
	h.mu.Unlock()
	if acquires != 1 || releases != 1 {
		t.Fatalf("power assertions = (%d, %d), want (1, 1)", acquires, releases)
	}
}

func TestMobileBellSerializesBooleanWakeLockTransitions(t *testing.T) {
	h := newBellHarness()
	h.bell.mobile = true
	var osWakeOn atomic.Bool
	inRelease := make(chan struct{})
	allowRelease := make(chan struct{})
	var blockOnce sync.Once

	h.bell.keepRunning = func(string) func() {
		osWakeOn.Store(true)
		return func() {
			blockOnce.Do(func() {
				close(inRelease)
				<-allowRelease
			})
			osWakeOn.Store(false)
		}
	}

	ctx := context.Background()
	deadline := h.clock.now().Add(25 * time.Minute).UnixMilli()
	h.bell.Schedule(ctx, "p1", 1, "p1:1", 25*60_000, deadline, true, true, true)
	if !osWakeOn.Load() {
		t.Fatal("expected OS wake lock on after initial Schedule")
	}

	// Start a disable/suspend release in another goroutine, pause it mid-release,
	// then immediately re-enable keepAwake before the old release finishes.
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.bell.Schedule(ctx, "p1", 2, "p1:1", 24*60_000, deadline, true, true, false)
	}()
	<-inRelease
	h.bell.Schedule(ctx, "p1", 3, "p1:1", 24*60_000, deadline, true, true, true)
	close(allowRelease)
	<-done

	if !osWakeOn.Load() {
		t.Fatal("OS boolean wake lock was dropped by stale release racing a newer acquire")
	}

	// Same check across suspend/resume while release is in progress.
	inSuspendRelease := make(chan struct{})
	allowSuspendRelease := make(chan struct{})
	var suspendOnce sync.Once
	h.bell.keepRunning = func(string) func() {
		osWakeOn.Store(true)
		return func() {
			suspendOnce.Do(func() {
				close(inSuspendRelease)
				<-allowSuspendRelease
			})
			osWakeOn.Store(false)
		}
	}
	h.bell.Cancel("p1", 4)
	h.bell.Schedule(ctx, "p1", 5, "p1:2", 25*60_000, deadline, true, true, true)

	done2 := make(chan struct{})
	go func() {
		defer close(done2)
		h.bell.setAsleep(true)
	}()
	<-inSuspendRelease
	h.bell.setAsleep(false)
	close(allowSuspendRelease)
	<-done2

	if !osWakeOn.Load() {
		t.Fatal("OS boolean wake lock was dropped by suspend release racing resume")
	}
}
