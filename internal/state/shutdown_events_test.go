package state

import (
	"testing"
	"time"

	"github.com/wkn00/k3s-dash/internal/collect"
	"github.com/wkn00/k3s-dash/internal/kube"
	"github.com/wkn00/k3s-dash/internal/ring"
)

// Turning a machine off on purpose makes Kubernetes and Longhorn warn about
// it many times over. Those are the shutdown itself, not news, and they
// bury the warnings that are.
func TestPlannedShutdownDoesNotFloodTheWarnings(t *testing.T) {
	now := time.Now()
	event := func(ns, object, reason string) kube.Event {
		return kube.Event{At: now, Namespace: ns, Object: object, Reason: reason}
	}
	raw := collect.Raw{
		At:    now,
		Nodes: []kube.Node{{Name: "off", Shutdown: true}, {Name: "on", Ready: true}},
		Pods: []kube.Pod{
			{Namespace: "a", Name: "gone", NodeName: "off"},
			{Namespace: "a", Name: "here", NodeName: "on"},
			{Namespace: "b", Name: "gone", NodeName: "on"},
		},
		Warnings: []kube.Event{
			event("", "Node/off", "NodeNotReady"),
			event("longhorn-system", "Node/off", "Ready"),
			event("longhorn-system", "Node/off", "Schedulable"),
			event("a", "Pod/gone", "NodeNotReady"),
			// Everything below is somebody's real problem.
			event("longhorn-system", "Node/on", "Schedulable"),
			event("a", "Pod/here", "NodeNotReady"),
			event("b", "Pod/gone", "NodeNotReady"),
			event("a", "Pod/gone", "BackOff"),
		},
	}
	got := map[string]bool{}
	for _, e := range Assemble(raw, ring.NewSet(4), 15*time.Second).Events {
		got[e.Namespace+" "+e.Object+" "+e.Reason] = true
	}
	want := []string{"longhorn-system Node/on Schedulable", "a Pod/here NodeNotReady", "b Pod/gone NodeNotReady", "a Pod/gone BackOff"}
	for _, w := range want {
		if !got[w] {
			t.Errorf("a real warning was hidden: %s", w)
		}
	}
	if len(got) != len(want) {
		t.Errorf("warnings = %v, want only %v", got, want)
	}
}
