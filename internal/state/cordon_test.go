package state

import (
	"testing"
	"time"

	"github.com/wkn00/k3s-dash/internal/collect"
	"github.com/wkn00/k3s-dash/internal/kube"
	"github.com/wkn00/k3s-dash/internal/ring"
)

// A cordoned node is Ready and looks healthy while silently refusing every
// new pod, so the page has to be told.
func TestCordonedNodeIsReported(t *testing.T) {
	raw := collect.Raw{At: time.Now(), Nodes: []kube.Node{
		{Name: "a", Ready: true, Cordoned: true}, {Name: "b", Ready: true},
	}}
	snap := Assemble(raw, ring.NewSet(4), 15*time.Second)
	if !snap.Nodes[0].Cordoned || snap.Nodes[1].Cordoned {
		t.Errorf("cordoned = %v, %v; want true, false", snap.Nodes[0].Cordoned, snap.Nodes[1].Cordoned)
	}
}

// Two hours of history for every node dominates the payload, and nobody can
// see the twelfth decimal of a CPU percentage on a chart.
func TestHistoryIsRoundedToOneDecimal(t *testing.T) {
	raw := collect.Raw{
		At:    time.Now(),
		Nodes: []kube.Node{{Name: "a", Ready: true, CPUCapacityCores: 3, MemoryCapacityBytes: 3}},
		Usage: map[string]kube.Usage{"a": {CPUCores: 1, MemoryBytes: 2}},
	}
	snap := Assemble(raw, ring.NewSet(4), 15*time.Second)
	for name, series := range map[string][]*float64{
		"node cpu": snap.Nodes[0].Series["cpuPercent"], "fleet cpu": snap.Fleet.Series["cpuPercent"],
	} {
		if len(series) != 1 || series[0] == nil || *series[0] != 33.3 {
			t.Errorf("%s series = %v, want one point of 33.3", name, series)
		}
	}
	if snap.Nodes[0].Series["tempC"][0] != nil {
		t.Error("a missing reading must stay null, not become 0")
	}
}
